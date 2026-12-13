import test from "node:test";
import assert from "node:assert/strict";
import { formatTokens, formatCost, contextLabel, tokenLabel, pctColor, sumTokens, clampWidth, measured, cacheRatio, cacheHitRate, totalTokens, sumField, peakContext, snapshotAge, share, agentTotal } from "./agents-format.ts";

test("abbreviates millions and thousands", () => {
  assert.equal(formatTokens(1824621), "1.82M");
  assert.equal(formatTokens(936), "936");
  assert.equal(formatTokens(0), "0");
});

test("cost renders as dash when zero, since every model on this host is free", () => {
  assert.equal(formatCost(0), "—");
  assert.equal(formatCost(0.42), "$0.42");
});

test("context label shows no data rather than NaN or 0%", () => {
  assert.equal(contextLabel(16), "16%");
  assert.equal(contextLabel(null), "no data");
  assert.equal(contextLabel(0), "0%");
});

test("token label shows no data when the agent reported no usage", () => {
  // Guards against a closed agent rendering a bare "0", which reads as
  // "spent nothing" when in fact no usage was ever recorded.
  assert.equal(tokenLabel(0, false), "no data");
  assert.equal(tokenLabel(1824621, true), "1.82M");
});

test("context colour escalates on a full window", () => {
  assert.equal(pctColor(16), "green");
  assert.equal(pctColor(60), "amber");
  assert.equal(pctColor(90), "red");
  assert.equal(pctColor(null), "muted");
});
// --- Round 1 review fixes: aggregates must not invent zeros ---

test("aggregate token sum ignores agents with no recorded usage", () => {
  // Two closed agents would otherwise render "0 IN", reading as "spent nothing"
  // when nothing was ever measured.
  assert.equal(sumTokens([]), "no data");
  assert.equal(sumTokens([{ tokens: 0, hasUsage: false }]), "no data");
  assert.equal(sumTokens([{ tokens: 100, hasUsage: true }, { tokens: 0, hasUsage: false }]), "100");
  assert.equal(sumTokens([{ tokens: 1_000_000, hasUsage: true }]), "1.00M");
});

test("context bar width is clamped to the track", () => {
  // A usage figure above its own max must not render a bar wider than 100%.
  assert.equal(clampWidth(180), 100);
  assert.equal(clampWidth(-5), 0);
  assert.equal(clampWidth(null), 0);
  assert.equal(clampWidth(42), 42);
});

test("a negative counter never renders as a negative number", () => {
  assert.equal(formatTokens(-5), "0");
  assert.equal(formatTokens(NaN), "0");
});

// --- Redesign helpers: grounded aggregates ---

const rows = (over: Partial<any> = {}) => [
  { inputTokens: 100, cachedInputTokens: 1500, outputTokens: 10, hasUsage: true, ...over },
  { inputTokens: 50, cachedInputTokens: 500, outputTokens: 5, hasUsage: true },
];

test("inputTokens is only the uncached portion, so cache ratio is the real story", () => {
  // input 150 vs cached 2000 -> 13.33x
  const r = cacheRatio(rows());
  assert.ok(r !== null && Math.abs(r - 13.3333) < 0.01, String(r));
});

test("cache hit rate reports cached share of all prompt tokens", () => {
  // cached 2000 / (150 input + 2000 cached) = 93%
  assert.equal(cacheHitRate(rows()), 93);
});

test("total tokens counts cached, which inputTokens alone misses by ~16x", () => {
  // 150 + 2000 + 15 = 2165, versus 150 if only inputTokens were counted
  assert.equal(totalTokens(rows()), 2165);
  assert.equal(sumField(rows(), (r) => r.inputTokens), 150);
});

test("aggregates ignore agents with no recorded usage", () => {
  const withGhost = [...rows(), { inputTokens: 9999, cachedInputTokens: 9999, outputTokens: 0, hasUsage: false }];
  assert.equal(totalTokens(withGhost), 2165);
  assert.equal(sumField(withGhost, (r) => r.inputTokens), 150);
});

test("aggregates on an all-unmeasured fleet report nothing rather than zero", () => {
  const ghosts = [{ inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, hasUsage: false }];
  assert.equal(totalTokens(ghosts), 0);
  assert.equal(cacheRatio(ghosts), null);
  assert.equal(cacheHitRate(ghosts), null);
});

test("peak context finds the pressured agent that a mean would hide", () => {
  // mean of 7 and 31 is 19; the agent that matters is 31
  assert.equal(peakContext([7, 31, 20, null]), 31);
  assert.equal(peakContext([null, null]), null);
  assert.equal(peakContext([]), null);
});

test("snapshot age is human readable and NaN-safe", () => {
  const now = Date.parse("2026-10-08T12:00:00Z");
  assert.equal(snapshotAge("2026-10-08T11:59:30Z", now), "30s ago");
  assert.equal(snapshotAge("2026-10-08T11:30:00Z", now), "30m ago");
  assert.equal(snapshotAge("2026-10-08T09:00:00Z", now), "3h ago");
  assert.equal(snapshotAge("2026-10-06T12:00:00Z", now), "2d ago");
  assert.equal(snapshotAge("not-a-date", now), null);
  assert.equal(snapshotAge(null, now), null);
  assert.equal(snapshotAge("", now), null);
});

test("share clamps and never divides by zero", () => {
  assert.equal(share(50, 200), 25);
  assert.equal(share(0, 0), 0);
  assert.equal(share(10, 0), 0);
  assert.equal(share(300, 200), 100);
});

// A finished agent is not a blocked one. 28 of 57 agents carry
// attention:"finished", so counting every non-null attention would report
// "29 need attention" when exactly 1 agent is actually blocked.
test("only a permission or error counts as needing attention", () => {
  const action = (a: any) => a.attention != null && a.attention !== "finished";
  assert.equal(action({ attention: "permission" }), true);
  assert.equal(action({ attention: "error" }), true);
  assert.equal(action({ attention: "finished" }), false);
  assert.equal(action({ attention: null }), false);

  const fleet = [
    { attention: null }, { attention: "finished" }, { attention: "finished" },
    { attention: "error" },
  ];
  assert.equal(fleet.filter(action).length, 1);
});

// --- Boundary hardening: pin the exact behaviour of every exported helper ---

test("formatTokens pins the k/M boundaries exactly", () => {
  assert.equal(formatTokens(0), "0");
  assert.equal(formatTokens(999), "999");
  assert.equal(formatTokens(1000), "1.0k");
  assert.equal(formatTokens(1_000_000), "1.00M");
  assert.equal(formatTokens(Infinity), "0");
  assert.equal(formatTokens(-Infinity), "0");
});

// BUG: formatTokens(999_999) renders "1000.0k" instead of "1.00M" — the
// k-branch's one-decimal rounding promotes the value across the million
// boundary while staying in k units, so a figure just under a million
// displays as an exact million.
test("formatTokens just below a million shows as M, not as 1000.0k", () => {
  // Rounding in the k branch must not produce a figure that reads as a full million.
  assert.equal(formatTokens(999_999), "1.00M");
  assert.equal(formatTokens(999_949), "999.9k");
});

test("clampWidth pins every edge of the 0..100 track", () => {
  assert.equal(clampWidth(null), 0);
  assert.equal(clampWidth(0), 0);
  assert.equal(clampWidth(-1), 0);
  assert.equal(clampWidth(100), 100);
  assert.equal(clampWidth(101), 100);
  assert.equal(clampWidth(NaN), 0);
});

test("context label renders null as no data and passes other values through unclamped", () => {
  assert.equal(contextLabel(null), "no data");
  assert.equal(contextLabel(0), "0%");
  assert.equal(contextLabel(100), "100%");
  assert.equal(contextLabel(150), "150%");
});

test("pct colour thresholds match the CPU/RAM/DISK health indicators exactly", () => {
  // >80 red, >50 amber, else green, null muted — pinned hard so the Measure
  // tab can never drift from the health indicators it sits beside.
  assert.equal(pctColor(null), "muted");
  assert.equal(pctColor(81), "red");
  assert.equal(pctColor(80), "amber");
  assert.equal(pctColor(51), "amber");
  assert.equal(pctColor(50), "green");
  assert.equal(pctColor(0), "green");
});

test("token sum reports no data for empty and wholly-unmeasured fleets", () => {
  assert.equal(sumTokens([]), "no data");
  assert.equal(sumTokens([{ tokens: 5, hasUsage: false }, { tokens: 9, hasUsage: false }]), "no data");
});

test("token sum counts only measured rows and abbreviates the total", () => {
  assert.equal(
    sumTokens([
      { tokens: 600, hasUsage: true },
      { tokens: 5, hasUsage: false },
      { tokens: 400, hasUsage: true },
    ]),
    "1.0k",
  );
  assert.equal(sumTokens([{ tokens: 1_234_567, hasUsage: true }]), "1.23M");
});

test("share pins part>whole, zero denominators, negatives and non-finite input", () => {
  assert.equal(share(250, 100), 100);
  assert.equal(share(10, 0), 0);
  assert.equal(share(0, 0), 0);
  assert.equal(share(-10, 100), 0);
  assert.equal(share(10, -100), 0);
  assert.equal(share(-10, -100), 0);
  assert.equal(share(NaN, 100), 0);
  assert.equal(share(10, NaN), 0);
});

test("cache ratio is 0, not null, when cached is zero but input was reported", () => {
  // An agent that reported usage with no cache hits measured a real 0%,
  // which must not be confused with "nothing measured".
  const rows = [{ inputTokens: 100, cachedInputTokens: 0, outputTokens: 0, hasUsage: true }];
  assert.equal(cacheRatio(rows), 0);
  assert.equal(cacheHitRate(rows), 0);
});

test("cache ratio with no uncached input reports null rather than infinity", () => {
  const rows = [{ inputTokens: 0, cachedInputTokens: 100, outputTokens: 0, hasUsage: true }];
  assert.equal(cacheRatio(rows), null);
});

test("cache aggregates ignore hasUsage:false rows entirely", () => {
  // The ghost's cached 999 must not lift the ratio above 0.
  const rows = [
    { inputTokens: 100, cachedInputTokens: 0, outputTokens: 0, hasUsage: true },
    { inputTokens: 999, cachedInputTokens: 999, outputTokens: 0, hasUsage: false },
  ];
  assert.equal(cacheRatio(rows), 0);
  assert.equal(cacheHitRate(rows), 0);
});

test("totalTokens and sumField skip rows that never reported usage", () => {
  const rows = [
    { inputTokens: 7, cachedInputTokens: 3, outputTokens: 2, hasUsage: true },
    { inputTokens: 999, cachedInputTokens: 999, outputTokens: 999, hasUsage: false },
  ];
  assert.equal(totalTokens(rows), 12);
  assert.equal(sumField(rows, (r) => r.inputTokens), 7);
  assert.equal(sumField([], (r) => r.inputTokens), 0);
});

test("peak context survives empty, all-null and single-value input", () => {
  assert.equal(peakContext([]), null);
  assert.equal(peakContext([null, null, null]), null);
  assert.equal(peakContext([42]), 42);
  assert.equal(peakContext([null, 10, null, 55, 3]), 55);
});

test("snapshot age clamps future timestamps and pins the 59/60s boundary", () => {
  const now = Date.parse("2026-10-08T12:00:00Z");
  assert.equal(snapshotAge("2026-10-08T12:00:30Z", now), "0s ago"); // future, never negative
  assert.equal(snapshotAge("2026-10-08T12:00:00Z", now), "0s ago");
  assert.equal(snapshotAge("2026-10-08T11:59:01Z", now), "59s ago");
  assert.equal(snapshotAge("2026-10-08T11:59:00Z", now), "1m ago");
  assert.equal(snapshotAge("not-a-date", now), null);
  assert.equal(snapshotAge(null, now), null);
  assert.equal(snapshotAge("", now), null);
  assert.equal(snapshotAge(undefined, now), null);
});

test("measured keeps only rows that reported usage", () => {
  const real = { inputTokens: 1, cachedInputTokens: 1, outputTokens: 1, hasUsage: true };
  const ghost = { inputTokens: 999, cachedInputTokens: 999, outputTokens: 999, hasUsage: false };
  assert.deepEqual(measured([real, ghost]), [real]);
  assert.deepEqual(measured([ghost]), []);
  assert.deepEqual(measured([]), []);
});

test("agentTotal is the only honest basis for ranking or sharing", () => {
  // inputTokens alone is the uncached slice, so dividing by a fleet total that
  // includes cached made a 50% consumer display as 3.1%.
  const a = { inputTokens: 1000, cachedInputTokens: 15000, outputTokens: 100 };
  assert.equal(agentTotal(a), 16100);
  const fleet = [{ ...a, hasUsage: true }, { ...a, hasUsage: true }];
  const fleetTotal = totalTokens(fleet);
  assert.equal(share(agentTotal(a), fleetTotal).toFixed(1), "50.0");
  // The old denominator mismatch: input-only over a full total understates ~16x.
  assert.ok(share(a.inputTokens, fleetTotal) < 4);
});
