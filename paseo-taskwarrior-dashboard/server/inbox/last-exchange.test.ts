import test from "node:test";
import assert from "node:assert/strict";
import { fetchLastExchange } from "./last-exchange.ts";

/**
 * The walk itself is unchanged and still lives in the shared module; these tests
 * pin the thing that MOVED: the projection order, the fallback when a projection
 * is unavailable, and that a host failure propagates instead of being reported
 * as "this agent has said nothing".
 */

type Page = {
  entries?: unknown[];
  hasOlder?: boolean;
  startCursor?: { epoch: string; seq: number } | null;
  error?: string | null;
};

const user = (text: string) => ({ item: { type: "user_message", text } });
const assistant = (text: string, seq: number) => ({ item: { type: "assistant_message", text }, seqStart: seq });

/** Fake `paseo.agents.ref(id).timeline.refetch()` scripted per projection. */
function paseo(script: {
  projected?: Page[] | "throw";
  canonical?: Page[] | "throw";
  calls?: Array<{ projection: string; direction: string; limit: number }>;
}) {
  const cursorOf = (page: Page) => {
    const last = page.entries?.at(-1) as { seqStart?: number } | undefined;
    return { epoch: "e1", seq: (last?.seqStart ?? 0) - 1 };
  };
  // The page cursor must live for the whole walk; building it per refetch call
  // would rewind to page 0 every time and loop forever.
  const cursors = new Map<string, number>();
  const emptyPage = () => ({ entries: [], hasOlder: false, startCursor: null, error: null });
  // Always returns a page function: an unset projection yields empty pages
  // rather than a differently-typed branch.
  const next = (projection: "projected" | "canonical") => {
    const pages = script[projection];
    if (pages === undefined) return emptyPage;
    if (pages === "throw") throw new Error(`${projection} unavailable`);
    return (_input: { direction?: string }) => {
      const index = cursors.get(projection) ?? 0;
      cursors.set(projection, index + 1);
      const page = pages[Math.min(index, pages.length - 1)]!;
      script.calls?.push({
        projection,
        direction: _input.direction ?? "tail",
        limit: 80,
      });
      return {
        entries: page.entries ?? [],
        hasOlder: page.hasOlder ?? false,
        startCursor: page.startCursor === undefined ? cursorOf(page) : page.startCursor,
        error: page.error ?? null,
      };
    };
  };
  return {
    agents: {
      ref: () => ({
        timeline: {
          refetch: async (input: { projection?: string; direction?: string; limit?: number }) =>
            (next((input.projection ?? "projected") as "projected" | "canonical"))(input),
        },
      }),
    },
  } as never;
}

test("the projected timeline is preferred and canonical is never read", async () => {
  const calls: Array<{ projection: string }> = [];
  const api = paseo({
    projected: [{ entries: [user("q"), assistant("a", 2)] }],
    calls: calls as never,
  });
  const result = await fetchLastExchange(api, "a1");
  assert.equal(result.prompt, "q");
  assert.equal(result.agent, "a");
  assert.deepEqual(
    calls.map((c) => c.projection),
    ["projected"],
    "canonical must not be fetched when projected answered",
  );
});

test("an empty projection falls back to canonical", async () => {
  const calls: Array<{ projection: string }> = [];
  const api = paseo({
    projected: [{ entries: [] }],
    canonical: [{ entries: [user("q"), assistant("a", 2)] }],
    calls: calls as never,
  });
  const result = await fetchLastExchange(api, "a1");
  assert.equal(result.prompt, "q");
  assert.deepEqual(
    calls.map((c) => c.projection),
    ["projected", "canonical"],
  );
});

test("a projected failure is not surfaced: canonical still answers", async () => {
  // An agent with no projected projection yet is normal, not an error the user
  // can act on -- the previous client helper swallowed it the same way.
  const api = paseo({ projected: "throw", canonical: [{ entries: [user("q"), assistant("a", 2)] }] });
  const result = await fetchLastExchange(api, "a1");
  assert.equal(result.prompt, "q");
});

test("a canonical failure propagates instead of reading as silence", async () => {
  const api = paseo({ projected: [{ entries: [] }], canonical: "throw" });
  await assert.rejects(() => fetchLastExchange(api, "a1"), /canonical unavailable/);
});

test("older pages are walked until the newest reply is whole", async () => {
  const calls: Array<{ projection: string; direction: string }> = [];
  const api = paseo({
    projected: [
      // Tail page begins mid-run: the assistant chunk is the FIRST row we hold,
      // which is exactly how the reader detects a reply the window cut off.
      { entries: [assistant("second half ", 10)], hasOlder: true },
      { entries: [user("q"), assistant("first half ", 9)] },
    ],
    calls: calls as never,
  });
  const result = await fetchLastExchange(api, "a1");
  assert.equal(result.agent, "first half second half");
  assert.deepEqual(
    calls.map((c) => c.direction),
    ["tail", "before"],
    "must page backwards to recover the start of the run",
  );
});

test("an agent with no messages yields nulls rather than throwing", async () => {
  const api = paseo({ projected: [{ entries: [] }], canonical: [{ entries: [] }] });
  assert.deepEqual(await fetchLastExchange(api, "a1"), { prompt: null, agent: null });
});

test("a page error surfaces only from the last-resort projection", async () => {
  // A projected failure is swallowed on purpose (fall back to canonical), so the
  // only error a user can be shown is one from canonical.
  const swallowed = paseo({ projected: [{ entries: [], error: "timeline unavailable" }], canonical: [{ entries: [] }] });
  assert.deepEqual(await fetchLastExchange(swallowed, "a1"), { prompt: null, agent: null });

  const surfaced = paseo({ projected: [{ entries: [] }], canonical: [{ entries: [], error: "timeline unavailable" }] });
  await assert.rejects(() => fetchLastExchange(surfaced, "a1"), /timeline unavailable/);
});