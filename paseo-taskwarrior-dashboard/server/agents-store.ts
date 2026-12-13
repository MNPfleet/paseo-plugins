import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import type { AgentTelemetry } from "./agents.ts";

interface SqliteModule {
  DatabaseSync: new (path: string) => any;
}

function loadSqlite(): SqliteModule {
  const module = process.getBuiltinModule("node:sqlite") as unknown as SqliteModule | undefined;
  if (!module || typeof module.DatabaseSync !== "function") {
    throw new Error("node:sqlite is not available in this runtime");
  }
  return module;
}

export function defaultAgentsDataDir(): string {
  return join(homedir(), ".paseo", "plugin-data", "paseo-taskwarrior-dashboard", "agents");
}

/**
 * How recent a cached row must be to be served as current. Beyond this an agent
 * is assumed gone from the host rather than idle.
 */
const GHOST_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface SnapshotRow {
  agent_id: string;
  snapshot_at: string;
  input_tokens: number;
  output_tokens: number;
  context_used: number;
  context_max: number;
}

const SCHEMA = `CREATE TABLE IF NOT EXISTS agent_snapshots (
  agent_id TEXT NOT NULL,
  snapshot_at TEXT NOT NULL,
  title TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL,
  attention TEXT,
  workspace_id TEXT,
  workspace_name TEXT NOT NULL,
  cwd TEXT NOT NULL,
  input_tokens INTEGER NOT NULL,
  cached_input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  total_cost_usd REAL NOT NULL,
  context_used INTEGER NOT NULL,
  context_max INTEGER NOT NULL,
  department TEXT NOT NULL,
  has_usage INTEGER NOT NULL,
  PRIMARY KEY (agent_id, snapshot_at)
);
CREATE INDEX IF NOT EXISTS idx_agent_snapshots_agent ON agent_snapshots(agent_id, snapshot_at DESC);
`;

/**
 * Per-agent usage history. The daemon exposes only the current cumulative
 * figure, so this table is the only source of spend-over-time.
 *
 * Every scalar field is stored, not just the token counts: the stale-response
 * path must return rows that satisfy the full RPC schema, and `department` is
 * required by the protocol view. Storing only aggregates would make that view
 * break specifically when serving cached data.
 */
export class AgentSnapshotStore {
  private readonly db: any;
  private readonly retentionDays: number;

  constructor(options: { dir?: string; retentionDays?: number } = {}) {
    const dir = options.dir ?? defaultAgentsDataDir();
    mkdirSync(dir, { recursive: true });
    const sqlite = loadSqlite();
    this.db = new sqlite.DatabaseSync(join(dir, "agents.db"));
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec(SCHEMA);
    this.retentionDays = options.retentionDays ?? 30;
  }

  record(rows: AgentTelemetry[], at?: string): void {
    const snapshotAt = at ?? new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO agent_snapshots (
        agent_id, snapshot_at, title, provider, model, status, attention,
        workspace_id, workspace_name, cwd, input_tokens, cached_input_tokens,
        output_tokens, total_cost_usd, context_used, context_max, department, has_usage
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(agent_id, snapshot_at) DO UPDATE SET
        title = excluded.title,
        provider = excluded.provider,
        model = excluded.model,
        status = excluded.status,
        attention = excluded.attention,
        workspace_id = excluded.workspace_id,
        workspace_name = excluded.workspace_name,
        cwd = excluded.cwd,
        department = excluded.department,
        input_tokens = excluded.input_tokens,
        cached_input_tokens = excluded.cached_input_tokens,
        output_tokens = excluded.output_tokens,
        total_cost_usd = excluded.total_cost_usd,
        context_used = excluded.context_used,
        context_max = excluded.context_max,
        has_usage = excluded.has_usage
    `);
    for (const r of rows) {
      stmt.run(
        r.id, snapshotAt, r.title, r.provider, r.model, r.status, r.attention,
        r.workspaceId, r.workspaceName, r.cwd, r.inputTokens, r.cachedInputTokens,
        r.outputTokens, r.totalCostUsd, r.contextUsed, r.contextMax, r.department,
        r.hasUsage ? 1 : 0,
      );
    }
    this.pruneOnWrite(snapshotAt);
  }

  /** Prunes on every write so the table cannot grow unbounded. */
  private pruneOnWrite(nowIso: string): void {
    const cutoff = new Date(Date.parse(nowIso) - this.retentionDays * 86_400_000).toISOString();
    this.prune(cutoff);
  }

  recent(agentId: string, limit = 50): SnapshotRow[] {
    return this.db
      .prepare(
        `SELECT agent_id, snapshot_at, input_tokens, output_tokens, context_used, context_max
         FROM agent_snapshots WHERE agent_id = ? ORDER BY snapshot_at DESC LIMIT ?`,
      )
      .all(agentId, limit);
  }

  /** Newest row per agent, rebuilt into the full telemetry shape. */
  latest(): AgentTelemetry[] {
    return this.latestRows().rows;
  }

  /** Newest row per agent, plus the timestamp those rows were captured. */
  latestRows(sinceIso?: string): { rows: AgentTelemetry[]; snapshotAt: string } {
    // Without a recency bound, an agent deleted from the host up to
    // retentionDays ago resurfaces as a ghost on a stale response.
    const since = sinceIso ?? new Date(Date.now() - GHOST_WINDOW_MS).toISOString();
    const raw = this.db
      .prepare(
        `SELECT s.* FROM agent_snapshots s
         JOIN (SELECT agent_id, MAX(snapshot_at) AS m FROM agent_snapshots GROUP BY agent_id) t
           ON s.agent_id = t.agent_id AND s.snapshot_at = t.m
         WHERE s.snapshot_at >= ?`,
      )
      .all(since) as any[];

    const rows = raw.map((r) => {
      const contextUsed = Number(r.context_used) || 0;
      const contextMax = Number(r.context_max) || 0;
      return {
        id: r.agent_id,
        title: r.title,
        provider: r.provider,
        model: r.model,
        status: r.status,
        attention: r.attention ?? null,
        workspaceId: r.workspace_id ?? null,
        workspaceName: r.workspace_name,
        cwd: r.cwd,
        inputTokens: Number(r.input_tokens) || 0,
        cachedInputTokens: Number(r.cached_input_tokens) || 0,
        outputTokens: Number(r.output_tokens) || 0,
        totalCostUsd: Number(r.total_cost_usd) || 0,
        contextUsed,
        contextMax,
        contextPercent: contextMax > 0 ? Math.round((contextUsed / contextMax) * 100) : null,
        department: r.department,
        hasUsage: Number(r.has_usage) === 1,
      };
    });

    const snapshotAt = (raw as any[])
      .map((r) => r.snapshot_at as string)
      .filter(Boolean)
      .sort()
      // Empty, not epoch: an empty store has no capture time, and "1970-01-01"
      // would render as a real, absurdly old age.
      .pop() ?? "";

    return { rows, snapshotAt };
  }

  prune(cutoffIso: string): void {
    this.db.prepare("DELETE FROM agent_snapshots WHERE snapshot_at < ?").run(cutoffIso);
  }

  close(): void {
    this.db.close();
  }
}