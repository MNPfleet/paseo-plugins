import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgentTelemetry } from "../shared/contracts";
import {
  createHandlers,
  type HandlerContext,
} from "./handlers";

// --- Helpers ---

function makeTempDir(): string {
  const dir = path.join(os.tmpdir(), `paseo-handler-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function makeCtx(overrides: Partial<HandlerContext> = {}): HandlerContext {
  return {
    dataDir: makeTempDir(),
    now: () => "2026-01-01T00:00:00.000Z",
    listAgents: overrides.listAgents ?? (async () => []),
    delegateToAgent: overrides.delegateToAgent ?? (async () => {
      return "done";
    }),
    evaluateExitCondition: overrides.evaluateExitCondition ?? (async () => false),
    ...overrides,
  };
}

const baseAgents = [
  { id: "a1", title: "Forge Lead", department: "forge" },
  { id: "a2", title: "Studio Designer", department: "studio" },
  { id: "a3", title: "Global Main CEO", department: null },
];

// --- agent.manager.list ---

test("agent.manager.list returns agents grouped by department", async () => {
  const ctx = makeCtx({ listAgents: async () => baseAgents });
  const handlers = createHandlers(ctx);

  const result = await handlers["tw.agent.manager.list"]({
    view: "protocol",
    workspaceId: "ws-1",
  });

  assert.ok(result);
  assert.equal(result.error, null);
  assert.equal(result.totals.agents, 3);
  assert.ok(result.agents.length === 3);

  // Check agents are sorted by protocol order (forge before studio before other)
  const forgeIdx = result.agents.findIndex((a: AgentTelemetry) => a.id === "a1");
  const studioIdx = result.agents.findIndex((a: AgentTelemetry) => a.id === "a2");
  const otherIdx = result.agents.findIndex((a: AgentTelemetry) => a.id === "a3");
  assert.ok(forgeIdx < studioIdx);
  assert.ok(studioIdx < otherIdx);

  // Check byDepartment counts
  assert.equal(result.totals.byDepartment.forge, 1);
  assert.equal(result.totals.byDepartment.studio, 1);
  assert.ok(result.totals.byDepartment.other >= 1);
});

test("agent.manager.list handles empty agent list", async () => {
  const ctx = makeCtx({ listAgents: async () => [] });
  const handlers = createHandlers(ctx);

  const result = await handlers["tw.agent.manager.list"]({});
  assert.equal(result.totals.agents, 0);
  assert.deepEqual(result.agents, []);
  assert.equal(result.error, null);
});

test("agent.manager.list handles listAgents failure gracefully", async () => {
  const ctx = makeCtx({
    listAgents: async () => {
      throw new Error("daemon unavailable");
    },
  });
  const handlers = createHandlers(ctx);

  const result = await handlers["tw.agent.manager.list"]({});
  assert.equal(result.totals.agents, 0);
  assert.ok(result.error);
  assert.ok(result.stale);
});

// --- agent.manager.route ---

test("agent.manager.route infers department from description", async () => {
  const ctx = makeCtx({ listAgents: async () => baseAgents });
  const handlers = createHandlers(ctx);

  const result = await handlers["tw.agent.manager.route"]({
    workItem: { description: "fix the forge build pipeline" },
    workspaceId: "ws-1",
  });

  assert.equal(result.department, "forge");
  assert.ok(result.routedTo.includes("a1"));
  assert.equal(result.agents[0].department, "forge");
});

test("agent.manager.route routes to specified department", async () => {
  const ctx = makeCtx({ listAgents: async () => baseAgents });
  const handlers = createHandlers(ctx);

  const result = await handlers["tw.agent.manager.route"]({
    workItem: { description: "design something", targetDepartment: "studio" },
    workspaceId: "ws-1",
  });

  assert.equal(result.department, "studio");
  assert.ok(result.routedTo.includes("a2"));
});

test("agent.manager.route returns empty when no agents in department", async () => {
  const ctx = makeCtx({ listAgents: async () => baseAgents });
  const handlers = createHandlers(ctx);

  const result = await handlers["tw.agent.manager.route"]({
    workItem: {
      description: "atelier work",
      targetDepartment: "atelier",
    },
    workspaceId: "ws-1",
  });

  assert.equal(result.department, "atelier");
  assert.deepEqual(result.routedTo, []);
  assert.deepEqual(result.agents, []);
});

// --- agent.loop.start ---

test("agent.loop.start creates a running loop", async () => {
  const ctx = makeCtx();
  const handlers = createHandlers(ctx);

  const result = await handlers["tw.agent.loop.start"]({
    objective: "implement feature",
    maxIterations: 5,
    departmentRouting: true,
    workspaceId: "ws-1",
  });

  assert.equal(result.status, "running");
  assert.ok(result.loopId.startsWith("loop-"));
  assert.ok(result.startedAt);
});

// --- agent.loop.stop ---

test("agent.loop.stop stops a running loop", async () => {
  const ctx = makeCtx({
    listAgents: async () => [
      { id: "a1", title: "Agent", department: "forge" },
    ],
    delegateToAgent: async () => "done",
    evaluateExitCondition: async () => false,
  });
  const handlers = createHandlers(ctx);

  const start = await handlers["tw.agent.loop.start"]({
    objective: "work",
    maxIterations: 10,
    departmentRouting: false,
    workspaceId: "ws-1",
  });

  // Wait for loop to start and run at least one iteration
  await new Promise((r) => setTimeout(r, 500));

  const stopped = await handlers["tw.agent.loop.stop"]({ loopId: start.loopId });
  assert.equal(stopped.status, "stopped");
  assert.ok(stopped.stoppedAt);
});

test("agent.loop.stop returns not_found for unknown loop", async () => {
  const ctx = makeCtx();
  const handlers = createHandlers(ctx);

  const result = await handlers["tw.agent.loop.stop"]({ loopId: "nonexistent" });
  assert.equal(result.status, "not_found");
});

// --- agent.loop.status ---

test("agent.loop.status returns loop state", async () => {
  const ctx = makeCtx({
    listAgents: async () => [
      { id: "a1", title: "Agent", department: "forge" },
    ],
    delegateToAgent: async () => "working",
    evaluateExitCondition: async () => true,
  });
  const handlers = createHandlers(ctx);

  const start = await handlers["tw.agent.loop.start"]({
    objective: "work with exit",
    exitCondition: "done",
    maxIterations: 5,
    departmentRouting: false,
    workspaceId: "ws-1",
  });

  await new Promise((r) => setTimeout(r, 1000));

  const status = await handlers["tw.agent.loop.status"]({ loopId: start.loopId });
  assert.equal(status.loopId, start.loopId);
  assert.ok(["running", "completed", "stopped"].includes(status.status));
  assert.ok(status.currentIteration >= 0);
});

test("agent.loop.status returns not found for unknown loop", async () => {
  const ctx = makeCtx();
  const handlers = createHandlers(ctx);

  const result = await handlers["tw.agent.loop.status"]({ loopId: "unknown" });
  assert.equal(result.status, "stopped");
  assert.ok(result.error);
});
