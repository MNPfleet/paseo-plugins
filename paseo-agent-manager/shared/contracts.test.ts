import test from "node:test";
import assert from "node:assert/strict";
import {
  agentManagerList,
  agentManagerRoute,
  agentLoopStart,
  agentLoopStop,
  agentLoopStatus,
  AgentTelemetry,
} from "../shared/contracts";

// Verify all RPC contracts are defined with correct names
test("agentManagerList RPC has correct name", () => {
  assert.equal(agentManagerList.name, "tw.agent.manager.list");
});

test("agentManagerRoute RPC has correct name", () => {
  assert.equal(agentManagerRoute.name, "tw.agent.manager.route");
});

test("agentLoopStart RPC has correct name", () => {
  assert.equal(agentLoopStart.name, "tw.agent.loop.start");
});

test("agentLoopStop RPC has correct name", () => {
  assert.equal(agentLoopStop.name, "tw.agent.loop.stop");
});

test("agentLoopStatus RPC has correct name", () => {
  assert.equal(agentLoopStatus.name, "tw.agent.loop.status");
});

// Verify AgentTelemetry schema validation
test("AgentTelemetry validates correct telemetry data", () => {
  const valid = {
    id: "agent-1",
    title: "Forge Lead",
    provider: "claude",
    model: "claude-opus-5-5",
    status: "running",
    attention: null,
    workspaceId: "ws-1",
    workspaceName: "My Workspace",
    cwd: "/home/x/project",
    inputTokens: 1000,
    cachedInputTokens: 500,
    outputTokens: 200,
    totalCostUsd: 0.05,
    contextUsed: 50000,
    contextMax: 200000,
    contextPercent: 25,
    department: "forge",
    hasUsage: true,
  };
  const result = AgentTelemetry.safeParse(valid);
  assert.equal(result.success, true);
});

test("AgentTelemetry rejects invalid status", () => {
  const invalid = {
    id: "agent-1",
    title: "Test",
    provider: "claude",
    model: "claude",
    status: 123, // should be string
    attention: null,
    workspaceId: null,
    workspaceName: "",
    cwd: "/tmp",
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    totalCostUsd: 0,
    contextUsed: 0,
    contextMax: 0,
    contextPercent: null,
    department: "forge",
    hasUsage: false,
  };
  const result = AgentTelemetry.safeParse(invalid);
  assert.equal(result.success, false);
});

test("AgentTelemetry rejects missing required fields", () => {
  const incomplete = {
    id: "agent-1",
    // missing title, provider, model, status, etc.
  };
  const result = AgentTelemetry.safeParse(incomplete);
  assert.equal(result.success, false);
});
