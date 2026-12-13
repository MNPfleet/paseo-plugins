import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PendingUpgrades, type PendingUpgrade } from "../server/advisor/pending";
import { SuggestionStore } from "../server/advisor/publish";
import {
  runBackgroundClone,
  type AdvisorChannel,
} from "../server/advisor/invite";
import { shortAdvisorName } from "../shared/advisor";

function upgrade(over: Partial<PendingUpgrade> = {}): PendingUpgrade {
  return {
    advisorId: "paul",
    advisorTitle: "Paul decision-seat (89a50b88)",
    primaryId: "ellis",
    primaryTitle: "Ellis",
    prompt: "Advise.",
    lastQuestion: "Merge?",
    rowKey: "req-1",
    liveTimeoutMs: 20000,
    createdAt: Date.now(),
    ...over,
  };
}

describe("shortAdvisorName (card/badge readability)", () => {
  it("strips the seat UUID suffix", () => {
    assert.equal(
      shortAdvisorName("Paul decision-seat (89a50b88-b852-4fa9-bbab-88a1935aab98)"),
      "Paul decision-seat",
    );
  });

  it("leaves plain titles alone and never returns blank", () => {
    assert.equal(shortAdvisorName("Paul"), "Paul");
    assert.equal(shortAdvisorName("  "), "  ");
  });
});

describe("PendingUpgrades (snapshot → live upgrade queue)", () => {
  it("takes and clears queued upgrades for an advisor", () => {
    const pending = new PendingUpgrades();
    pending.add(upgrade());
    pending.add(upgrade({ rowKey: "req-2" }));
    const taken = pending.take("paul");
    assert.equal(taken.length, 2);
    assert.equal(pending.size, 0);
    assert.deepEqual(pending.take("paul"), []);
  });

  it("drops expired upgrades and caps per-advisor depth", () => {
    const pending = new PendingUpgrades(1000, 2);
    pending.add(upgrade({ rowKey: "old", createdAt: Date.now() - 5000 }));
    pending.add(upgrade({ rowKey: "a" }));
    pending.add(upgrade({ rowKey: "b" }));
    pending.add(upgrade({ rowKey: "c" }));
    const taken = pending.take("paul");
    assert.deepEqual(
      taken.map((u) => u.rowKey),
      ["b", "c"],
    );
  });

  it("isolates advisors from each other", () => {
    const pending = new PendingUpgrades();
    pending.add(upgrade({ advisorId: "carol" }));
    assert.equal(pending.take("paul").length, 0);
    assert.equal(pending.take("carol").length, 1);
  });
});

describe("SuggestionStore.upsert (live upgrade replaces snapshot)", () => {
  it("replaces the same advisor entry and appends new ones", () => {
    const store = new SuggestionStore();
    const snap = {
      advisorId: "paul",
      advisorTitle: "Paul",
      primaryId: "ellis",
      text: "placeholder",
      live: false,
      at: new Date().toISOString(),
    };
    const live = { ...snap, text: "Real advice.", live: true };
    store.set("ellis", [snap]);
    store.upsert("ellis", live);
    const got = store.get("ellis");
    assert.equal(got.length, 1);
    assert.equal(got[0].text, "Real advice.");
    assert.equal(got[0].live, true);
  });

  it("caps distinct primaries (long-lived daemon safety)", () => {
    const store = new SuggestionStore();
    const snap = (primaryId: string) => ({
      advisorId: "paul",
      advisorTitle: "Paul",
      primaryId,
      text: "x",
      live: false,
      at: new Date().toISOString(),
    });
    for (let i = 0; i < 250; i++) store.set(`primary-${i}`, [snap(`primary-${i}`)]);
    assert.ok(store.size <= 200);
    assert.equal(store.get("primary-249").length, 1);
    assert.equal(store.get("primary-0").length, 0);
  });
});

describe("runBackgroundClone (hook-independent upgrade)", () => {
  const job = {
    primaryId: "ellis",
    advisorId: "paul",
    advisorTitle: "Paul",
    prompt: "Advise.",
    rowKey: "req-1",
    timeoutMs: 45000,
  };
  const deps = (channel: AdvisorChannel, store = new SuggestionStore()) => ({
    channel,
    store,
    published: [] as { primaryId: string; rowKey: string | null; n: number }[],
    publish: async function (
      this: { published: { primaryId: string; rowKey: string | null; n: number }[] },
      primaryId: string,
      rowKey: string | null,
      suggestions: { text: string }[],
    ) {
      this.published.push({ primaryId, rowKey, n: suggestions.length });
    },
  });

  it("upgrades the template row when the clone delivers advice", async () => {
    const d = deps({
      getStatus: async () => "running",
      runAndRead: async () => null,
      runVoiceClone: async () => "Clone says: hold.",
    });
    const out = await runBackgroundClone(
      { ...d, publish: d.publish.bind(d), signal: new AbortController().signal },
      job,
    );
    assert.equal(out, "upgraded");
    assert.equal(d.published.length, 1);
    assert.equal(d.published[0].rowKey, "req-1");
  });

  it("stands down when a live row already exists (never contradicts)", async () => {
    const store = new SuggestionStore();
    store.set("ellis", [
      {
        advisorId: "paul",
        advisorTitle: "Paul",
        primaryId: "ellis",
        text: "Live advice.",
        live: true,
        at: new Date().toISOString(),
      },
    ]);
    const d = deps(
      {
        getStatus: async () => "running",
        runAndRead: async () => null,
        runVoiceClone: async () => "Late clone opinion.",
      },
      store,
    );
    const out = await runBackgroundClone(
      { ...d, publish: d.publish.bind(d), signal: new AbortController().signal },
      job,
    );
    assert.equal(out, "skipped");
    assert.equal(d.published.length, 0);
  });

  it("skips on empty text, throw, abort, or missing clone support", async () => {
    const mk = (channel: AdvisorChannel) => {
      const d = deps(channel);
      return runBackgroundClone(
        { ...d, publish: d.publish.bind(d), signal: new AbortController().signal },
        job,
      );
    };
    assert.equal(
      await mk({
        getStatus: async () => "running",
        runAndRead: async () => null,
        runVoiceClone: async () => "   ",
      }),
      "skipped",
    );
    assert.equal(
      await mk({
        getStatus: async () => "running",
        runAndRead: async () => null,
        runVoiceClone: async () => {
          throw new Error("boom");
        },
      }),
      "skipped",
    );
    assert.equal(
      await mk({ getStatus: async () => "running", runAndRead: async () => null }),
      "skipped",
    );
    const aborted = new AbortController();
    aborted.abort();
    const d = deps({
      getStatus: async () => "running",
      runAndRead: async () => null,
      runVoiceClone: async () => "Too late.",
    });
    assert.equal(
      await runBackgroundClone(
        { ...d, publish: d.publish.bind(d), signal: aborted.signal },
        job,
      ),
      "skipped",
    );
  });
});
