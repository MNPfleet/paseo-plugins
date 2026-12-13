const records = new Map();
export function recordTurn(agent, outcome) {
    if (agent.provider !== "model-gate")
        return;
    records.set(agent.id, {
        agentId: agent.id,
        lastTurnAt: new Date().toISOString(),
        outcome: outcome.kind,
    });
}
export function latestHeartbeat() {
    if (records.size === 0)
        return null;
    let latest = null;
    for (const r of records.values()) {
        if (!latest || r.lastTurnAt > latest.lastTurnAt)
            latest = r;
    }
    return latest ? latest.lastTurnAt : null;
}
export function isStale(scanIntervalMinutes) {
    const hb = latestHeartbeat();
    if (!hb)
        return records.size === 0 ? false : true; // no heartbeat ever -> not stale advisory? treat as not stale if none
    const ageMs = Date.now() - new Date(hb).getTime();
    const thresholdMs = 2 * scanIntervalMinutes * 60 * 1000;
    return ageMs > thresholdMs;
}
export function allRecords() {
    return [...records.values()];
}
