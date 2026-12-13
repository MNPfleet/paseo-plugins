import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  SuggestionStore,
  publishSuggestions,
  suggestionRowId,
  type TimelinePublisher,
} from "../server/advisor/publish";
import type { AdvisorSuggestion } from "../shared/advisor";
import {
  advisorSettingsSchema,
  advisorSuggestionSchema,
  displayAdvisorName,
  effectiveBudgets,
  lenientSettings,
  parseSeatReply,
  sanitizeNoticeText,
  splitVerdict,
} from "../shared/advisor";
import { getLatestAdvisorSuggestions } from "../shared/advisor";
import { NotifyRouteRegistry, publishNotice } from "../server/advisor/notice";
import { SEAT_TITLE } from "../shared/advisor";

const sug = (advisorId: string, live = true): AdvisorSuggestion => ({
  advisorId,
  advisorTitle: advisorId,
  primaryId: "alice",
  text: "Wait for CI.",
  live,
  at: new Date().toISOString(),
});

describe("SuggestionStore (daemon memory, cleared on restart)", () => {
  it("round-trips suggestions per primary", () => {
    const store = new SuggestionStore();
    assert.deepEqual(store.get("alice"), []);
    store.set("alice", [sug("paul")]);
    assert.equal(store.get("alice").length, 1);
    store.clear("alice");
    assert.deepEqual(store.get("alice"), []);
  });

  it("caps rows per primary at 8", () => {
    const store = new SuggestionStore();
    store.set("alice", Array.from({ length: 20 }, (_, i) => sug(`a${i}`)));
    assert.equal(store.get("alice").length, 8);
  });
});

describe("suggestionRowId (stable id replaces the row on re-append)", () => {
  it("is stable for the same turn and distinct across turns", () => {
    assert.equal(suggestionRowId("paul", "alice", "t1"), suggestionRowId("paul", "alice", "t1"));
    assert.notEqual(suggestionRowId("paul", "alice", "t1"), suggestionRowId("paul", "alice", "t2"));
    assert.notEqual(suggestionRowId("paul", "alice", "t1"), suggestionRowId("carol", "alice", "t1"));
  });
});

describe("publishSuggestions (never fails the primary turn)", () => {
  const published: Array<{ kind: string; version: number; data: unknown }> = [];
  const publisher: TimelinePublisher = {
    append: async (item) => {
      published.push({ kind: item.kind, version: item.version, data: item.data });
      return { seq: 1, epoch: "e" };
    },
  };

  it("appends one advisor-suggestion v1 row per suggestion", async () => {
    published.length = 0;
    const n = await publishSuggestions(publisher, "alice", "turn-9", [sug("paul"), sug("carol", false)]);
    assert.equal(n, 2);
    assert.ok(published.every((p) => p.kind === "advisor-suggestion" && p.version === 1));
  });

  it("drops oversized rows instead of failing the publish", async () => {
    published.length = 0;
    const huge = { ...sug("paul"), advisorId: "p".repeat(70 * 1024) };
    const n = await publishSuggestions(publisher, "alice", "turn-9", [huge, sug("carol")]);
    assert.equal(n, 1);
    assert.equal((published[0].data as AdvisorSuggestion).advisorId, "carol");
  });

  it("survives append failures (daemon hiccup must not surface)", async () => {
    const failing: TimelinePublisher = {
      append: async () => {
        throw new Error("daemon busy");
      },
    };
    const n = await publishSuggestions(failing, "alice", "turn-9", [sug("paul")]);
    assert.equal(n, 0);
  });
});

describe("shared/advisor.ts (Zod contracts, old→new round-trip)", () => {
  it("suggestion schema accepts live and snapshot records, rejects overlong text", () => {
    assert.ok(advisorSuggestionSchema.safeParse(sug("paul", true)).success);
    assert.ok(advisorSuggestionSchema.safeParse(sug("paul", false)).success);
    assert.equal(advisorSuggestionSchema.safeParse({ ...sug("paul"), text: "x".repeat(501) }).success, false);
  });

  it("settings carry the v1 defaults from the spec", () => {
    const parsed = advisorSettingsSchema.parse({});
    assert.equal(parsed.triggerMode, "question-only");
    assert.equal(parsed.condensedCharLimit, 6000);
    assert.equal(parsed.liveTimeoutMs, 25000);
    assert.equal(parsed.snapshotOnBusy, true);
    assert.equal(parsed.proactive, false);
  });

  it("superRefine rejects *, self-pairs, dupes and blanks", () => {
    const bad = (pairs: unknown) =>
      advisorSettingsSchema.safeParse({ advisorPairs: pairs });
    assert.equal(bad([{ primaryId: "*", advisorIds: ["p"] }]).success, false);
    assert.equal(bad([{ primaryId: "a", advisorIds: ["a"] }]).success, false);
    assert.equal(
      bad([
        { primaryId: "a", advisorIds: ["p"] },
        { primaryId: "a", advisorIds: ["q"] },
      ]).success,
      false,
    );
    assert.equal(bad([{ primaryId: "  ", advisorIds: ["p"] }]).success, false);
    assert.equal(
      bad([{ primaryId: "a", advisorIds: ["p", "q"] }]).success,
      true,
    );
  });

  it("lenientSettings salvages valid pairs and names dropped rows", () => {
    const out = lenientSettings({
      triggerMode: "question-only",
      advisorPairs: [
        { primaryId: "ellis", advisorIds: ["paul"] },
        { primaryId: "*", advisorIds: ["x"] },
        { primaryId: "ellis", advisorIds: ["y"] },
        { nope: true },
      ],
    });
    assert.ok(out);
    assert.equal(out.settings.advisorPairs.length, 1);
    assert.deepEqual(out.dropped, [1, 2, 3]);
  });

  it("lenientSettings returns null for fully-unparseable docs", () => {
    assert.equal(lenientSettings(null), null);
    assert.equal(lenientSettings({ triggerMode: "nonsense", advisorPairs: [] }), null);
    assert.equal(lenientSettings(42), null);
  });

  it("effectiveBudgets reports what actually runs", () => {
    assert.deepEqual(
      effectiveBudgets({ liveTimeoutMs: 25000, snapshotTimeoutMs: 15000 }),
      { liveMs: 12000, snapshotMs: 15000 },
    );
    assert.deepEqual(
      effectiveBudgets({ liveTimeoutMs: 5000, snapshotTimeoutMs: 5000 }),
      { liveMs: 5000, snapshotMs: 5000 },
    );
  });

  it("rpc contract advisor.get-latest round-trips", () => {
    // Lowercase: the SDK RPC name rule rejects uppercase.
    assert.equal(getLatestAdvisorSuggestions.name, "advisor.get-latest");
    const input = getLatestAdvisorSuggestions.input.parse({ primaryId: "alice" });
    const output = getLatestAdvisorSuggestions.output.parse({ suggestions: [sug("paul")] });
    assert.equal(input.primaryId, "alice");
    assert.equal(output.suggestions.length, 1);
  });

  it("ask-why fields are optional and capped (old server parses on a new client)", () => {
    // Old server → new client: both forward fields absent, record still parses.
    const legacy = advisorSuggestionSchema.parse(sug("paul"));
    assert.equal(legacy.reason, undefined);
    assert.equal(legacy.openQuestion, undefined);

    // New server → new client: present, and accepted up to the cap.
    const modern = advisorSuggestionSchema.parse({
      ...sug("paul"),
      reason: "r".repeat(500),
      openQuestion: "q".repeat(500),
    });
    assert.equal(modern.reason?.length, 500);
    assert.equal(modern.openQuestion?.length, 500);

    // Never required, but never unbounded either.
    assert.equal(advisorSuggestionSchema.safeParse({ ...sug("paul"), reason: "x".repeat(501) }).success, false);
    assert.equal(advisorSuggestionSchema.safeParse({ ...sug("paul"), openQuestion: "x".repeat(501) }).success, false);
  });

  it("rpc output accepts suggestions with and without the ask-why fields", () => {
    const legacy = getLatestAdvisorSuggestions.output.parse({ suggestions: [sug("paul")] });
    const modern = getLatestAdvisorSuggestions.output.parse({
      suggestions: [{ ...sug("paul"), reason: "wait for green CI", openQuestion: "Which job?" }],
    });
    assert.equal(legacy.suggestions[0].reason, undefined);
    assert.equal(modern.suggestions[0].reason, "wait for green CI");
    assert.equal(modern.suggestions[0].openQuestion, "Which job?");
  });
});

describe("minimal card display helpers (Option B)", () => {
  it("displayAdvisorName uses the first name", () => {
    assert.equal(displayAdvisorName("Paul decision-seat (89a50b88)"), "Paul");
    assert.equal(displayAdvisorName("Ellis"), "Ellis");
  });

  it("splitVerdict bolds the first sentence, mutes the rest", () => {
    assert.deepEqual(splitVerdict("Asking Ellis to list questions. So you can address each."), {
      verdict: "Asking Ellis to list questions.",
      detail: "So you can address each.",
    });
  });

  it("splitVerdict keeps single-sentence text whole", () => {
    assert.deepEqual(splitVerdict("Hold the deploy."), {
      verdict: "Hold the deploy.",
      detail: "",
    });
  });
});

describe("info tier: schema surface", () => {
  it("replies parse with tier and via without the fields set", () => {
    const base = advisorSuggestionSchema.parse(sug("paul"));
    assert.equal("tier" in base ? base.tier : undefined, undefined);
    const full = advisorSuggestionSchema.parse({
      ...sug("paul"),
      tier: "info",
      via: "sweep",
    });
    assert.equal(full.tier, "info");
    assert.equal(full.via, "sweep");
  });

  it("info settings carry quiet defaults (off until the user turns them on)", () => {
    const parsed = advisorSettingsSchema.parse({});
    assert.equal(parsed.notifyEnabled, false);
    assert.equal(parsed.sweepEnabled, false);
    assert.equal(parsed.sweepIntervalMin, 60);
    assert.equal(parsed.seatProvider, "");
    assert.equal(parsed.seatModel, "");
  });
});

describe("info tier: notice text hygiene", () => {
  it("sanitizeNoticeText strips fyi-style prefixes", () => {
    assert.equal(sanitizeNoticeText("FYI: build broke"), "build broke");
    assert.equal(sanitizeNoticeText("Heads-Up: tests flaky"), "tests flaky");
    assert.equal(sanitizeNoticeText("Decision: ship it"), "ship it");
  });

  it("sanitizeNoticeText clamps overlong text and drops empties", () => {
    const long = "x".repeat(600);
    const out = sanitizeNoticeText(long);
    assert.ok(out && out.length <= 500);
    assert.equal(out?.endsWith("…"), true);
    assert.equal(sanitizeNoticeText("FYI:    "), null);
    assert.equal(sanitizeNoticeText("   "), null);
  });

  it("parseSeatReply gates none-replies and strips bullets", () => {
    assert.deepEqual(parseSeatReply("none"), []);
    assert.deepEqual(parseSeatReply("Nothing notable."), []);
    assert.deepEqual(parseSeatReply("- a\n- b\n2. c"), ["a", "b", "c"]);
    assert.deepEqual(parseSeatReply("All builds green"), ["All builds green"]);
  });

  it("parseSeatReply caps at 5 lines", () => {
    const out = parseSeatReply("1\n2\n3\n4\n5\n6\n7");
    assert.equal(out.length, 5);
  });
});

describe("info tier: notify route registry", () => {
  const T0 = 1_000_000;

  it("binds pending tokens FIFO on agent.created", () => {
    const reg = new NotifyRouteRegistry();
    const t1 = reg.mint(T0);
    const t2 = reg.mint(T0 + 1);
    assert.equal(reg.resolve(t1, T0), null); // unbound tokens stay unrouted
    reg.onCreated("a1", "Alice", T0 + 5);
    assert.deepEqual(reg.resolve(t1, T0 + 5), { agentId: "a1", agentTitle: "Alice" });
    reg.onCreated("a2", "Bob", T0 + 6);
    assert.deepEqual(reg.resolve(t2, T0 + 6), { agentId: "a2", agentTitle: "Bob" });
    assert.equal(reg.resolve("nope", T0 + 6), null);
  });

  it("expires unbound tokens after the TTL", () => {
    const reg = new NotifyRouteRegistry(); // 30s TTL
    const t = reg.mint(T0);
    reg.onCreated("late", "Late", T0 + 31_000); // gc dropped the mint
    assert.equal(reg.resolve(t, T0 + 31_000), null);
  });

  it("plugin-born agents never consume a user's pending token", () => {
    const reg = new NotifyRouteRegistry();
    const t = reg.mint(T0);
    reg.onCreated("seat", "[advisor-shadow] Paul", T0 + 5);
    reg.onCreated("seat2", SEAT_TITLE, T0 + 5); // the info seat also skips
    reg.onCreated("user", "Real Agent", T0 + 6);
    assert.deepEqual(reg.resolve(t, T0 + 6), { agentId: "user", agentTitle: "Real Agent" });
  });
});

describe("info tier: publishNotice becomes one slim decision-shaped row", () => {
  const asPublisher = (appended: unknown[]): TimelinePublisher => ({ append: async (x) => void appended.push(x) });

  it("publishes a tier:info row, sanitized", async () => {
    const rows: unknown[] = [];
    const ok = await publishNotice(asPublisher(rows), {
      agentId: "seat-1",
      agentTitle: "Advisor info seat",
      primaryId: "ellis",
      via: "sweep",
    }, "FYI: tests failing in publish");
    assert.equal(ok, true);
    const row = rows[0] as { id: string; kind: string; version: number; data: AdvisorSuggestion };
    assert.match(row.id, /^advisor-info-seat-1-/);
    assert.equal(row.kind, "advisor-suggestion");
    assert.equal(row.version, 1);
    assert.equal(row.data.tier, "info");
    assert.equal(row.data.via, "sweep");
    assert.equal(row.data.text, "tests failing in publish");
  });

  it("never publishes empty notices, clamps overlong text, never throws", async () => {
    const rows: unknown[] = [];
    const pub = asPublisher(rows);
    assert.equal(await publishNotice(pub, { agentId: "s", agentTitle: "t", primaryId: "p", via: "notify" }, "FYI:  "), false);
    assert.equal(await publishNotice(pub, { agentId: "s", agentTitle: "t", primaryId: "p", via: "notify" }, "x0".repeat(40_000)), true);
    const clamped = (rows[0] as { data: AdvisorSuggestion }).data.text;
    assert.ok(clamped.length <= 500, "overlong text is clamped to the card cap");
    assert.equal(rows.length, 1);
    const broken = { append: async () => { throw new Error("boom"); } };
    assert.equal(await publishNotice(broken as TimelinePublisher, { agentId: "s", agentTitle: "t", primaryId: "p", via: "notify" }, "hello"), false);
  });
});
