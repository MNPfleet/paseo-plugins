import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createLoopEngine,
  type LoopEngineDeps,
} from "./loop-engine";

// --- Helpers ---

function makeTempDir(): string {
  const dir = path.join(os.tmpdir(), `paseo-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function makeDeps(overrides: Partial<LoopEngineDeps> = {}): LoopEngineDeps & { dir: string } {
  const dir = makeTempDir();
  return {
    dataDir: dir,
    now: () => new Date().toISOString(),
    listAgents: overrides.listAgents ?? (async () => []),
    delegateToAgent: overrides.delegateToAgent ?? (async () => "done"),
    evaluateExitCondition: overrides.evaluateExitCondition ?? (async () => false),
    iterationTimeoutMs: 5000,
    ...overrides,
    dir,
  };
}

async function waitFor(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// --- Loop engine: basic lifecycle ---

test("startLoop returns running status and getLoopStatus reflects it", async () => {
  const deps = makeDeps();
  const engine = createLoopEngine(deps);

  const result = await engine.startLoop("loop-1", {
    objective: "fix login bug",
    maxIterations: 3,
    departmentRouting: false,
    workspaceId: "ws-1",
  });

  assert.equal(result.status, "running");
  assert.ok(result.startedAt);

  const status = await engine.getLoopStatus("loop-1");
  assert.ok(status);
  assert.equal(status.loopId, "loop-1");
  assert.equal(status.status, "running");
  await engine.stopLoop("loop-1");
});

test("startLoop enforces max concurrency per workspace", async () => {
  const deps = makeDeps();
  const engine = createLoopEngine(deps);

  // Start 5 loops in same workspace (at the limit)
  for (let i = 1; i <= 5; i++) {
    const r = await engine.startLoop(`loop-${i}`, {
      objective: `work ${i}`,
      maxIterations: 1,
      departmentRouting: false,
      workspaceId: "ws-full",
    });
    assert.equal(r.status, "running");
  }

  // 6th should be rejected
  const rejected = await engine.startLoop("loop-6", {
    objective: "overflow",
    maxIterations: 1,
    departmentRouting: false,
    workspaceId: "ws-full",
  });
  assert.equal(rejected.status, "failed");
  await Promise.all([1, 2, 3, 4, 5].map((i) => engine.stopLoop(`loop-${i}`)));
});

test("startLoop allows concurrency in different workspaces", async () => {
  const deps = makeDeps();
  const engine = createLoopEngine(deps);

  const r1 = await engine.startLoop("loop-a", {
    objective: "work a",
    maxIterations: 1,
    departmentRouting: false,
    workspaceId: "ws-a",
  });
  const r2 = await engine.startLoop("loop-b", {
    objective: "work b",
    maxIterations: 1,
    departmentRouting: false,
    workspaceId: "ws-b",
  });
  assert.equal(r1.status, "running");
  assert.equal(r2.status, "running");
  await engine.stopLoop("loop-a");
  await engine.stopLoop("loop-b");
});

// --- Loop engine: iteration completes and stops ---

test("loop completes when maxIterations reached", async () => {
  const deps = makeDeps({
    listAgents: async () => [
      { id: "agent-1", title: "Forge Agent", department: "forge" },
    ],
    delegateToAgent: async () => "iteration result",
    evaluateExitCondition: async () => false,
  });
  const engine = createLoopEngine(deps);

  await engine.startLoop("loop-complete", {
    objective: "do work",
    maxIterations: 2,
    departmentRouting: false,
    workspaceId: "ws-1",
  });

  // Wait for background loop to finish (2 iterations at ~1s each)
  await waitFor(4000);

  const status = await engine.getLoopStatus("loop-complete");
  assert.ok(status);
  assert.equal(status.status, "completed");
  assert.ok(status.currentIteration >= 2);
});

test("loop stops on stopLoop call", async () => {
  const deps = makeDeps({
    listAgents: async () => [
      { id: "agent-1", title: "Forge Agent", department: "forge" },
    ],
    delegateToAgent: async () => "working",
    evaluateExitCondition: async () => false,
  });
  const engine = createLoopEngine(deps);

  await engine.startLoop("loop-stop", {
    objective: "do work",
    maxIterations: 100,
    departmentRouting: false,
    workspaceId: "ws-1",
  });

  // Wait a moment for loop to start
  await waitFor(500);

  const stopped = await engine.stopLoop("loop-stop");
  assert.equal(stopped.status, "stopped");

  const status = await engine.getLoopStatus("loop-stop");
  assert.equal(status.status, "stopped");
});

test("stopLoop returns not_found for unknown loop", async () => {
  const deps = makeDeps();
  const engine = createLoopEngine(deps);

  const result = await engine.stopLoop("nonexistent-loop");
  assert.equal(result.status, "not_found");
});

test("getLoopStatus returns null for unknown loop", async () => {
  const deps = makeDeps();
  const engine = createLoopEngine(deps);

  const result = await engine.getLoopStatus("nonexistent-loop");
  assert.equal(result, null);
});

// --- Loop engine: delegation and exit condition ---

test("loop delegates to agent and records result", async () => {
  const deps = makeDeps({
    listAgents: async () => [
      { id: "agent-1", title: "Studio Agent", department: "studio" },
    ],
    delegateToAgent: async (_agentId, workItem) => {
      return `delegation complete: ${workItem.description}`;
    },
    evaluateExitCondition: async () => true, // exit after first iteration
  });
  const engine = createLoopEngine(deps);

  await engine.startLoop("loop-delegate", {
    objective: "build UI",
    maxIterations: 10,
    departmentRouting: true,
    workspaceId: "ws-1",
  });

  await waitFor(2000);

  const status = await engine.getLoopStatus("loop-delegate");
  assert.ok(status);
  assert.equal(status.status, "completed");
  assert.ok(status.lastResult?.includes("delegation complete"));
});

test("loop exits early when exit condition is met", async () => {
  const deps = makeDeps({
    listAgents: async () => [
      { id: "agent-1", title: "Insight Agent", department: "insight" },
    ],
    delegateToAgent: async () => "goal achieved",
    evaluateExitCondition: async (_cond, result) => result === "goal achieved",
  });
  const engine = createLoopEngine(deps);

  await engine.startLoop("loop-exit", {
    objective: "analyze data",
    exitCondition: "goal achieved",
    maxIterations: 50,
    departmentRouting: true,
    workspaceId: "ws-1",
  });

  await waitFor(2000);

  const status = await engine.getLoopStatus("loop-exit");
  assert.ok(status);
  assert.equal(status.status, "completed");
  assert.ok(status.currentIteration < 50);
});

// --- Loop engine: timeout ---

test("loop iteration times out when agent hangs", async () => {
  const deps = makeDeps({
    listAgents: async () => [
      { id: "agent-slow", title: "Slow Agent", department: "forge" },
    ],
    delegateToAgent: async () => {
      // Never resolves — simulates a hung agent
      return new Promise(() => {});
    },
    evaluateExitCondition: async () => false,
    iterationTimeoutMs: 1500,
  });
  const engine = createLoopEngine(deps);

  await engine.startLoop("loop-timeout", {
    objective: "slow work",
    maxIterations: 2,
    departmentRouting: false,
    workspaceId: "ws-1",
  });

  await waitFor(3000);

  const status = await engine.getLoopStatus("loop-timeout");
  assert.ok(status);
  // Should still be running (timed out iteration, continues to next)
  // or completed after maxIterations
  assert.ok(["running", "completed", "failed"].includes(status.status));
  assert.ok(status.lastResult?.includes("timeout"));
});

// --- Loop engine: no agents in department ---

test("loop records 'no agents' when department is empty", async () => {
  const deps = makeDeps({
    listAgents: async () => [
      { id: "agent-1", title: "Forge Agent", department: "forge" },
    ],
    delegateToAgent: async () => "done",
    evaluateExitCondition: async () => false,
  });
  const engine = createLoopEngine(deps);

  await engine.startLoop("loop-empty", {
    objective: "studio work",
    maxIterations: 1,
    departmentRouting: true,
    workspaceId: "ws-1",
  });

  await waitFor(2000);

  const status = await engine.getLoopStatus("loop-empty");
  assert.ok(status);
  assert.ok(status.lastResult?.includes("no agents in department studio"));
});

// --- Loop engine: listLoopIds ---

test("listLoopIds returns all loop IDs", async () => {
  const deps = makeDeps();
  const engine = createLoopEngine(deps);

  assert.deepEqual(engine.listLoopIds(), []);

  await engine.startLoop("loop-alpha", {
    objective: "a",
    maxIterations: 1,
    departmentRouting: false,
    workspaceId: "ws-1",
  });
  await engine.startLoop("loop-beta", {
    objective: "b",
    maxIterations: 1,
    departmentRouting: false,
    workspaceId: "ws-1",
  });

  const ids = engine.listLoopIds();
  assert.ok(ids.includes("loop-alpha"));
  assert.ok(ids.includes("loop-beta"));
  assert.equal(ids.length, 2);
});

// --- Loop engine: department routing by objective ---

test("department routing matches objective keywords", async () => {
  const deps = makeDeps({
    listAgents: async () => [
      { id: "a1", title: "Growth Agent", department: "growth" },
      { id: "a2", title: "Forge Agent", department: "forge" },
    ],
    delegateToAgent: async () => "done",
    evaluateExitCondition: async () => true,
  });
  const engine = createLoopEngine(deps);

  await engine.startLoop("loop-route", {
    objective: "increase user growth metrics",
    maxIterations: 1,
    departmentRouting: true,
    workspaceId: "ws-1",
  });

  await waitFor(2000);

  const status = await engine.getLoopStatus("loop-route");
  assert.ok(status);
  assert.equal(status.activeDepartment, "growth");
});
