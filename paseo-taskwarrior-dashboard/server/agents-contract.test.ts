import test from "node:test";
import assert from "node:assert/strict";
import { getAgents } from "../shared/contracts.shared.ts";

const row = {
  id: "a1",
  title: "Forge Senior",
  provider: "opencode",
  model: "opencode",
  status: "running",
  attention: null,
  workspaceId: "w1",
  workspaceName: "2BFD-AF42-engineering",
  cwd: "~/2BFD-AF42-engineering",
  inputTokens: 1,
  cachedInputTokens: 2,
  outputTokens: 3,
  totalCostUsd: 0,
  contextUsed: 4,
  contextMax: 5,
  contextPercent: 80,
  department: "forge",
  hasUsage: true,
};

const envelope = (agents: unknown[]) => ({
  agents,
  totals: { agents: agents.length, inputTokens: 1, outputTokens: 3, contextPercent: 80 },
  snapshotAt: "2026-10-08T10:00:00Z",
  stale: false,
  error: null,
});

test("every declared field survives the output schema", () => {
  // The zod-stripping bug on tw.dashboard.health shipped a plausible-looking empty
  // dashboard instead of an error, so this compares key sets rather than spot fields.
  const parsed: any = (getAgents as any).output.parse(envelope([row]));
  assert.deepEqual(Object.keys(parsed.agents[0]).sort(), Object.keys(row).sort());
  assert.equal(parsed.agents[0].contextPercent, 80);
});

test("top-level envelope fields survive", () => {
  const parsed: any = (getAgents as any).output.parse(envelope([row]));
  for (const k of ["agents", "totals", "snapshotAt", "stale", "error"]) {
    assert.ok(k in parsed, `missing ${k}`);
  }
});

test("null contextPercent passes through", () => {
  const parsed: any = (getAgents as any).output.parse(envelope([{ ...row, contextPercent: null }]));
  assert.equal(parsed.agents[0].contextPercent, null);
});

test("hasUsage false passes through rather than being coerced", () => {
  const parsed: any = (getAgents as any).output.parse(envelope([{ ...row, hasUsage: false }]));
  assert.equal(parsed.agents[0].hasUsage, false);
});

test("nullable attention and workspaceId accept null", () => {
  const parsed: any = (getAgents as any).output.parse(
    envelope([{ ...row, attention: "permission", workspaceId: null }]),
  );
  assert.equal(parsed.agents[0].workspaceId, null);
  assert.equal(parsed.agents[0].attention, "permission");
});

test("a stale response with an error message validates", () => {
  const parsed: any = (getAgents as any).output.parse({
    agents: [],
    totals: { agents: 0, inputTokens: 0, outputTokens: 0, contextPercent: null },
    snapshotAt: "2026-10-08T10:00:00Z",
    stale: true,
    error: "daemon down",
  });
  assert.equal(parsed.stale, true);
  assert.equal(parsed.error, "daemon down");
});

test("view input defaults to all", () => {
  const parsed: any = (getAgents as any).input.parse({});
  assert.equal(parsed.view, "all");
  assert.equal(parsed.workspaceId, null);
});