import test from "node:test";
import assert from "node:assert/strict";
import { mapAgent, maskProvider, maskModel, maskPath } from "./agents.ts";

const raw = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  title: "CEO (command)",
  provider: "opencode/opencode/mimo-v2.6-flash-free",
  model: "opencode/opencode/mimo-v2.6-flash-free",
  status: "running",
  workspaceId: "w1",
  cwd: "/home/x/2BFD-AF42-command",
  lastUsage: {
    inputTokens: 1383822,
    outputTokens: 20811,
    cachedInputTokens: 5,
    totalCostUsd: 0,
    contextWindowUsedTokens: 172632,
    contextWindowMaxTokens: 1048576,
  },
  ...over,
});

test("maps cumulative tokens from lastUsage", () => {
  const m = mapAgent(raw());
  assert.equal(m.inputTokens, 1383822);
  assert.equal(m.outputTokens, 20811);
  assert.equal(m.cachedInputTokens, 5);
});

test("closed agent is flagged no-data rather than zero usage", () => {
  const m = mapAgent(raw({ status: "closed", lastUsage: {} }));
  assert.equal(m.hasUsage, false);
  assert.equal(m.contextPercent, null);
});

test("an agent with real usage is flagged as having usage", () => {
  assert.equal(mapAgent(raw()).hasUsage, true);
});

test("a missing lastUsage is also flagged no-data", () => {
  const m = mapAgent(raw({ lastUsage: undefined }));
  assert.equal(m.hasUsage, false);
  assert.equal(m.inputTokens, 0);
});

test("null title and model from the daemon are coerced, never passed through", () => {
  const m = mapAgent(raw({ title: null, model: null }));
  assert.equal(m.title, "untitled");
  assert.equal(m.model, "");
});

test("zero context window yields null percent instead of NaN", () => {
  const m = mapAgent(raw({
    lastUsage: { inputTokens: 5, contextWindowUsedTokens: 0, contextWindowMaxTokens: 0 },
  }));
  assert.equal(m.contextPercent, null);
  assert.ok(!Number.isNaN(m.contextPercent as unknown as number));
});

test("missing context window yields null percent", () => {
  const m = mapAgent(raw({ lastUsage: { inputTokens: 5 } }));
  assert.equal(m.contextPercent, null);
});

test("context percent is relative to this agent's own window", () => {
  const big = mapAgent(raw({
    lastUsage: { contextWindowUsedTokens: 171579, contextWindowMaxTokens: 1048576 },
  }));
  const small = mapAgent(raw({
    id: "a2",
    lastUsage: { contextWindowUsedTokens: 101203, contextWindowMaxTokens: 200000 },
  }));
  assert.equal(big.contextPercent, 16);
  assert.equal(small.contextPercent, 51);
});

test("maskProvider reduces a full model path to the provider only", () => {
  assert.equal(maskProvider("opencode/opencode/mimo-v2.6-flash-free"), "opencode");
  assert.equal(maskProvider("opencode"), "opencode");
  assert.equal(maskProvider(null), "");
});

test("maskModel never returns a full model id", () => {
  assert.equal(maskModel("opencode/opencode/mimo-v2.6-flash-free", "opencode"), "opencode");
  assert.equal(maskModel(null, "opencode"), "");
  assert.equal(maskModel("", "opencode"), "");
});

test("maskPath collapses the home directory to ~", () => {
  assert.equal(maskPath("/home/x/2BFD-AF42-command"), "~/2BFD-AF42-command");
});

test("maskPath leaves an already-masked path untouched", () => {
  assert.equal(maskPath("~/.paseo/worktrees/x"), "~/.paseo/worktrees/x");
});

test("maskPath handles null without throwing", () => {
  assert.equal(maskPath(null), "");
});

test("workspaceName derives from the masked path's last segment", () => {
  assert.equal(mapAgent(raw()).workspaceName, "2BFD-AF42-command");
  assert.equal(mapAgent(raw({ cwd: null })).workspaceName, "");
});

test("masked telemetry leaks neither a full model id nor an absolute home path", () => {
  const m = mapAgent(raw());
  const wire = JSON.stringify(m);
  assert.ok(!wire.includes("mimo-v2.6-flash-free"), wire);
  assert.ok(!wire.includes("/home/x"), wire);
});

test("department is resolved from the SSOT group and title fallback", () => {
  assert.equal(mapAgent(raw({ title: "Forge Senior S3 guard" })).department, "forge");
  assert.equal(mapAgent(raw({ title: "CEO (command)" })).department, "CEO");
  assert.equal(mapAgent(raw({ title: "Ellis successor" })).department, "other");
});

test("attention is null unless the agent needs it", () => {
  assert.equal(mapAgent(raw()).attention, null);
  assert.equal(
    mapAgent(raw({ pendingPermissions: [{ id: "p1" }] })).attention,
    "permission",
  );
  assert.equal(mapAgent(raw({ requiresAttention: true })).attention, "unknown");
});
// --- Task 4: handler ---

import { handleGetAgents } from "./agents.ts";
import { AgentSnapshotStore } from "./agents-store.ts";
import { getAgents } from "../shared/contracts.shared.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const daemonAgent = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  title: "Forge Senior S3 guard",
  provider: "opencode/opencode/mimo-v2.6-flash-free",
  model: "opencode/opencode/mimo-v2.6-flash-free",
  status: "running",
  workspaceId: "w1",
  cwd: "/home/x/2BFD-AF42-command",
  lastUsage: {
    inputTokens: 10, outputTokens: 2, cachedInputTokens: 1, totalCostUsd: 0,
    contextWindowUsedTokens: 5, contextWindowMaxTokens: 100,
  },
  ...over,
});

// Relative to now: latestRows() only serves rows inside the 24h ghost window,
// so a pinned calendar date here becomes a time bomb (cf. 2026-10-08 seeds).
const SEED_AT = new Date(Date.now() - 3_600_000).toISOString();

function harness(agents: any[]) {
  const store = new AgentSnapshotStore({ dir: mkdtempSync(join(tmpdir(), "tw-agents-")) });
  const daemon: any = {
    get: async () => ({
      fetchAgents: async () => ({
        entries: agents.map((a) => (a === null ? null : { agent: a })),
        pageInfo: { hasMore: false },
      }),
    }),
  };
  return { store, daemon, close: () => store.close() };
}

test("returns masked telemetry and records a snapshot", async () => {
  const h = harness([daemonAgent()]);
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, h.daemon);
  assert.equal(res.agents.length, 1);
  assert.equal(res.agents[0].provider, "opencode");
  assert.equal(res.agents[0].department, "forge");
  assert.ok(!JSON.stringify(res).includes("/home/x"));
  assert.ok(!JSON.stringify(res).includes("mimo-v2.6-flash-free"));
  assert.equal(res.stale, false);
  assert.equal(res.error, null);
  assert.equal(h.store.recent("a1").length, 1);
  (getAgents as any).output.parse(res);
  h.close();
});

test("daemon failure returns schema-valid cached rows rather than an empty list", async () => {
  const h = harness([daemonAgent()]);
  await handleGetAgents({ view: "all", workspaceId: null }, h.store, h.daemon);
  const broken: any = { get: async () => { throw new Error("daemon down"); } };
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, broken);
  assert.equal(res.stale, true);
  assert.equal(res.error, "daemon down");
  assert.equal(res.agents.length, 1);
  assert.equal(res.agents[0].department, "forge");
  (getAgents as any).output.parse(res);
  h.close();
});

test("daemon failure with an empty store returns an empty list, not a throw", async () => {
  const h = harness([]);
  const broken: any = { get: async () => { throw new Error("daemon down"); } };
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, broken);
  assert.equal(res.stale, true);
  assert.deepEqual(res.agents, []);
  (getAgents as any).output.parse(res);
  h.close();
});

test("workspaceId filters to agents in that workspace", async () => {
  const h = harness([daemonAgent(), daemonAgent({ id: "a2", workspaceId: "w2" })]);
  const res: any = await handleGetAgents({ view: "all", workspaceId: "w2" }, h.store, h.daemon);
  assert.deepEqual(res.agents.map((a: any) => a.id), ["a2"]);
  h.close();
});

test("protocol view keeps strays under other", async () => {
  const h = harness([daemonAgent(), daemonAgent({ id: "a2", title: "Ellis successor" })]);
  const res: any = await handleGetAgents({ view: "protocol", workspaceId: null }, h.store, h.daemon);
  assert.equal(res.agents.find((a: any) => a.id === "a1").department, "forge");
  assert.equal(res.agents.find((a: any) => a.id === "a2").department, "other");
  h.close();
});

test("totals aggregate across agents", async () => {
  // Both agents share a 100-token window: 5% and 50%, mean 28.
  const h = harness([
    daemonAgent(),
    daemonAgent({
      id: "a2",
      lastUsage: { inputTokens: 10, outputTokens: 2, contextWindowUsedTokens: 50, contextWindowMaxTokens: 100 },
    }),
  ]);
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, h.daemon);
  assert.equal(res.totals.agents, 2);
  assert.equal(res.totals.inputTokens, 20);
  assert.equal(res.totals.contextPercent, 28);
  h.close();
});

test("totals contextPercent is null when no agent has a window", async () => {
  const h = harness([daemonAgent({ lastUsage: { inputTokens: 4 } })]);
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, h.daemon);
  assert.equal(res.totals.contextPercent, null);
  h.close();
});

// --- Round 1 review fixes: masking leaks ---

test("maskModel never returns a slash-less model id", () => {
  // A slash-less id split("/")[0] is the whole string, so it used to ship verbatim.
  assert.equal(maskModel("gpt-5.4", "opencode"), "opencode");
  assert.equal(maskModel("space-bunny-free", "opencode"), "opencode");
  assert.equal(maskModel("claude-sonnet-4.5", "opencode"), "opencode");
});

test("maskPath masks any home-shaped prefix, not just this process's HOME", () => {
  // Lane homes span disks and users (/run/media/x, /root, other /home users).
  assert.equal(maskPath("/home/other/agent"), "~/agent");
  assert.equal(maskPath("/home/x/2BFD-AF42-command"), "~/2BFD-AF42-command");
  assert.ok(maskPath("/root/agents/x").startsWith("~"));
});

test("maskPath masks a /Users prefix too", () => {
  assert.equal(maskPath("/Users/someone/agents"), "~/agents");
});

test("title carrying a path or model id is sanitized", () => {
  const m = mapAgent(raw({ title: "failed on /home/secret/path with gpt-5.4" }));
  const wire = JSON.stringify(m);
  assert.ok(!wire.includes("/home/secret"), wire);
  assert.ok(!wire.includes("gpt-5.4"), wire);
});

test("workspaceName is never a bare tilde", () => {
  assert.notEqual(mapAgent(raw({ cwd: "/home/x" })).workspaceName, "~");
});

// --- Round 1 review fixes: resilience ---

test("one malformed entry does not discard the whole fleet", async () => {
  // A null entry used to throw into the catch, returning zero agents fleet-wide.
  const h = harness([daemonAgent(), null as any, daemonAgent({ id: "a3" })]);
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, h.daemon);
  assert.equal(res.stale, false);
  assert.deepEqual(res.agents.map((a: any) => a.id), ["a1", "a3"]);
  h.close();
});

test("an entry whose agent is null is skipped, not fatal", async () => {
  const store = new AgentSnapshotStore({ dir: mkdtempSync(join(tmpdir(), "tw-agents-")) });
  const withNullAgent: any = {
    get: async () => ({
      fetchAgents: async () => ({
        entries: [{ agent: daemonAgent() }, { agent: null }, null],
        pageInfo: { hasMore: false },
      }),
    }),
  };
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, store, withNullAgent);
  assert.equal(res.stale, false);
  assert.deepEqual(res.agents.map((a: any) => a.id), ["a1"]);
  store.close();
});

test("a repeated cursor terminates instead of looping to MAX_PAGES", async () => {
  const h = harness([daemonAgent()]);
  const looping: any = {
    get: async () => ({
      fetchAgents: async () => ({
        entries: [{ agent: daemonAgent() }],
        pageInfo: { hasMore: true, nextCursor: "SAME" },
      }),
    }),
  };
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, looping);
  // Must dedupe rather than return the same agent once per page.
  assert.equal(res.agents.length, 1);
  h.close();
});

test("a stale response reports the age of the data it served", async () => {
  const h = harness([daemonAgent()]);
  h.store.record(
    [{ id: "a1", title: "Forge Senior S3 guard", provider: "opencode", model: "opencode",
       status: "idle", attention: null, workspaceId: "w1", workspaceName: "w", cwd: "~/w",
       inputTokens: 10, cachedInputTokens: 0, outputTokens: 0, totalCostUsd: 0,
       contextUsed: 5, contextMax: 100, contextPercent: 5, department: "forge", hasUsage: true }],
    SEED_AT,
  );
  const broken: any = { get: async () => { throw new Error("daemon down"); } };
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, broken);
  assert.equal(res.stale, true);
  // snapshotAt must reflect when the data was captured, not request time.
  assert.equal(res.snapshotAt, SEED_AT);
  h.close();
});

test("an entry missing a context window never yields a NaN percent", async () => {
  const h = harness([daemonAgent({ lastUsage: { inputTokens: 5, contextWindowUsedTokens: 9, contextWindowMaxTokens: 0 } })]);
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, h.daemon);
  assert.equal(res.agents[0].contextPercent, null);
  h.close();
});

test("a usage figure above its own max is clamped, not over 100", async () => {
  const h = harness([daemonAgent({ lastUsage: { inputTokens: 5, contextWindowUsedTokens: 180, contextWindowMaxTokens: 100 } })]);
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, h.daemon);
  assert.ok(res.agents[0].contextPercent <= 100);
  h.close();
});

// --- Refactor round 1 ---

test("an agent deleted long ago does not resurface as a ghost", async () => {
  // latest() had no recency bound, so a row up to retentionDays old came back
  // as if the agent were still on the host.
  const h = harness([daemonAgent()]);
  h.store.record(
    [{ id: "ghost", title: "Ellis successor", provider: "opencode", model: "opencode",
       status: "closed", attention: null, workspaceId: null, workspaceName: "", cwd: "",
       inputTokens: 5, cachedInputTokens: 0, outputTokens: 0, totalCostUsd: 0,
       contextUsed: 0, contextMax: 0, contextPercent: null, department: "other", hasUsage: false }],
    "2020-01-01T00:00:00Z",
  );
  const broken: any = { get: async () => { throw new Error("daemon down"); } };
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, broken);
  assert.equal(res.stale, true);
  assert.equal(res.agents.some((a: any) => a.id === "ghost"), false);
  h.close();
});

test("a recent cached agent is still served on a daemon outage", async () => {
  const h = harness([daemonAgent()]);
  await handleGetAgents({ view: "all", workspaceId: null }, h.store, h.daemon);
  const broken: any = { get: async () => { throw new Error("daemon down"); } };
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, broken);
  assert.equal(res.agents.length, 1);
  h.close();
});

test("the handler ignores view, since grouping is a client concern", async () => {
  // view is part of the contract for the client, but the server returns the same
  // rows either way; department is already on every row.
  const h = harness([daemonAgent(), daemonAgent({ id: "a2", title: "Ellis successor" })]);
  const all: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, h.daemon);
  const proto: any = await handleGetAgents({ view: "protocol", workspaceId: null }, h.store, h.daemon);
  assert.deepEqual(all.agents.map((a: any) => a.id), proto.agents.map((a: any) => a.id));
  h.close();
});

test("a filtered request still snapshots every workspace", async () => {
  // Recording only the filtered set would let other workspaces' rows age out of
  // the ghost window and vanish from a later all-workspaces stale response.
  const h = harness([daemonAgent({ workspaceId: "w1" }), daemonAgent({ id: "a2", workspaceId: "w2" })]);
  await handleGetAgents({ view: "all", workspaceId: "w1" }, h.store, h.daemon);
  assert.equal(h.store.recent("a2").length, 1, "a2 must be snapshotted despite the filter");
  assert.equal(h.store.recent("a1").length, 1);
  h.close();
});

test("id-less agents get a unique id, not a shared empty string", async () => {
  // Previously the dedupe key was never written back, so every id-less agent
  // shipped as id:"". That produced duplicate React keys and made tapping one
  // expand every id-less row in the list.
  const h = harness([
    daemonAgent({ id: "", title: "anon one" }),
    daemonAgent({ id: "", title: "anon two" }),
    daemonAgent({ id: "real" }),
  ]);
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, h.daemon);
  const ids = res.agents.map((a: any) => a.id);
  assert.equal(ids.length, 3, "no agent may be dropped by dedupe");
  assert.equal(new Set(ids).size, 3, `ids must be unique, got ${JSON.stringify(ids)}`);
  assert.ok(ids.includes("real"), "a real id is preserved verbatim");
  h.close();
});

test("an anonymous generated id cannot overwrite a real agent", async () => {
  const h = harness([
    daemonAgent({ id: "0", title: "real zero" }),
    daemonAgent({ id: "", title: "anon" }),
  ]);
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, h.daemon);
  const titles = res.agents.map((a: any) => a.title);
  assert.ok(titles.includes("real zero"), "the real agent must survive dedupe");
  assert.equal(res.agents.length, 2);
  h.close();
});

test("stale with no cached snapshot reports no snapshot time", async () => {
  const h = harness([]);
  const broken: any = { get: async () => { throw new Error("daemon down"); } };
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, broken);
  assert.equal(res.stale, true);
  // A fresh timestamp here would render as "0s ago" plus "Showing last good
  // snapshot" while there is no snapshot at all.
  assert.equal(res.snapshotAt, "");
  h.close();
});
