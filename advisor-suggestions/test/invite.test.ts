import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_DATA_BYTES,
  MAX_SUGGESTION_CHARS,
  buildSnapshotFallback,
  clipSuggestionText,
  fitsDataCap,
  inviteAdvisor,
  resolveCloneProvider,
  stripRecommendationPrefix,
  toSuggestion,
  type AdvisorChannel,
  type InviteOptions,
} from "../server/advisor/invite";
import type { AdvisorSuggestion } from "../shared/advisor";

const liveSignal = () => new AbortController().signal;

const baseOpts = (over: Partial<InviteOptions> = {}): InviteOptions => ({
  advisorId: "paul",
  advisorTitle: "Paul",
  primaryId: "alice",
  prompt: "prompt",
  lastQuestion: "Should I merge now?",
  liveTimeoutMs: 5000,
  snapshotTimeoutMs: 2000,
  snapshotOnBusy: true,
  signal: liveSignal(),
  ...over,
});

const idleLive = (text: string | null): AdvisorChannel => ({
  getStatus: async () => "idle",
  runAndRead: async () => text,
});

const busyChannel = (over: Partial<AdvisorChannel> = {}): AdvisorChannel => ({
  getStatus: async () => "running",
  runAndRead: async () => {
    throw new Error("live must not run while busy");
  },
  ...over,
});

describe("voice-clone fallback (B: ephemeral Paul-voice turn)", () => {
  it("busy advisor returns clone advice as a snapshot", async () => {
    const seen: string[] = [];
    const res = await inviteAdvisor(
      busyChannel({
        runVoiceClone: async ({ systemPrompt, prompt }) => {
          seen.push(systemPrompt, prompt);
          return "Install ccusage-stats first; hold the rest.";
        },
      }),
      baseOpts(),
    );
    assert.equal(res.kind, "snapshot");
    if (res.kind === "snapshot") {
      assert.ok(res.text.includes("Install ccusage-stats first"));
    }
    assert.equal(seen.length, 2);
    assert.ok(seen[0].includes("Paul"));
  });

  it("clone failure falls through to the extractive template", async () => {
    const res = await inviteAdvisor(
      busyChannel({
        runVoiceClone: async () => {
          throw new Error("clone exploded");
        },
      }),
      baseOpts(),
    );
    assert.equal(res.kind, "snapshot");
    if (res.kind === "snapshot") {
      assert.ok(res.text.includes("Should I merge now?"));
    }
  });

  it("empty clone answer falls through to the extractive template", async () => {
    const res = await inviteAdvisor(
      busyChannel({ runVoiceClone: async () => "   " }),
      baseOpts(),
    );
    assert.equal(res.kind === "snapshot" && res.text.includes("Should I merge now?"), true);
  });

  it("no clone support uses the template directly", async () => {
    const res = await inviteAdvisor(busyChannel(), baseOpts());
    assert.equal(res.kind, "snapshot");
    if (res.kind === "snapshot") {
      assert.equal(res.source, "template");
      assert.ok(res.text.includes("Paul is busy right now"));
    }
  });

  it("clone advice is tagged as clone source (no live upgrade queued)", async () => {
    const res = await inviteAdvisor(
      busyChannel({ runVoiceClone: async () => "Do the thing." }),
      baseOpts(),
    );
    assert.equal(res.kind, "snapshot");
    if (res.kind === "snapshot") {
      assert.equal(res.source, "clone");
    }
  });
});

describe("resolveCloneProvider (daemon provider/model format)", () => {
  it("joins split provider and model (nested fleet format)", () => {
    assert.equal(
      resolveCloneProvider("opencode", "opencode/muse-spark-1.3-contributor-free"),
      "opencode/opencode/muse-spark-1.3-contributor-free",
    );
  });

  it("joins plain provider and model", () => {
    assert.equal(resolveCloneProvider("openai", "gpt-5"), "openai/gpt-5");
  });

  it("returns null when unusable", () => {
    assert.equal(resolveCloneProvider("opencode", null), null);
    assert.equal(resolveCloneProvider(null, null), null);
    assert.equal(resolveCloneProvider("", ""), null);
  });
});

describe("clipSuggestionText (500-char display cap)", () => {  it("passes short text through", () => {
    assert.equal(clipSuggestionText("Wait for CI."), "Wait for CI.");
  });

  it("truncates with an ellipsis", () => {
    const clipped = clipSuggestionText("a".repeat(MAX_SUGGESTION_CHARS + 100));
    assert.equal(clipped.length, MAX_SUGGESTION_CHARS);
    assert.ok(clipped.endsWith("…"));
  });
});

describe("stripRecommendationPrefix (lead with substance)", () => {
  it("removes leading recommend forms and capitalizes", () => {
    assert.equal(
      stripRecommendationPrefix("Recommend asking Ellis to list questions."),
      "Asking Ellis to list questions.",
    );
    assert.equal(stripRecommendationPrefix("Recommendation: hold the deploy."), "Hold the deploy.");
    assert.equal(stripRecommendationPrefix("I recommend that we wait."), "We wait.");
    assert.equal(stripRecommendationPrefix("RECOMMENDED: ship it."), "Ship it.");
  });

  it("leaves other text (and mid-sentence recommends) alone", () => {
    assert.equal(stripRecommendationPrefix("Hold the deploy."), "Hold the deploy.");
    assert.equal(
      stripRecommendationPrefix("The team recommends waiting."),
      "The team recommends waiting.",
    );
  });

  it("never returns blank", () => {
    assert.equal(stripRecommendationPrefix("Recommend"), "Recommend");
  });
});

describe("snapshot badge tagging (live:false forces the badge)", () => {
  it("fallback text uses the short name and promises a live upgrade", () => {
    const text = buildSnapshotFallback(
      "Should I merge?",
      "Paul decision-seat (89a50b88-b852-4fa9-bbab-88a1935aab98)",
    );
    assert.ok(!text.includes("89a50b88"));
    assert.ok(text.includes("Paul decision-seat is busy"));
    assert.ok(text.includes("Should I merge?"));
    assert.ok(text.includes("Live advice will replace this card"));
  });

  it("toSuggestion marks live vs snapshot", () => {
    const meta = { advisorId: "paul", advisorTitle: "Paul", primaryId: "alice" };
    assert.equal(toSuggestion({ kind: "live", text: "Go." }, meta).live, true);
    assert.equal(toSuggestion({ kind: "snapshot", text: "Busy.", source: "template" }, meta).live, false);
  });

  it("busy advisor takes the snapshot path without touching the live turn", () => {
    return (async () => {
      let liveTouched = false;
      const channel: AdvisorChannel = {
        getStatus: async () => "running",
        runAndRead: async () => {
          liveTouched = true;
          return "x";
        },
      };
      const res = await inviteAdvisor(channel, baseOpts());
      assert.equal(res.kind, "snapshot");
      assert.equal(liveTouched, false);
    })();
  });

  it("permission-blocked advisor counts as busy (never steered)", async () => {
    let liveTouched = false;
    const res = await inviteAdvisor(
      {
        getStatus: async () => "permission",
        runAndRead: async () => {
          liveTouched = true;
          return "x";
        },
      },
      baseOpts(),
    );
    assert.equal(res.kind, "snapshot");
    assert.equal(liveTouched, false);
  });
});

describe("inviteAdvisor fallback matrix", () => {
  it("live text wins when the advisor is idle", async () => {
    const res = await inviteAdvisor(idleLive("Wait for CI — 2 checks running."), baseOpts());
    assert.equal(res.kind, "live");
  });

  it("unknown advisor id falls back to snapshot (skip + log, continue others)", async () => {
    const channel: AdvisorChannel = {
      getStatus: async () => null,
      runAndRead: async () => "never",
    };
    const res = await inviteAdvisor(channel, baseOpts());
    assert.equal(res.kind, "snapshot");
  });

  it("live throw falls back to snapshot", async () => {
    const channel: AdvisorChannel = {
      getStatus: async () => "idle",
      runAndRead: async () => {
        throw new Error("provider down");
      },
    };
    const res = await inviteAdvisor(channel, baseOpts());
    assert.equal(res.kind, "snapshot");
  });

  it("empty live text falls back to snapshot", async () => {
    const res = await inviteAdvisor(idleLive("   "), baseOpts());
    assert.equal(res.kind, "snapshot");
  });

  it("snapshot disabled + busy advisor skips silently", async () => {
    const channel: AdvisorChannel = {
      getStatus: async () => "running",
      runAndRead: async () => "never",
    };
    const res = await inviteAdvisor(channel, baseOpts({ snapshotOnBusy: false }));
    assert.deepEqual(res, { kind: "skipped", reason: "snapshot-disabled" });
  });

  it("aborted hook signal skips without calling the advisor", async () => {
    const c = new AbortController();
    c.abort();
    let touched = false;
    const channel: AdvisorChannel = {
      getStatus: async () => {
        touched = true;
        return "idle";
      },
      runAndRead: async () => "never",
    };
    const res = await inviteAdvisor(channel, baseOpts({ signal: c.signal }));
    assert.equal(res.kind, "skipped");
    assert.equal(touched, false);
  });

  it("each budget must fit the 30s hook window alone (sum guarded by abort)", async () => {
    await assert.rejects(
      inviteAdvisor(idleLive("x"), baseOpts({ liveTimeoutMs: 25000, snapshotTimeoutMs: 29000 })),
      /hook budget/,
    );
    // Busy-path budgets no longer throw on the sum: the live attempt costs
    // only a status check there, and the abort signal guards the total.
    const res = await inviteAdvisor(
      busyChannel({ runVoiceClone: async () => "Clone advice." }),
      baseOpts({ liveTimeoutMs: 24000, snapshotTimeoutMs: 15000 }),
    );
    assert.equal(res.kind, "snapshot");
  });
});

describe("fitsDataCap (64 KiB timeline item cap)", () => {
  const suggestion = (text: string): AdvisorSuggestion => ({
    advisorId: "paul",
    advisorTitle: "Paul",
    primaryId: "alice",
    text,
    live: true,
    at: new Date().toISOString(),
  });

  it("normal suggestions fit", () => {
    assert.equal(fitsDataCap(suggestion("Wait for CI.")), true);
    assert.ok(JSON.stringify(suggestion("x".repeat(500))).length < MAX_DATA_BYTES);
  });

  it("oversized payloads are rejected (unreachable by construction, enforced anyway)", () => {
    const huge = suggestion("ok");
    const padded = { ...huge, advisorId: "p".repeat(MAX_DATA_BYTES) };
    assert.equal(fitsDataCap(padded), false);
  });
});
