import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { PaseoApi } from "@getpaseo/client";
import type { AgentCandidate, AgentLive, AgentSnapshot, AgentState } from "../../shared/inbox-contracts.ts";

const PAGE_LIMIT = 200;
const MAX_PAGES = 100;

export interface AgentLookup {
  snapshot: AgentSnapshot;
  archived: boolean;
  live: AgentLive;
}

function liveAttention(agent: {
  pendingPermissions?: ReadonlyArray<unknown>;
  requiresAttention?: boolean;
  attentionReason?: string | null;
}): AgentLive["attention"] {
  if ((agent.pendingPermissions?.length ?? 0) > 0) return "permission";
  if (!agent.requiresAttention) return null;
  const reason = agent.attentionReason;
  return reason === "finished" || reason === "error" || reason === "permission" ? reason : null;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Why an agent id could not be turned into a state.
 *
 * The SDK draws a real line here: `refresh()` resolves to `null` for an agent
 * the daemon does not know, and THROWS when the request itself failed
 * (`fetchAgent`: `if (payload.error) throw`, `if (!payload.agent) return null`).
 * Collapsing both into "missing" is what made one transient blip render a live
 * agent as deleted — and a deleted agent is not something the user can fix.
 */
export type AgentResolution =
  | { kind: "found"; lookup: AgentLookup }
  | { kind: "missing" }
  | { kind: "unavailable"; reason: string };

/** Reads an agent through the public SDK, keeping "unknown" apart from "unreachable". */
export async function resolveAgent(paseo: PaseoApi, agentId: string): Promise<AgentResolution> {
  let result;
  try {
    result = await paseo.agents.ref(agentId).refresh();
  } catch (error) {
    return { kind: "unavailable", reason: message(error) };
  }
  if (!result) return { kind: "missing" };
  const { agent } = result;
  return {
    kind: "found",
    lookup: {
      snapshot: {
        title: agent.title,
        provider: agent.provider,
        model: agent.model,
        workspaceId: agent.workspaceId ?? null,
        cwd: agent.cwd,
        createdAt: agent.createdAt,
      },
      archived: Boolean(agent.archivedAt),
      live: {
        status: agent.status,
        attention: liveAttention(agent),
        permissions: agent.pendingPermissions?.length ?? 0,
      },
    },
  };
}

export interface AgentStateResult {
  state: AgentState;
  live: AgentLive | null;
  title: string | null;
  /** Why the host could not be read. Absent when the answer can be trusted. */
  error?: string;
}

export async function agentState(paseo: PaseoApi, agentId: string): Promise<AgentStateResult> {
  const resolved = await resolveAgent(paseo, agentId);
  if (resolved.kind === "unavailable") {
    // NOT "missing": we never heard back, so we know nothing about the agent.
    return { state: "unknown", live: null, title: null, error: resolved.reason };
  }
  if (resolved.kind === "missing") return { state: "missing", live: null, title: null };
  const { lookup } = resolved;
  return {
    state: lookup.archived ? "archived" : "active",
    live: lookup.live,
    title: lookup.snapshot.title,
  };
}

/** Unarchived agents of one workspace. */
export async function workspaceAgents(paseo: PaseoApi, workspaceId: string): Promise<AgentCandidate[]> {
  const agents: AgentCandidate[] = [];
  let cursor: string | undefined;
  for (let pages = 0; pages < MAX_PAGES; pages++) {
    const page = await paseo.agents.list({
      page: { limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) },
    });
    for (const { agent } of page.entries) {
      if (agent.workspaceId !== workspaceId || agent.archivedAt) continue;
      agents.push({ id: agent.id, title: agent.title, provider: agent.provider });
    }
    if (!page.pageInfo.hasMore || !page.pageInfo.nextCursor) break;
    cursor = page.pageInfo.nextCursor;
  }
  return agents;
}

/**
 * Unarchives an agent the way the app does, restoring its archived workspace first.
 * The public SDK has no unarchive, so this uses the internal daemon client.
 */
export async function unarchiveAgent(
  client: DaemonClient,
  agentId: string,
): Promise<{ restoredWorkspace: boolean }> {
  const fetched = await client.fetchAgent(agentId);
  if (!fetched) throw new Error("This agent no longer exists on the host");

  let restoredWorkspace = false;
  const workspaceId = fetched.agent.workspaceId;
  const supportsRecovery = client.getLastServerInfoMessage()?.features?.workspaceRecovery === true;
  if (workspaceId && supportsRecovery) {
    const recovery = await client.inspectWorkspaceRecovery(workspaceId);
    if (recovery.kind === "recoverable") {
      await client.restoreWorkspace(workspaceId);
      restoredWorkspace = true;
    } else if (recovery.reason !== "workspace_not_archived") {
      throw new Error(recovery.message);
    }
  }

  await client.refreshAgent(agentId);
  return { restoredWorkspace };
}
