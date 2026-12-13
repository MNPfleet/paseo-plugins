// Pure formatting helpers, kept free of React Native imports so they can be
// unit-tested in Node. react-native/index.js cannot be transformed outside a
// bundler, so anything the tests import must not reach it.

export function formatTokens(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n < 0) return "0"; // a negative counter is meaningless, never render "-5"
  // Round before choosing the unit: 999_999 rounds to 1.00M at 1dp in k, so it
  // must display as "1.00M" rather than "1000.0k", which reads as a full million.
  if (n >= 999_950) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

/** Cost is 0 for every free model on this host, so a zero reads as a dash. */
export function formatCost(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  return `$${n.toFixed(2)}`;
}

export function contextLabel(pct: number | null): string {
  return pct === null ? "no data" : `${pct}%`;
}

/**
 * The only thing stopping a closed agent rendering a bare "0", which reads as
 * "spent nothing" when in fact no usage was ever recorded.
 */
export function tokenLabel(tokens: number, hasUsage: boolean): string {
  return hasUsage ? formatTokens(tokens) : "no data";
}

/** Thresholds match the CPU/RAM/DISK indicators so the two read alike. */
export function pctColor(pct: number | null): "green" | "amber" | "red" | "muted" {
  if (pct === null) return "muted";
  if (pct > 80) return "red";
  if (pct > 50) return "amber";
  return "green";
}

/**
 * Sums tokens across agents, skipping any that never reported usage, so a total
 * is never presented as zero when the truth is "nothing measured".
 */
export function sumTokens(rows: Array<{ tokens: number; hasUsage: boolean }>): string {
  const contributing = rows.filter((r) => r.hasUsage);
  if (contributing.length === 0) return "no data";
  return formatTokens(contributing.reduce((n, r) => n + r.tokens, 0));
}

/** Bar width as a percentage, clamped so it can never overflow its track. */
export function clampWidth(pct: number | null): number {
  if (pct === null || !Number.isFinite(pct)) return 0;
  return Math.max(0, Math.min(100, pct));
}
export interface UsageRow {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  hasUsage: boolean;
}

/** Only agents that actually reported usage contribute to fleet totals. */
export function measured(rows: UsageRow[]): UsageRow[] {
  return rows.filter((r) => r.hasUsage);
}

/**
 * Cached-to-uncached ratio across the fleet. This is the headline insight: the
 * daemon reports cachedInputTokens as a sibling of inputTokens, so `inputTokens`
 * is only the UNCACHED portion. Reading it as total input understates real
 * prompt traffic by the ratio this returns.
 */
export function cacheRatio(rows: UsageRow[]): number | null {
  const m = measured(rows);
  const input = m.reduce((n, r) => n + (r.inputTokens || 0), 0);
  const cached = m.reduce((n, r) => n + (r.cachedInputTokens || 0), 0);
  if (input <= 0) return cached > 0 ? null : null;
  return cached / input;
}

/** Cache hit rate as a percentage of all prompt tokens. */
export function cacheHitRate(rows: UsageRow[]): number | null {
  const m = measured(rows);
  const input = m.reduce((n, r) => n + (r.inputTokens || 0), 0);
  const cached = m.reduce((n, r) => n + (r.cachedInputTokens || 0), 0);
  const total = input + cached;
  if (total <= 0) return null;
  return Math.round((cached / total) * 1000) / 10;
}

/** in + cached + out: the honest total, which is ~16x `inputTokens` alone. */
export function totalTokens(rows: UsageRow[]): number {
  return measured(rows).reduce(
    (n, r) => n + (r.inputTokens || 0) + (r.cachedInputTokens || 0) + (r.outputTokens || 0),
    0,
  );
}

export function sumField(rows: UsageRow[], pick: (r: UsageRow) => number): number {
  return measured(rows).reduce((n, r) => n + (pick(r) || 0), 0);
}

/** Peak context percentage — the server's `totals.contextPercent` is a mean, which
 *  hides the one agent that is actually under pressure. */
export function peakContext(percents: Array<number | null>): number | null {
  const vals = percents.filter((p): p is number => p !== null);
  return vals.length ? Math.max(...vals) : null;
}

/** Relative age of the snapshot, for "how stale is what I'm reading". */
export function snapshotAge(iso: string | null | undefined, now = Date.now()): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const secs = Math.max(0, Math.round((now - t) / 1000));
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/** Share of a total as a 0..100 number, null-safe. */
export function share(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return 0;
  return Math.max(0, Math.min(100, (part / whole) * 100));
}

/**
 * Per-agent total: in + cached + out.
 *
 * Anything comparing agents must use this. `inputTokens` alone is only the
 * uncached slice, so ranking or dividing by it understates every agent by
 * roughly the cache ratio.
 */
export function agentTotal(r: { inputTokens: number; cachedInputTokens: number; outputTokens: number }): number {
  return (r.inputTokens || 0) + (r.cachedInputTokens || 0) + (r.outputTokens || 0);
}
