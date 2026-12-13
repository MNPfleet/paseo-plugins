import type { PluginHookAgent, PluginTurnOutcome } from "@getpaseo/plugin/server";

interface HeartbeatRecord {
  agentId: string;
  lastTurnAt: string;
  outcome: string;
}

const records = new Map<string, HeartbeatRecord>();

export function recordTurn(agent: PluginHookAgent, outcome: PluginTurnOutcome): void {
  if (agent.provider !== "model-gate") return;
  records.set(agent.id, {
    agentId: agent.id,
    lastTurnAt: new Date().toISOString(),
    outcome: outcome.kind,
  });
}

export function latestHeartbeat(): string | null {
  if (records.size === 0) return null;
  let latest: HeartbeatRecord | null = null;
  for (const r of records.values()) {
    if (!latest || r.lastTurnAt > latest.lastTurnAt) latest = r;
  }
  return latest ? latest.lastTurnAt : null;
}

export function isStale(scanIntervalMinutes: number): boolean {
  const hb = latestHeartbeat();
  if (!hb) return records.size === 0 ? false : true; // no heartbeat ever -> not stale advisory? treat as not stale if none
  const ageMs = Date.now() - new Date(hb).getTime();
  const thresholdMs = 2 * scanIntervalMinutes * 60 * 1000;
  return ageMs > thresholdMs;
}

export function allRecords(): HeartbeatRecord[] {
  return [...records.values()];
}