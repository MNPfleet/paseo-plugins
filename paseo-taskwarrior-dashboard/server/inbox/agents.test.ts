import test from "node:test";
import assert from "node:assert/strict";
import { agentState, resolveAgent } from "./agents.ts";

/**
 * The SDK draws a hard line the old code erased: `refresh()` resolves to null
 * for an agent the daemon does not know, and THROWS when the request itself
 * failed. Collapsing both into "missing" is what made one dropped connection
 * render a live agent as deleted.
 */

type AgentPayload = {
  title: string | null;
  provider: string;
  model: string | null;
  workspaceId?: string | null;
  cwd: string;
  createdAt?: string;
  archivedAt?: string | null;
  status?: string;
  pendingPermissions?: unknown[];
  requiresAttention?: boolean;
  attentionReason?: string | null;
};

const AGENT_DEFAULTS: AgentPayload = {
  title: "Live agent",
  provider: "codex",
  model: null,
  cwd: "/tmp/work",
  status: "running",
};

/** Defaults live in a named constant: a spread after a literal trips TS2783. */
function agent(overrides: Partial<AgentPayload> = {}): AgentPayload {
  return { ...AGENT_DEFAULTS, ...overrides };
}

/** Fake `paseo.agents.ref(id).refresh()` with one scripted outcome. */
function paseoWith(outcome: "found" | "missing" | "error", payload: AgentPayload = agent()) {
  return {
    agents: {
      ref: () => ({
        refresh: async () => {
          if (outcome === "error") throw new Error("daemon socket closed");
          if (outcome === "missing") return null;
          return { agent: payload, project: null };
        },
      }),
    },
  } as never;
}

test("a null refresh means the agent is genuinely missing", async () => {
  const resolved = await resolveAgent(paseoWith("missing"), "a1");
  assert.equal(resolved.kind, "missing");
});

test("a thrown refresh means unavailable, NOT missing", async () => {
  const resolved = await resolveAgent(paseoWith("error"), "a1");
  assert.equal(resolved.kind, "unavailable");
  if (resolved.kind !== "unavailable") return;
  assert.match(resolved.reason, /daemon socket closed/);
});

test("agentState reports active for a live agent", async () => {
  const result = await agentState(paseoWith("found"), "a1");
  assert.equal(result.state, "active");
  assert.equal(result.title, "Live agent");
  assert.equal(result.error, undefined);
});

test("agentState reports archived for an archived agent", async () => {
  const result = await agentState(paseoWith("found", agent({ archivedAt: "2026-01-01" })), "a1");
  assert.equal(result.state, "archived");
});

test("agentState says unknown on a transport error, never missing", async () => {
  const result = await agentState(paseoWith("error"), "a1");
  assert.equal(result.state, "unknown");
  assert.notEqual(result.state, "missing");
  assert.match(result.error ?? "", /daemon socket closed/);
  assert.equal(result.live, null);
});

test("agentState says missing only when the daemon answers with nothing", async () => {
  const result = await agentState(paseoWith("missing"), "a1");
  assert.equal(result.state, "missing");
  assert.equal(result.error, undefined);
});

test("a non-Error throw still yields a usable reason", async () => {
  const paseo = {
    agents: {
      ref: () => ({
        refresh: async () => {
          throw "plain string failure";
        },
      }),
    },
  } as never;
  const result = await agentState(paseo, "a1");
  assert.equal(result.state, "unknown");
  assert.equal(result.error, "plain string failure");
});

test("live attention prefers a pending permission over the finish flag", async () => {
  const resolved = await resolveAgent(
    paseoWith(
      "found",
      agent({ requiresAttention: true, attentionReason: "finished", pendingPermissions: [{}] }),
    ),
    "a1",
  );
  assert.equal(resolved.kind, "found");
  if (resolved.kind !== "found") return;
  assert.equal(resolved.lookup.live.attention, "permission");
  assert.equal(resolved.lookup.live.permissions, 1);
});