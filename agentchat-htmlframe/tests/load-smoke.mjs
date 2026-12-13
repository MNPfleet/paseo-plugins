/**
 * Load smoke: 50 concurrent HtmlFrame message round-trips through the real
 * client bridge, plus backpressure, idempotency, double-mount and 4 MiB gates.
 * Uses a virtual clock so results are deterministic. No daemon install needed.
 */
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

import { createFrameBridge } from "../client/bridge-client.ts";
import {
  BoundedIdSet,
  DEDUPE_MAX,
  MAX_MESSAGE_BYTES,
  normalizeSubmission,
} from "../shared/bridge-core.ts";

const RUN = `smoke-${Date.now().toString(36)}`;
const clock = { t: 0 };
const now = () => clock.t;
const outbound = [];
const inserts = [];
const statuses = [];
let active = true;

const composers = () => [
  {
    insertText: (text) => inserts.push(text),
    focus: async () => undefined,
  },
];

const dedupe = new BoundedIdSet(DEDUPE_MAX);

const makeBridge = () =>
  createFrameBridge({
    agentId: `${RUN}-agent`,
    composers,
    normalize: async (input) => {
      await new Promise((resolve) => setImmediate(resolve));
      return normalizeSubmission(input);
    },
    postToFrame: (message) => outbound.push(message),
    onStatus: (status) => statuses.push(status),
    isActive: () => active,
    onCancel: () => {
      active = false;
    },
    now,
    dedupe,
  });

const bridge = makeBridge();
const countOut = (type, code) =>
  outbound.filter((m) => m.type === type && (code === undefined || m.code === code)).length;
const since = (index) => outbound.slice(index);

const submission = (index) => ({
  type: "checklist.submit",
  messageId: `${RUN}-submit-${index}`,
  platform: "web",
  items: [
    { id: "scope", label: "Scope confirmed with the user", checked: true },
    { id: "tests", label: "Tests added and passing", checked: index % 2 === 0 },
  ],
  note: `batch ${index}`,
});

// Phase 1: 50 truly concurrent submits; the virtual clock advances 170 ms
// between launches, which matches the 6/s token refill.
const beforePhase1 = outbound.length;
const insertsBeforePhase1 = inserts.length;
const phase1Start = performance.now();
const phase1Tasks = [];
for (let index = 0; index < 50; index += 1) {
  clock.t += 170;
  phase1Tasks.push(bridge.handleMessage(submission(index)));
}
await Promise.all(phase1Tasks);
const phase1ElapsedMs = Number((performance.now() - phase1Start).toFixed(3));
const phase1 = since(beforePhase1);
const phase1Result = {
  requested: 50,
  injected: countOut("bridge.injected"),
  errors: phase1.filter((m) => m.type === "bridge.error").length,
  inserts: inserts.length - insertsBeforePhase1,
  elapsedMs: phase1ElapsedMs,
};
assert.equal(phase1Result.injected, 50, "all 50 round-trips must inject");
assert.equal(phase1Result.errors, 0);
assert.equal(phase1Result.inserts, 50);

// Phase 2: 50 concurrent pings at one clock tick -> bounded by the bucket.
const beforePhase2 = outbound.length;
const phase2Tasks = [];
for (let index = 0; index < 50; index += 1) {
  phase2Tasks.push(
    bridge.handleMessage({ type: "frame.ping", messageId: `${RUN}-ping-${index}` }),
  );
}
await Promise.all(phase2Tasks);
const phase2 = since(beforePhase2);
const phase2Result = {
  requested: 50,
  pongs: phase2.filter((m) => m.type === "bridge.pong").length,
  rateLimited: phase2.filter((m) => m.type === "bridge.error" && m.code === "RATE_LIMITED").length,
};
assert.equal(phase2Result.pongs + phase2Result.rateLimited, 50);
assert.ok(phase2Result.pongs >= 1 && phase2Result.pongs <= 12, "bucket capacity bounds the burst");
assert.ok(phase2Result.rateLimited >= 38, "the remaining burst must be throttled");

// Phase 3: replay 10 accepted ids -> dedupe drops them without extra inserts.
clock.t += 1000;
const beforePhase3 = outbound.length;
const insertsBeforePhase3 = inserts.length;
for (let index = 0; index < 10; index += 1) {
  clock.t += 170;
  await bridge.handleMessage(submission(index));
}
const phase3 = since(beforePhase3);
const phase3Result = {
  replayed: 10,
  acked: phase3.filter((m) => m.type === "bridge.ack").length,
  duplicates: statuses.filter((s) => s.code === "DUPLICATE").length,
  extraInserts: inserts.length - insertsBeforePhase3,
};
assert.equal(phase3Result.duplicates, 10, "replays must be idempotent");
assert.equal(phase3Result.extraInserts, 0);

// Phase 4: oversized inbound message is refused before parsing.
const beforePhase4 = outbound.length;
await bridge.handleMessage({
  type: "frame.ping",
  messageId: `${RUN}-huge`,
  payload: "x".repeat(MAX_MESSAGE_BYTES + 16),
});
const phase4 = since(beforePhase4);
const phase4Result = {
  code: phase4.find((m) => m.type === "bridge.error")?.code ?? "NONE",
};
assert.equal(phase4Result.code, "MSG_TOO_LARGE");

// Phase 5: a second mount sharing dedupe state cannot inject twice.
clock.t += 1000;
const secondMount = makeBridge();
const insertsBeforePhase5 = inserts.length;
await secondMount.handleMessage(submission(49));
const phase5Result = {
  extraInserts: inserts.length - insertsBeforePhase5,
};
assert.equal(phase5Result.extraInserts, 0, "second mount must see the shared dedupe id");

// Bounds and telemetry.
const snapshot = bridge.stats();
const bounds = {
  dedupeSize: dedupe.size,
  dedupeMax: DEDUPE_MAX,
  maxInFlight: snapshot.maxInFlight,
  outboundMessages: outbound.length,
  inserts: inserts.length,
};
assert.ok(bounds.dedupeSize <= DEDUPE_MAX);
assert.ok(bounds.maxInFlight <= 50);
assert.doesNotMatch(JSON.stringify(snapshot), /batch |Scope confirmed|agent/);

const report = {
  run: RUN,
  timestamp: new Date().toISOString(),
  phase1_concurrent_submits: phase1Result,
  phase2_backpressure_burst: phase2Result,
  phase3_idempotent_replay: phase3Result,
  phase4_oversize_guard: phase4Result,
  phase5_double_mount_guard: phase5Result,
  bounds,
  telemetry: snapshot,
  no_auto_send: true,
};
console.log(JSON.stringify(report, null, 2));
