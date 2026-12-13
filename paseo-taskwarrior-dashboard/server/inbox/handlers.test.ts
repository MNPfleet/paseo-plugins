import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerHandlers } from "./handlers.ts";
import { InboxStore } from "./store.ts";
import { AGENT_STATE_TTL_MS, DIRECTORY_TTL_MS, EXCHANGE_TTL_MS } from "./cache.ts";

/**
 * Reads degrade loudly-but-flagged; writes refuse. Before this, a failed host
 * directory read collapsed into `null`, which the handlers could not tell apart
 * from "nothing is archived" -- so a daemon blip made every archived tag look
 * active, and saving a note blamed the user's workspace for our outage.
 */

const WS = "w1";
const PROJECT = { key: "remote:a/b", label: "b" };

type Handlers = Record<string, (input: unknown, ctx: { paseo: unknown }) => Promise<unknown>>;

/** Minimal PluginServerContext: captures each registered handler by RPC name. */
function harness(options: { directoryFails?: boolean; agentsFail?: boolean } = {}) {
  const registered: Handlers = {};
  const store = new InboxStore({ dir: mkdtempSync(join(tmpdir(), "tw-inbox-h-")) });
  registerHandlers(
    {
      handle: (rpc: { name: string }, fn: (i: unknown, c: { paseo: unknown }) => Promise<unknown>) => {
        registered[rpc.name] = fn;
      },
    } as never,
    {
      store,
      resolveProject: async (cwd: string) => ({ key: `path:${cwd}`, label: cwd }) as never,
      daemon: { get: async () => ({}) } as never,
    },
  );

  const paseo = {
    workspaces: {
      list: async () => {
        if (options.directoryFails) throw new Error("daemon socket closed");
        return {
          entries: [{ id: WS, name: "Work one", projectId: "p1", projectRootPath: "/a", projectDisplayName: "A" }],
          pageInfo: { hasMore: false, nextCursor: null },
        };
      },
    },
    projects: {
      list: async () => {
        if (options.directoryFails) throw new Error("daemon socket closed");
        return { projects: [{ projectId: "p1", projectRootPath: "/a", projectDisplayName: "A" }] };
      },
    },
    agents: {
      ref: () => ({
        refresh: async () => {
          if (options.agentsFail) throw new Error("daemon socket closed");
          return {
            agent: { title: "A", provider: "codex", model: null, workspaceId: WS, cwd: "/a", status: "running" },
            project: null,
          };
        },
      }),
    },
  };

  const call = (name: string, input: unknown) => registered[name]!(input, { paseo });
  return { call, store, registered };
}

/** A directory read that works, but whose project resolver returns PROJECT. */
function seeded() {
  const h = harness();
  h.store.createNote({ kind: "note", title: "n", body: "b", project: PROJECT, workspace: { id: WS, label: "Work one" } });
  return h;
}

test("a healthy host reports hostDegraded false", async () => {
  const { call } = seeded();
  const result = (await call("items.list", {})) as { hostDegraded: boolean };
  assert.equal(result.hostDegraded, false);
});

test("an unreadable host reports hostDegraded true", async () => {
  const h = seeded();
  const broken = harness({ directoryFails: true });
  broken.store.createNote({ kind: "note", title: "n", body: "b", project: PROJECT, workspace: null });
  const result = (await broken.call("items.list", {})) as { hostDegraded: boolean; archived: { projects: string[] } };
  assert.equal(result.hostDegraded, true);
  // Still no archived markers -- but now the response SAYS its archive knowledge
  // is undetermined instead of implying everything is active.
  assert.deepEqual(result.archived.projects, []);
  h.store.close();
  broken.store.close();
});

test("a degraded read still returns the items themselves", async () => {
  const broken = harness({ directoryFails: true });
  broken.store.createNote({ kind: "note", title: "still here", body: "b" });
  const result = (await broken.call("items.list", {})) as { items: Array<{ title: string }>; hostDegraded: boolean };
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0]!.title, "still here");
  assert.equal(result.hostDegraded, true);
  broken.store.close();
});

test("a degraded read of a workspace Inbox keeps its project-only notes", async () => {
  const broken = harness({ directoryFails: true });
  // The tagged note is what records the WS -> PROJECT mapping. The project-only note
  // belongs in the same Inbox but is reachable only through that mapping, so it is
  // exactly what a narrowed degraded filter would swallow.
  broken.store.createNote({
    kind: "note",
    title: "tagged",
    body: "b",
    project: PROJECT,
    workspace: { id: WS, label: "Work one" },
  });
  broken.store.createNote({ kind: "note", title: "project-only", body: "b", project: PROJECT, workspace: null });

  const result = (await broken.call("items.list", { inboxOf: WS })) as {
    items: Array<{ title: string }>;
    hostDegraded: boolean;
  };
  assert.equal(result.hostDegraded, true);
  assert.deepEqual(result.items.map((item) => item.title).sort(), ["project-only", "tagged"]);
  broken.store.close();
});

test("a healthy host still marks archived tags", async () => {
  // Workspace WS is on the host, so its tag is NOT archived: the degraded and
  // healthy paths must not be trivially equal, or the flag proves nothing.
  const { call } = seeded();
  const result = (await call("items.list", {})) as { workspaces: Array<{ id: string; archived: boolean }> };
  assert.equal(result.workspaces.find((w) => w.id === WS)?.archived, false);
});

test("saveNote names the host outage instead of blaming the workspace", async () => {
  const broken = harness({ directoryFails: true });
  await assert.rejects(
    () => broken.call("items.save", { kind: "note", title: "t", body: "b", workspaceId: WS }),
    (error: Error) => {
      // The old message asserted the workspace was archived, which is a guess.
      assert.doesNotMatch(error.message, /archived or no longer/);
      assert.match(error.message, /Cannot reach the Paseo host/);
      return true;
    },
  );
  broken.store.close();
});

test("saveNote still reports a genuinely archived workspace as archived", async () => {
  const { call } = harness();
  await assert.rejects(
    () => call("items.save", { kind: "note", title: "t", body: "b", workspaceId: "ghost-ws" }),
    /archived or no longer on this host/,
  );
});

test("saveNote with no target needs no host read at all", async () => {
  const broken = harness({ directoryFails: true });
  const result = (await broken.call("items.save", { kind: "scratch", title: "t", body: "b" })) as { item: unknown };
  assert.ok(result.item);
  broken.store.close();
});

// C4: the write-RPC split is save=content, update=flags. The editor always holds
// the full body, so save resending it is cheap — not a gap that needs a merge.
test("content edits go through save, flags through update", async () => {
  const { call, store } = harness();
  const created = (await call("items.save", { kind: "note", title: "t", body: "b" })) as {
    item: { id: string; title: string | null; body: string; pinned: boolean };
  };
  const edited = (await call("items.save", { id: created.item.id, kind: "note", title: "t2", body: "b2" })) as {
    item: { id: string; title: string | null; body: string };
  };
  assert.equal(edited.item.id, created.item.id);
  assert.equal(edited.item.title, "t2");
  assert.equal(edited.item.body, "b2");
  const flagged = (await call("items.update", { id: created.item.id, pinned: true })) as {
    item: { id: string; pinned: boolean; title: string | null };
  };
  assert.equal(flagged.item.pinned, true);
  assert.equal(flagged.item.title, "t2");
  store.close();
});

test("agents.star reports a host outage rather than 'not found'", async () => {
  const broken = harness({ agentsFail: true });
  await assert.rejects(
    () => broken.call("agents.star", { agentId: "a1" }),
    (error: Error) => {
      assert.doesNotMatch(error.message, /not found on this host/);
      assert.match(error.message, /Cannot reach the Paseo host/);
      return true;
    },
  );
  broken.store.close();
});

test("agents.states surfaces per-agent errors and never rewrites titles", async () => {
  const broken = harness({ agentsFail: true });
  broken.store.starAgent("a1", { title: "Stored title", provider: "p", model: null, workspaceId: null, cwd: "/a", createdAt: null }, null);
  const result = (await broken.call("agents.states", { agentIds: ["a1"] })) as {
    states: Record<string, string>;
    errors?: Record<string, string>;
    titlesChanged?: boolean;
  };
  assert.equal(result.states.a1, "unknown");
  assert.match(result.errors?.a1 ?? "", /daemon socket closed/);
  // A failed read must not be mistaken for a rename.
  assert.equal(result.titlesChanged, undefined);
  assert.equal(broken.store.findByAgent("a1")?.title, "Stored title");
  broken.store.close();
});

test("agents.states omits errors entirely when every lookup succeeds", async () => {
  const { call } = harness();
  const result = (await call("agents.states", { agentIds: ["a1"] })) as {
    states: Record<string, string>;
    errors?: Record<string, string>;
    live?: Record<string, unknown>;
  };
  assert.equal(result.states.a1, "active");
  assert.equal(result.errors, undefined);
  assert.ok(result.live?.a1);
});
/**
 * The promoted `agents.last-exchange` RPC and the TTL caches.
 *
 * Caching host reads is only safe if the failure modes stay honest, so these
 * pin the two that matter: a FAILED read is never cached (a cached failure
 * would keep serving a degraded answer after the host recovered), and an entry
 * is genuinely reused inside the window and re-read after it.
 */
function counting(options: {
  ttlMs?: number;
  timelineFailsFor?: string;
  directoryFails?: boolean;
  /** Use the TTLs the plugin actually ships, rather than a test-chosen value. */
  useShippedDefaults?: boolean;
} = {}) {
  const calls = { workspaces: 0, projects: 0, refresh: 0, timeline: 0, directoryAttempts: 0 };
  let virtualNow = 1_000_000;
  const registered: Record<string, (i: unknown, c: { paseo: unknown }) => Promise<unknown>> = {};
  const store = new InboxStore({ dir: mkdtempSync(join(tmpdir(), "tw-inbox-cache-")) });
  registerHandlers({ handle: (rpc: { name: string }, fn: never) => { registered[rpc.name] = fn; } } as never, {
    store,
    resolveProject: async (cwd: string) => ({ key: `path:${cwd}`, label: "x" }) as never,
    daemon: { get: async () => ({}) } as never,
    // Omitted entirely under useShippedDefaults, so the assertion is about
    // what users get rather than about a number the test chose.
    ...(options.useShippedDefaults
      ? {}
      : {
          directoryTtlMs: options.ttlMs ?? 5_000,
          agentStateTtlMs: options.ttlMs ?? 5_000,
          exchangeTtlMs: options.ttlMs ?? 5_000,
        }),
    clock: () => virtualNow,
  });

  const page = {
    entries: [
      { item: { type: "user_message", text: "q" } },
      { item: { type: "assistant_message", text: "a" }, seqStart: 2 },
    ],
    hasOlder: false,
    startCursor: null,
    error: null,
  };
  const paseo = {
    workspaces: {
      list: async () => {
        calls.workspaces += 1;
        calls.directoryAttempts += 1;
        if (options.directoryFails) throw new Error("daemon down");
        return {
          entries: [{ id: "w1", name: "W", projectId: "p1", projectRootPath: "/a", projectDisplayName: "A" }],
          pageInfo: { hasMore: false, nextCursor: null },
        };
      },
    },
    projects: {
      list: async () => {
        calls.projects += 1;
        return { projects: [{ projectId: "p1", projectRootPath: "/a", projectDisplayName: "A" }] };
      },
    },
    agents: {
      ref: (id: string) => ({
        refresh: async () => {
          calls.refresh += 1;
          return { agent: { title: "A", provider: "codex", model: null, workspaceId: null, cwd: "/a", status: "running" }, project: null };
        },
        timeline: {
          refetch: async () => {
            calls.timeline += 1;
            if (options.timelineFailsFor === id) throw new Error(`timeline gone for ${id}`);
            return page;
          },
        },
      }),
    },
  };

  return {
    calls,
    store,
    call: (name: string, input: unknown) => registered[name]!(input, { paseo }),
    advance: (ms: number) => {
      virtualNow += ms;
    },
  };
}

describe("inbox host-read caching + promoted exchange RPC", () => {
  test("agents.last-exchange answers one exchange per agent", async () => {
    const h = counting();
    const result = (await h.call("agents.last-exchange", { agentIds: ["a1", "a2"] })) as {
      exchanges: Record<string, { prompt: string | null; agent: string | null }>;
      errors?: Record<string, string>;
    };
    assert.equal(result.exchanges.a1?.prompt, "q");
    assert.equal(result.exchanges.a2?.agent, "a");
    assert.equal(result.errors, undefined);
  });

  test("one unreadable agent does not blank the others", async () => {
    const h = counting({ timelineFailsFor: "bad" });
    const result = (await h.call("agents.last-exchange", { agentIds: ["good", "bad"] })) as {
      exchanges: Record<string, unknown>;
      errors?: Record<string, string>;
    };
    assert.ok(result.exchanges.good, "the healthy agent must still be answered");
    assert.equal(result.exchanges.bad, undefined);
    assert.match(result.errors?.bad ?? "", /timeline gone for bad/);
  });

  test("repeated polls inside the TTL reuse the host read", async () => {
    const h = counting({ ttlMs: 5_000 });
    await h.call("items.list", {});
    await h.call("items.list", {});
    await h.call("items.list", {});
    assert.equal(h.calls.workspaces, 1, "3 polls, 1 host enumeration");
  });

  test("an elapsed TTL re-reads the host", async () => {
    const h = counting({ ttlMs: 5_000 });
    await h.call("items.list", {});
    h.advance(5_001);
    await h.call("items.list", {});
    assert.equal(h.calls.workspaces, 2);
  });

  test("the per-agent refresh fan-out is tamed across polls", async () => {
    const h = counting({ ttlMs: 5_000 });
    await h.call("agents.states", { agentIds: ["a1", "a2", "a3"] });
    await h.call("agents.states", { agentIds: ["a1", "a2", "a3"] });
    assert.equal(h.calls.refresh, 3, "3 agents, refreshed once, not once per poll");
    h.advance(5_001);
    await h.call("agents.states", { agentIds: ["a1", "a2", "a3"] });
    assert.equal(h.calls.refresh, 6, "and refreshed again once the TTL lapses");
  });

  test("a FAILED directory read is not cached, so recovery is immediate", async () => {
    // The trap a naive cache walks into: one blip poisons every poll for the
    // whole TTL, so the inbox keeps reporting a degraded host long after it
    // came back. Two polls against a failing host must mean two real attempts.
    const h = counting({ ttlMs: 60_000, directoryFails: true });
    const first = (await h.call("items.list", {})) as { hostDegraded: boolean };
    assert.equal(first.hostDegraded, true, "a read failure degrades, it does not throw");
    assert.equal(h.calls.directoryAttempts, 1);
    const second = (await h.call("items.list", {})) as { hostDegraded: boolean };
    assert.equal(second.hostDegraded, true);
    assert.equal(h.calls.directoryAttempts, 2, "the failure must be retried, not replayed from cache");
  });
});

/**
 * The freshness split, pinned. Exchanges are slow-changing message content, so
 * their window covers a full 10s poll; agent state carries the live permission
 * and running indicators, so its window stays short. If these drift, the user
 * feels it as a stale "needs permission" badge, so the ruling is a test and not
 * only a comment.
 */
describe("shipped TTL defaults", () => {
  test("exchanges outlive a poll interval; agent state does not", () => {
    assert.equal(EXCHANGE_TTL_MS, 15_000);
    assert.equal(AGENT_STATE_TTL_MS, 5_000);
    assert.equal(DIRECTORY_TTL_MS, 5_000);
    // The invariant the split exists for, stated so a future edit has to argue
    // with it: exchanges must outlast the 10s poll, live state must not.
    assert.ok(EXCHANGE_TTL_MS > AGENT_STATE_TTL_MS);
  });

  test("with shipped defaults an exchange survives a 13s gap but agent state does not", async () => {
    const h = counting({ useShippedDefaults: true });
    await h.call("agents.last-exchange", { agentIds: ["a1"] });
    await h.call("agents.states", { agentIds: ["a1"] });

    h.advance(13_000); // inside the exchange window, past the state window
    await h.call("agents.last-exchange", { agentIds: ["a1"] });
    await h.call("agents.states", { agentIds: ["a1"] });
    assert.equal(h.calls.timeline, 1, "exchange reused across 13s");
    assert.equal(h.calls.refresh, 2, "agent state re-read, it drives live indicators");

    h.advance(3_000); // now past 15s
    await h.call("agents.last-exchange", { agentIds: ["a1"] });
    assert.equal(h.calls.timeline, 2, "exchange re-read once its window lapses");
  });
});
