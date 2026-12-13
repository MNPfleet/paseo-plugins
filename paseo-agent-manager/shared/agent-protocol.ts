// Agent manager protocol — adapted from paseo-taskwarrior-dashboard/shared/agent-protocol.ts
// (version 3.2, derived from /home/x/agents/hierarchy.yaml)
// Pure functions, zero side effects, fully unit-testable.

/** The six departments, in SSOT order. */
export const PROTOCOL_DEPARTMENTS = [
  "insight",
  "forge",
  "studio",
  "atelier",
  "growth",
  "investment",
] as const;

export type ProtocolDepartment = (typeof PROTOCOL_DEPARTMENTS)[number];

/**
 * Non-department groups. These hold real agents (Global Main, CEO, CTO, Security,
 * Librarian, Project Coordinator, Quality Project, Quality Global) and "other" is
 * expected to stay populated — ephemeral lanes such as successors and dashboard
 * agents live outside the six departments by design.
 */
export const PROTOCOL_GROUPS = [
  "Global Main",
  "CEO",
  "CTO",
  "Security",
  "Librarian",
  "Project Coordinator",
  "Quality Project",
  "Quality Global",
] as const;

export const PROTOCOL_OTHER = "other";

/**
 * Ordered list rendered by the protocol view: departments first, then the
 * non-department groups, then the catch-all.
 */
export const PROTOCOL_ORDER: readonly string[] = [
  ...PROTOCOL_DEPARTMENTS,
  ...PROTOCOL_GROUPS,
  PROTOCOL_OTHER,
] as const;

const DEPT_SET = new Set<string>(PROTOCOL_DEPARTMENTS);

/** Strips a trailing lane tag such as "(command)". The SSOT stores "CEO"; live titles are "CEO (command)". */
export function stripLaneTag(title: string): string {
  const trimmed = title.trim();
  const match = /^(.*?)\s*\([^()]*\)\s*$/.exec(trimmed);
  return (match?.[1] ?? trimmed).trim();
}

/** Case-insensitive exact-name join against the SSOT, lane tag removed first. */
export function protocolGroupForName(name: string | null | undefined): string {
  const n = stripLaneTag(name ?? "");
  if (!n) return PROTOCOL_OTHER;
  const lower = n.toLowerCase();
  if (DEPT_SET.has(lower)) return lower;
  for (const g of PROTOCOL_GROUPS) {
    if (g.toLowerCase() === lower) return g;
  }
  return PROTOCOL_OTHER;
}

/**
 * Best-effort fallback when an agent name is not in the SSOT. Titles are free-form
 * and the SSOT states no authoritative title rule, so this matches only on a
 * department word appearing as a whole token — never on a level word like
 * Senior/Junior, which are grades rather than departments.
 */
export function protocolGroupForTitle(title: string | null | undefined): string {
  const t = (title ?? "").toLowerCase();
  if (!t) return PROTOCOL_OTHER;
  for (const d of PROTOCOL_DEPARTMENTS) {
    if (new RegExp(`\\b${d}\\b`).test(t)) return d;
  }
  return PROTOCOL_OTHER;
}

/** Group order for rendering; unknown buckets sort last. */
export function protocolSortKey(group: string): number {
  const i = PROTOCOL_ORDER.indexOf(group);
  return i === -1 ? PROTOCOL_ORDER.length : i;
}

/** Resolve an agent's protocol group from name, falling back to title, then "other". */
export function resolveProtocolGroup(name: string | null | undefined, title: string | null | undefined): string {
  const byName = protocolGroupForName(name);
  if (byName !== PROTOCOL_OTHER) return byName;
  return protocolGroupForTitle(title);
}

/** Check whether a group string is one of the six departments. */
export function isDepartment(group: string): boolean {
  return DEPT_SET.has(group);
}
