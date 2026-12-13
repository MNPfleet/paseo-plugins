import type { AgentLive, AgentState } from "../inbox-contracts.ts";

export type AgentStatusTone = "warning" | "danger" | "success" | "accent" | "muted";

export interface AgentStatusDisplay {
  label: string;
  tone: AgentStatusTone;
}

/** Bot icon highlight, as in Activity's Explorer rows: error > permission > finished. */
export type AgentAttention = "error" | "permission" | "finished" | null;

export function agentAttention(live: AgentLive | undefined): AgentAttention {
  if (!live) return null;
  if (live.status === "error") return "error";
  return live.attention;
}

export function isAgentRunning(live: AgentLive | undefined): boolean {
  return live?.status === "running" || live?.status === "initializing";
}

/**
 * Why one agent's host lookup failed, straight from `agents.states.errors`.
 *
 * A host that cannot answer for one agent says nothing about the others, so the
 * reason is looked up by agent id and never merged across the row. The failure is
 * transient by nature: the server already marks these agents `unknown`, and this
 * leads with the same "Retrying" word the pill and the fact row use, so the same
 * agent never reads as two different states. `muted`, never danger -- a daemon
 * blip must not be rendered as the agent's fault. Returns null whenever the server
 * sent no reason for this agent, so the row shows nothing at all in the normal case.
 */
export function describeAgentLookupError(
  errors: Record<string, string> | undefined,
  // Accepts null as well as undefined: `item.agentId` is `string | null` on the
  // row, and a helper that rejects null is a trap for the caller holding it.
  agentId: string | null | undefined,
): AgentStatusDisplay | null {
  const reason = agentId ? errors?.[agentId]?.trim() : undefined;
  if (!reason) return null;
  return { label: `Retrying — ${reason}`, tone: "muted" };
}

/** Same precedence as Activity's Explorer rows: error > permission > running > finished. */
export function describeAgentStatus(
  state: AgentState | undefined,
  // Accepts null as well as undefined: our own agentState() hands back
  // `live: AgentLive | null`, and a helper that rejects null is a trap for the
  // caller holding that result.
  live: AgentLive | null | undefined,
): AgentStatusDisplay | null {
  if (state === "archived") return { label: "Archived", tone: "warning" };
  if (state === "missing") return { label: "Unavailable", tone: "danger" };
  // Checked BEFORE the `!live` bail-out: an unknown agent has no live data by
  // definition, so falling through would render a host outage as a blank cell —
  // and `missing` above would render it as a deleted agent, which is a lie.
  if (state === "unknown") return { label: "Host unreachable", tone: "muted" };
  if (!live) return null;
  if (live.status === "error" || live.attention === "error") return { label: "Error", tone: "danger" };
  if (live.attention === "permission") return { label: "Needs permission", tone: "warning" };
  if (live.status === "running" || live.status === "initializing") {
    return { label: "Running", tone: "accent" };
  }
  if (live.attention === "finished") return { label: "Finished", tone: "success" };
  if (live.status === "closed") return { label: "Closed", tone: "muted" };
  return { label: "Idle", tone: "muted" };
}
