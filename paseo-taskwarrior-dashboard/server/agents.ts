import os from "node:os";
import { protocolGroupForName, protocolGroupForTitle, PROTOCOL_OTHER } from "../shared/agent-protocol.ts";
import type { AgentSnapshotStore } from "./agents-store.ts";

type DaemonLike = { get(): Promise<any> };

export interface AgentTelemetry {
  id: string;
  title: string;
  provider: string;
  model: string;
  status: string;
  attention: string | null;
  workspaceId: string | null;
  workspaceName: string;
  cwd: string;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalCostUsd: number;
  contextUsed: number;
  contextMax: number;
  contextPercent: number | null;
  department: string;
  hasUsage: boolean;
}

export interface RawAgent {
  id?: string | null;
  title?: string | null;
  provider?: string | null;
  model?: string | null;
  status?: string | null;
  workspaceId?: string | null;
  cwd?: string | null;
  requiresAttention?: boolean;
  attentionReason?: string | null;
  pendingPermissions?: ReadonlyArray<unknown>;
  lastUsage?: Record<string, number> | null;
}

/** Provider family only — the first path segment. Never the full model id. */
export function maskProvider(provider: string | null | undefined): string {
  const p = (provider ?? "").trim();
  if (!p) return "";
  return p.split("/")[0] ?? p;
}

/**
 * Model ids are identifying, so a model never survives as itself.
 *
 * A slash-less id (gpt-5.4, space-bunny-free) has no provider prefix to keep, so
 * returning its first path segment would return the whole id and ship it. Only the
 * provider family is returned.
 */
export function maskModel(model: string | null | undefined, provider: string): string {
  const m = (model ?? "").trim();
  if (!m) return "";
  const family = maskProvider(m);
  // "opencode/opencode/mimo-v2.6" -> "opencode" is the provider. A bare "gpt-5.4"
  // has no such prefix, so fall back to the provider we already masked.
  return m.includes("/") ? family : provider;
}

/** Home-shaped prefixes across users and platforms, not just this process's HOME. */
const HOME_PREFIX = /\/(?:home|Users)\/[^\s/]+|\/root(?=\/|\b)/;

/** Collapses any home-shaped prefix to ~. A path already starting ~ is left alone. */
export function maskPath(cwd: string | null | undefined): string {
  const p = (cwd ?? "").trim();
  if (!p) return "";
  if (p.startsWith("~")) return p;
  const masked = p.replace(HOME_PREFIX, "~");
  if (masked !== p) return masked;
  const home = os.homedir();
  if (home && p.startsWith(`${home}/`)) return `~${p.slice(home.length)}`;
  return p;
}

/** Model ids that look like a dotted versioned name, e.g. gpt-5.4 or claude-sonnet-4.5. */
const MODEL_LIKE = /\b[a-z][\w-]*(?:[-.]\d[\w.-]*)+\b/gi;

/**
 * Titles are free-form daemon text and can embed a cwd or a model id
 * ("failed on /home/secret/path with gpt-5.4"). Scrub both before display.
 */
export function sanitizeTitle(title: string | null | undefined): string {
  const t = (title ?? "").trim();
  if (!t) return "untitled";
  return t
    .replace(/\/(?:home|Users)\/[^\s/]+|\/root(?=\/|\b)/g, "~")
    .replace(/\b[\w.-]*\/[\w./-]*\b/g, (m) => maskProvider(m))
    .replace(MODEL_LIKE, "model")
    .slice(0, 120);
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * Attention derivation, duplicated from `liveAttention` in server/inbox/agents.ts
 * because that function is not exported.
 */
function attentionOf(agent: RawAgent): string | null {
  if ((agent.pendingPermissions?.length ?? 0) > 0) return "permission";
  if (!agent.requiresAttention) return null;
  return agent.attentionReason || "unknown";
}

function usagePresent(usage: Record<string, number> | null | undefined): boolean {
  if (!usage) return false;
  const keys = ["inputTokens", "cachedInputTokens", "outputTokens", "contextWindowUsedTokens", "contextWindowMaxTokens"];
  return keys.some((k) => typeof usage[k] === "number" && Number.isFinite(usage[k]));
}

export function mapAgent(raw: RawAgent): AgentTelemetry {
  const usage = raw.lastUsage ?? {};
  const hasUsage = usagePresent(raw.lastUsage);

  const contextUsed = num(usage.contextWindowUsedTokens);
  const contextMax = num(usage.contextWindowMaxTokens);
  const contextPercent =
    contextMax > 0 ? Math.max(0, Math.min(100, Math.round((contextUsed / contextMax) * 100))) : null;

  const cwd = maskPath(raw.cwd);
  const title = sanitizeTitle(raw.title);
  const provider = maskProvider(raw.provider);

  return {
    id: raw.id ?? "",
    title,
    provider,
    model: maskModel(raw.model, provider),
    status: (raw.status ?? "unknown").trim() || "unknown",
    attention: attentionOf(raw),
    workspaceId: raw.workspaceId ?? null,
    workspaceName: cwd ? (cwd === "~" ? "workspace" : (cwd.split("/").pop() || "workspace")) : "",
    cwd,
    inputTokens: num(usage.inputTokens),
    cachedInputTokens: num(usage.cachedInputTokens),
    outputTokens: num(usage.outputTokens),
    totalCostUsd: num(usage.totalCostUsd),
    contextUsed,
    contextMax,
    contextPercent,
    department: protocolGroupForName(title) !== PROTOCOL_OTHER
      ? protocolGroupForName(title)
      : protocolGroupForTitle(title),
    hasUsage,
  };
}

const PAGE_LIMIT = 50;
const MAX_PAGES = 10;

/**
 * `view` is accepted for the RPC contract but not consulted here: grouping is a
 * client concern and `department` already ships on every row, so both views read
 * the same payload.
 */
interface AgentsInput {
  view?: "all" | "protocol";
  workspaceId?: string | null;
}

function totalsOf(agents: AgentTelemetry[]) {
  const inputTokens = agents.reduce((n, a) => n + a.inputTokens, 0);
  const outputTokens = agents.reduce((n, a) => n + a.outputTokens, 0);
  const percents = agents
    .map((a) => a.contextPercent)
    .filter((p): p is number => p !== null);
  return {
    agents: agents.length,
    inputTokens,
    outputTokens,
    contextPercent: percents.length
      ? Math.round(percents.reduce((n, p) => n + p, 0) / percents.length)
      : null,
  };
}

function byWorkspace(agents: AgentTelemetry[], workspaceId: string | null | undefined): AgentTelemetry[] {
  return workspaceId == null ? agents : agents.filter((a) => a.workspaceId === workspaceId);
}

function respond(
  rows: AgentTelemetry[],
  snapshotAt: string,
  stale: boolean,
  error: string | null,
) {
  return { agents: rows, totals: totalsOf(rows), snapshotAt, stale, error };
}

/** Collects every agent from the daemon, tolerating malformed entries and stuck cursors. */
async function fetchAllAgents(client: any): Promise<AgentTelemetry[]> {
  const entries: RawAgent[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;

  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await client.fetchAgents({
      page: { limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) },
    });
    for (const entry of res.entries ?? []) {
      // One malformed entry must not cost us the whole fleet. typeof null is
      // "object", so the null check has to be explicit.
      const agent = entry?.agent;
      if (agent && typeof agent === "object") entries.push(agent as RawAgent);
    }
    const info = res.pageInfo ?? {};
    if (!info.hasMore || !info.nextCursor) break;
    if (seenCursors.has(info.nextCursor)) break; // daemon repeated a cursor
    seenCursors.add(info.nextCursor);
    cursor = info.nextCursor;
  }

  // A repeated cursor can re-deliver an agent; dedupe by id so totals stay honest.
  const byId = new Map<string, AgentTelemetry>();
  for (const a of entries) {
    const mapped = mapAgent(a);
    // The dedupe key must also become the row's real id. Using the index alone
    // left every id-less agent shipping as id:"" — duplicate React keys, and
    // tapping one expanded all of them. The prefix cannot collide with a real
    // daemon id, so a genuine agent is never overwritten by an anonymous one.
    const key = mapped.id || `__anon_${byId.size}`;
    byId.set(key, mapped.id ? mapped : { ...mapped, id: key });
  }
  return [...byId.values()];
}

/**
 * Reads every agent's cumulative usage from the daemon and records a snapshot.
 *
 * On a daemon failure this serves the last snapshot with `stale: true`. An empty
 * list on error would read as "every agent vanished", which is alarming and wrong.
 */
export async function handleGetAgents(
  input: AgentsInput,
  store: AgentSnapshotStore,
  daemon: DaemonLike,
): Promise<unknown> {
  const requestedAt = new Date().toISOString();

  try {
    const client = await daemon.get();
    const all = await fetchAllAgents(client);
    // Snapshot every agent, not just the requested workspace: recording only the
    // filtered set would let other workspaces' rows age out of the ghost window.
    store.record(all, requestedAt);
    return respond(byWorkspace(all, input.workspaceId), requestedAt, false, null);
  } catch (e: any) {
    const message = e?.message ?? String(e);
    try {
      const { rows: cached, snapshotAt: capturedAt } = store.latestRows();
      return respond(byWorkspace(cached, input.workspaceId), capturedAt, true, message);
    } catch {
      // No snapshot exists at all: reporting requestedAt would render as "0s ago"
      // and "Showing last good snapshot" while there is nothing to show.
      return respond([], "", true, message);
    }
  }
}
