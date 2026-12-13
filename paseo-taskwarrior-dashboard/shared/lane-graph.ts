import { z } from "zod";
import protocol from "./lane-graph-protocol.json" with { type: "json" };

/**
 * Lane graph protocol v1 - structure only.
 *
 * The JSON is the hierarchy (who seats where, which edge means what). It is
 * bundled, never fetched: a dashboard that cannot render because a file moved
 * is worse than one that renders a slightly old roster. Occupancy and status
 * are NEVER taken from here - they come from live `paseo ls`, so a stale
 * snapshot cannot make a card claim an agent is running when it is not.
 */

/**
 * `to` is optional on purpose: the contract ships one template edge with no
 * destination. escalate/retire target pseudo-nodes (`user`, `archived`), which
 * are deliberately not seats.
 */
export const LaneEdgeSchema = z.object({
  from: z.string(),
  to: z.string().optional(),
  type: z.enum(["dispatch", "guard", "proposed", "escalate", "retire"]),
  label: z.string().optional(),
});
export type LaneEdge = z.infer<typeof LaneEdgeSchema>;

/** Who was here before, and why the seat went quiet. Vacant cards must say this. */
export const LastOccupantSchema = z.object({
  id: z.string(),
  closedAt: z.string().nullish(),
  reason: z.string().nullish(),
});
export type LastOccupant = z.infer<typeof LastOccupantSchema>;

export const LaneNodeSchema = z.object({
  id: z.string(),
  seat: z.string(),
  role: z.string(),
  dept: z.string(),
  icon: z.string(),
  /** Roster snapshot of who was here. Null means the seat never stood. */
  occupant: z.string().nullish(),
  status: z.enum(["running", "idle", "vacant", "proposed"]),
  /** Roster-supplied detail. Null is unknown, never a value to invent. */
  model: z.string().nullish(),
  cwd: z.string().nullish(),
  thinking: z.string().nullish(),
  lastActivity: z.string().nullish(),
  lastOccupant: LastOccupantSchema.nullish(),
});
export type LaneNode = z.infer<typeof LaneNodeSchema>;

export const LaneGraphSchema = z.object({
  description: z.string(),
  nodes: z.array(LaneNodeSchema).min(1),
  edges: z.array(LaneEdgeSchema),
  views: z.object({
    full: z.array(z.string()).optional(),
    tree: z.unknown().optional(),
    swimlanes: z.unknown().optional(),
    compressed: z.unknown().optional(),
  }),
  /** Provenance for the edges - a real dispatch UUID from lane.log. */
  edgeEvidence: z.record(z.string(), z.string()).optional(),
  rules: z
    .object({
      oneOccupantPerSeat: z.boolean().optional(),
      spawnRequiresVacantOrOverride: z.boolean().optional(),
      floatersTray: z.string().optional(),
      unpairedJuniorIsViolation: z.boolean().optional(),
      vacantShows: z.array(z.string()).optional(),
    })
    .optional(),
});
export type LaneGraph = z.infer<typeof LaneGraphSchema>;

/** One live agent, as `paseo ls --format json` reports it. */
export const LiveAgentSchema = z.object({
  id: z.string(),
  shortId: z.string(),
  name: z.string(),
  status: z.string(),
  provider: z.string().optional(),
  model: z.string().optional(),
  cwd: z.string().optional(),
  thinking: z.string().optional(),
  /** Relative age from `paseo ls`, e.g. "3 hours ago". Absent on old payloads. */
  created: z.string().optional(),
});
export type LiveAgent = z.infer<typeof LiveAgentSchema>;

/** A seat as rendered: roster structure, truth from live. */
export interface SeatCard {
  id: string;
  seat: string;
  role: string;
  dept: string;
  icon: string;
  occupied: boolean;
  /** Live status, or the structural "proposed"/"vacant" when nothing is live. */
  status: "running" | "idle" | "vacant" | "proposed";
  occupantId: string | null;
  occupantTitle: string | null;
  model: string | null;
  cwd: string | null;
  thinking: string | null;
  /** ISO timestamp when this seat last did something, or null when unknown. */
  lastActivity: string | null;
  /** Roster's record of the previous occupant: id, when it closed, why. */
  lastOccupant: { id: string; closedAt: string | null; reason: string | null } | null;
}

export interface Swimlane {
  kind: LaneEdge["type"];
  edges: LaneEdge[];
}

export interface UnpairedJunior {
  juniorId: string;
  seniorId: string;
  dept: string;
}

export function parseProtocol(raw: unknown): LaneGraph {
  const parsed = LaneGraphSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`lane-graph-protocol.json is not usable: ${parsed.error.message}`);
  }
  return parsed.data;
}

/**
 * Index live agents by id, short id, and BOTH the 7- and 8-character prefixes.
 *
 * The protocol records occupants as 8-char ids (`893a290b`) while `paseo ls`
 * reports 7-char short ids (`893a290`). Matching on the exact string left every
 * seat reading VACANT - a silent, total loss of occupancy.
 */
function liveIndex(agents: readonly LiveAgent[]): Map<string, LiveAgent> {
  const byId = new Map<string, LiveAgent>();
  for (const agent of agents) {
    byId.set(agent.id, agent);
    byId.set(agent.shortId, agent);
    byId.set(agent.id.slice(0, 7), agent);
    byId.set(agent.id.slice(0, 8), agent);
  }
  return byId;
}

/**
 * Does this agent actually hold the seat?
 *
 * `paseo ls` keeps CLOSED agents in its listing, so an id match alone is not
 * occupancy: a finished agent from days ago would otherwise render as
 * occupied:true next to status "vacant". Only a live status holds a seat —
 * and an idle match loses to a roster close record, while running always
 * holds.
 */
/**
 * "N minutes/hours/days/weeks/months ago" (and "just now") → hours. Anything
 * else → null, meaning unknown. `paseo ls` only speaks in these shapes.
 */
export function createdAgeHours(created: string | null | undefined): number | null {
  if (!created) return null;
  const s = created.trim().toLowerCase();
  if (s === "just now") return 0;
  const m = s.match(/^(\d+)\s+(second|minute|hour|day|week|month)s?\s+ago$/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  const unit = m[2];
  if (unit === "second" || unit === "minute") return n / 60;
  if (unit === "hour") return n;
  if (unit === "day") return n * 24;
  if (unit === "week") return n * 168;
  return n * 730;
}

function holdsSeat(agent: LiveAgent, closedAt: string | null, nowMs: number): boolean {
  if (agent.status === "running") return true;
  if (agent.status !== "idle" && agent.status !== "initializing") return false;
  if (closedAt === null) return true;
  // A close record exists: only an agent created AFTER the close holds the
  // seat (refilled since). Same-generation zombies and unknown ages defer
  // to the curated close fact.
  const closeMs = Date.parse(closedAt);
  const ageH = createdAgeHours(agent.created);
  if (!Number.isFinite(closeMs) || ageH === null) return false;
  return nowMs - ageH * 3600000 > closeMs;
}

/**
 * Lane seats refill under new ids constantly, so a roster id only names the
 * last KNOWN holder. The live holder is the newest agent whose title names
 * the lane (dept + senior/junior, e.g. "Forge Senior [lane]"). Only -sr/-jr
 * seats match by title; global seats have no naming convention and stay on
 * roster ids. Unknown ages sort last (a match we cannot date cannot win).
 */
export function matchSeatTitle(
  node: { id: string; dept: string },
  agents: readonly LiveAgent[],
): LiveAgent | undefined {
  const seniority = node.id.endsWith("-sr") ? "senior" : node.id.endsWith("-jr") ? "junior" : null;
  if (!seniority) return undefined;
  const dept = node.dept.toLowerCase();
  const scored: Array<{ agent: LiveAgent; age: number }> = [];
  for (const agent of agents) {
    const title = (agent.name ?? "").toLowerCase();
    if (!title.includes(dept) || !title.includes(seniority)) continue;
    scored.push({ agent, age: createdAgeHours(agent.created) ?? Number.POSITIVE_INFINITY });
  }
  scored.sort((a, b) => a.age - b.age);
  return scored.length > 0 ? scored[0].agent : undefined;
}

function liveStatus(status: string): SeatCard["status"] {
  // Anything the daemon reports that is not plainly "running" is not running.
  if (status === "running") return "running";
  if (status === "idle" || status === "initializing") return "idle";
  return "vacant";
}

export function buildSeats(graph: LaneGraph, agents: readonly LiveAgent[]): SeatCard[] {
  const live = liveIndex(agents);
  const nowMs = Date.now();
  return graph.nodes.map((node) => {
    const roster = node.occupant ?? null;
    const titled = matchSeatTitle(node, agents);
    // Title match wins: lanes refill under new ids, so the newest agent doing
    // the lane's work is the holder, not whatever id the roster recorded.
    // Roster ids only cover seats with no naming convention (global seats).
    const found = titled ?? (roster ? live.get(roster) : undefined);
    const fromTitle = found !== undefined && found === titled;
    // A proposed sub-department is structurally proposed: it has not been
    // approved as a lane, so occupancy must not quietly promote it.
    const base: SeatCard = {
      id: node.id,
      seat: node.seat,
      role: node.role,
      dept: node.dept,
      icon: node.icon,
      occupied: false,
      status: node.status === "proposed" ? "proposed" : "vacant",
      occupantId: null,
      occupantTitle: null,
      // Roster detail is a fallback, never an invention: null stays null.
      model: node.model ?? null,
      cwd: node.cwd ?? null,
      thinking: node.thinking ?? null,
      lastActivity: node.lastActivity ?? null,
      // Normalised to required-nulls so the client never has to branch on
      // `undefined` vs `null` for a field the protocol marks unknown.
      lastOccupant: node.lastOccupant
        ? {
            id: node.lastOccupant.id,
            closedAt: node.lastOccupant.closedAt ?? null,
            reason: node.lastOccupant.reason ?? null,
          }
        : null,
    };
    // A title match carries its own freshness: running holds; idle holds
    // when created within 48h (lane generations turn over in ~10h); older or
    // undatable matches are previous generations, shown as history instead.
    // Roster matches keep the close-record rule.
    if (found) {
      if (fromTitle) {
        const ageH = createdAgeHours(found.created);
        const fresh =
          found.status === "running" ||
          ((found.status === "idle" || found.status === "initializing") && ageH !== null && ageH <= 48);
        if (fresh) {
          return {
            ...base,
            occupied: true,
            status: liveStatus(found.status),
            occupantId: found.shortId,
            occupantTitle: found.name,
            model: found.model ?? modelFromProvider(found.provider) ?? base.model,
            cwd: found.cwd ?? base.cwd,
            thinking: found.thinking ?? base.thinking,
          };
        }
        return {
          ...base,
          lastOccupant: { id: found.id, closedAt: null, reason: found.status },
        };
      }
      if (holdsSeat(found, node.lastOccupant?.closedAt ?? null, nowMs)) {
        return {
          ...base,
          occupied: true,
          status: node.status === "proposed" ? "proposed" : liveStatus(found.status),
          occupantId: found.shortId,
          occupantTitle: found.name,
          model: found.model ?? modelFromProvider(found.provider) ?? base.model,
          cwd: found.cwd ?? base.cwd,
          thinking: found.thinking ?? base.thinking,
        };
      }
      return base;
    }
    return base;
  });
}

function modelFromProvider(provider: string | undefined): string | null {
  // "opencode/opencode/muse-spark-1.3-contributor-free" -> "muse-spark-1.3-contributor-free"
  if (!provider) return null;
  const parts = provider.split("/");
  return parts.length > 1 ? (parts[parts.length - 1] ?? null) : provider;
}

/** Swimlane order follows first appearance in the edge list, so it is stable and protocol-driven. */
export function buildSwimlanes(graph: LaneGraph): Swimlane[] {
  const lanes = new Map<LaneEdge["type"], LaneEdge[]>();
  for (const edge of graph.edges) {
    const bucket = lanes.get(edge.type);
    if (bucket) bucket.push(edge);
    else lanes.set(edge.type, [edge]);
  }
  return [...lanes.entries()].map(([kind, edges]) => ({ kind, edges }));
}

/** Live agents no seat claims - spec 5's "unassigned" tray. */
export function buildFloaters(graph: LaneGraph, agents: readonly LiveAgent[]): LiveAgent[] {
  // Same prefix rule as liveIndex: an occupant may be recorded at either width.
  // Plus every title match: a seated agent must never also float.
  const seated = new Set<string>();
  for (const node of graph.nodes) {
    const occupant = node.occupant;
    if (occupant) {
      seated.add(occupant);
      seated.add(occupant.slice(0, 7));
      seated.add(occupant.slice(0, 8));
    }
    const match = matchSeatTitle(node, agents);
    if (match) {
      seated.add(match.id);
      seated.add(match.shortId);
    }
  }
  return agents.filter((a) => !seated.has(a.shortId) && !seated.has(a.id));
}

/**
 * A Junior may not stand without its Senior (spec 5: verify-before-promote).
 * Only flags a Junior that IS occupied while its Senior is not.
 */
export function unpairedJuniors(seats: readonly SeatCard[]): UnpairedJunior[] {
  const juniors = seats.filter((s) => s.id.endsWith("-jr"));
  const flags: UnpairedJunior[] = [];
  for (const junior of juniors) {
    const seniorId = `${junior.id.slice(0, -3)}-sr`;
    const senior = seats.find((s) => s.id === seniorId);
    if (senior && junior.occupied && !senior.occupied) {
      flags.push({ juniorId: junior.id, seniorId, dept: junior.dept });
    }
  }
  return flags;
}

export const PROTOCOL = protocol;