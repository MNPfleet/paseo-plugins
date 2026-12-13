import test from "node:test";
import assert from "node:assert/strict";
import {
  PROTOCOL_ORDER,
  PROTOCOL_OTHER,
} from "../shared/agent-protocol";
import {
  createInitialLoopState,
  isValidLoopStatus,
} from "./loop-store";

test("createInitialLoopState creates correct initial state", () => {
  const state = createInitialLoopState("loop-123", {
    maxIterations: 10,
    startedAt: "2026-01-01T00:00:00.000Z",
  });
  assert.equal(state.loopId, "loop-123");
  assert.equal(state.status, "running");
  assert.equal(state.currentIteration, 0);
  assert.equal(state.maxIterations, 10);
  assert.equal(state.activeDepartment, null);
  assert.equal(state.lastResult, null);
  assert.deepEqual(state.agentsTouched, []);
  assert.equal(state.startedAt, "2026-01-01T00:00:00.000Z");
  assert.equal(state.updatedAt, "2026-01-01T00:00:00.000Z");
  assert.equal(state.error, null);
});

test("isValidLoopStatus accepts valid status shapes", () => {
  const valid = {
    loopId: "loop-1",
    status: "running",
    currentIteration: 1,
    maxIterations: 10,
    activeDepartment: "forge",
    lastResult: "done",
    agentsTouched: ["agent-1"],
    startedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:01.000Z",
    error: null,
  };
  assert.equal(isValidLoopStatus(valid), true);
});

test("isValidLoopStatus rejects invalid status values", () => {
  const invalid = {
    loopId: "loop-1",
    status: "invalid-status",
    currentIteration: 0,
    maxIterations: 10,
    activeDepartment: null,
    lastResult: null,
    agentsTouched: [],
    startedAt: "",
    updatedAt: "",
    error: null,
  };
  assert.equal(isValidLoopStatus(invalid), false);
});

test("isValidLoopStatus rejects missing required fields", () => {
  const incomplete = {
    loopId: "loop-1",
    status: "running",
    // missing currentIteration, maxIterations, etc.
  };
  assert.equal(isValidLoopStatus(incomplete), false);
});

test("PROTOCOL_ORDER has 15 entries (6 depts + 8 groups + other)", () => {
  assert.equal(PROTOCOL_ORDER.length, 15);
  const departments = PROTOCOL_ORDER.slice(0, 6);
  assert.deepEqual(departments, ["insight", "forge", "studio", "atelier", "growth", "investment"]);
  assert.equal(PROTOCOL_ORDER[14], PROTOCOL_OTHER);
});
