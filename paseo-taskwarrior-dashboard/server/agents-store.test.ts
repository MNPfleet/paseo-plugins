import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentSnapshotStore, defaultAgentsDataDir } from "./agents-store.ts";
import type { AgentTelemetry } from "./agents.ts";

const row = (over: Partial<AgentTelemetry> = {}): AgentTelemetry => ({
  id: "a1",
  title: "Forge Senior",
  provider: "opencode",
  model: "opencode",
  status: "idle",
  attention: null,
  workspaceId: "w1",
  workspaceName: "2BFD-AF42-engineering",
  cwd: "~/2BFD-AF42-engineering",
  inputTokens: 10,
  cachedInputTokens: 2,
  outputTokens: 2,
  totalCostUsd: 0,
  contextUsed: 5,
  contextMax: 100,
  contextPercent: 5,
  department: "forge",
  hasUsage: true,
  ...over,
});

const fresh = (opts = {}) => {
  const store = new AgentSnapshotStore({ dir: mkdtempSync(join(tmpdir(), "tw-agents-")), ...opts });
  return store;
};

// Seeds must sit inside the 24h ghost window or latest() filters them out.
// A pinned calendar date becomes a time bomb the next day.
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

test("data dir sits under the plugin data dir", () => {
  assert.match(defaultAgentsDataDir(), /plugin-data.paseo-taskwarrior-dashboard.agents$/);
});

test("record then recent returns the row", () => {
  const store = fresh();
  store.record([row()], "2026-10-08T10:00:00Z");
  const got = store.recent("a1");
  assert.equal(got.length, 1);
  assert.equal(got[0].input_tokens, 10);
  store.close();
});

test("recent returns newest first and honours limit", () => {
  const store = fresh();
  store.record([row()], "2026-10-08T10:00:00Z");
  store.record([row({ inputTokens: 20 })], "2026-10-08T11:00:00Z");
  const got = store.recent("a1", 1);
  assert.equal(got.length, 1);
  assert.equal(got[0].snapshot_at, "2026-10-08T11:00:00Z");
  store.close();
});

test("record is idempotent at the same timestamp", () => {
  const store = fresh();
  store.record([row()], "2026-10-08T10:00:00Z");
  store.record([row({ inputTokens: 99 })], "2026-10-08T10:00:00Z");
  const got = store.recent("a1");
  assert.equal(got.length, 1);
  assert.equal(got[0].input_tokens, 99);
  store.close();
});

test("prune drops rows older than the cutoff", () => {
  const store = fresh();
  store.record([row()], "2026-10-01T00:00:00Z");
  store.prune("2026-10-08T00:00:00Z");
  assert.equal(store.recent("a1").length, 0);
  store.close();
});

test("record prunes on write so the table cannot grow unbounded", () => {
  const store = fresh({ retentionDays: 1 });
  store.record([row()], "2026-10-01T00:00:00Z");
  store.record([row()], "2026-10-08T00:00:00Z");
  assert.equal(store.recent("a1").length, 1);
  store.close();
});

test("latest returns a full agent row including department and hasUsage", () => {
  const store = fresh();
  store.record([row()], ago(2));
  const got = store.latest();
  assert.equal(got.length, 1);
  assert.equal(got[0].department, "forge");
  assert.equal(got[0].hasUsage, true);
  assert.equal(got[0].contextPercent, 5);
  assert.equal(got[0].title, "Forge Senior");
  assert.equal(got[0].workspaceId, "w1");
  store.close();
});

test("latest returns one row per agent, the newest", () => {
  const store = fresh();
  store.record([row(), row({ id: "a2", title: "Insight Junior", department: "insight" })], ago(3));
  store.record([row({ inputTokens: 500 })], ago(1));
  const got = store.latest();
  assert.equal(got.length, 2);
  const a1 = got.find((r) => r.id === "a1");
  assert.equal(a1?.inputTokens, 500);
  store.close();
});

test("latest recomputes contextPercent from stored columns", () => {
  const store = fresh();
  store.record([row({ contextUsed: 172632, contextMax: 1048576, contextPercent: null })], ago(2));
  assert.equal(store.latest()[0].contextPercent, 16);
  store.close();
});

test("latest yields a null percent when the stored window is zero", () => {
  const store = fresh();
  store.record([row({ contextUsed: 0, contextMax: 0, contextPercent: null, hasUsage: false })], ago(2));
  const got = store.latest()[0];
  assert.equal(got.contextPercent, null);
  assert.equal(got.hasUsage, false);
  store.close();
});

test("an empty store returns no rows rather than throwing", () => {
  const store = fresh();
  assert.deepEqual(store.latest(), []);
  store.close();
});