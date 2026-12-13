import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import {
  LaneGraphSchema,
  LiveAgentSchema,
  buildFloaters,
  buildSeats,
  buildSwimlanes,
  parseProtocol,
  unpairedJuniors,
  PROTOCOL,
} from "./lane-graph.ts";

/**
 * Two read RPCs. There is deliberately no write RPC: no send, no dispatch, no
 * approval, no seat change. Spec 4 puts all of that in the Paseo session tab,
 * where the user acts, not on a dashboard they glance at.
 */

const SeatCardSchema = z.object({
  id: z.string(),
  seat: z.string(),
  role: z.string(),
  dept: z.string(),
  icon: z.string(),
  occupied: z.boolean(),
  status: z.enum(["running", "idle", "vacant", "proposed"]),
  occupantId: z.string().nullable(),
  occupantTitle: z.string().nullable(),
  model: z.string().nullable(),
  cwd: z.string().nullable(),
  thinking: z.string().nullable(),
  lastActivity: z.string().nullable(),
  lastOccupant: z.object({ id: z.string(), closedAt: z.string().nullable(), reason: z.string().nullable() }).nullable(),
});

export const laneGraphGet = defineRpc({
  name: "lanes.graph.get",
  input: z.object({}).optional(),
  output: z.object({
    graph: LaneGraphSchema,
    seats: z.array(SeatCardSchema),
    swimlanes: z.array(
      z.object({
        kind: z.enum(["dispatch", "guard", "proposed", "escalate", "retire"]),
        edges: z.array(z.object({ from: z.string(), to: z.string().optional(), label: z.string().optional() })),
      }),
    ),
    /** Provenance from the protocol, including the real dispatch UUID. */
    edgeEvidence: z.record(z.string(), z.string()),
    /** Protocol seating rules, so the client never hardcodes them. */
    rules: z.object({
      oneOccupantPerSeat: z.boolean(),
      spawnRequiresVacantOrOverride: z.boolean(),
      floatersTray: z.string(),
      unpairedJuniorIsViolation: z.boolean(),
      vacantShows: z.array(z.string()),
    }),
    floaters: z.array(LiveAgentSchema),
    /** A Junior standing without its Senior breaks verify-before-promote (spec 5). */
    violations: z.array(z.object({ juniorId: z.string(), seniorId: z.string(), dept: z.string() })),
    /** The daemon could not be read: cards must look stale, not empty. */
    degraded: z.boolean(),
    error: z.string().nullable(),
    /** Per spec 4, staleness must be visible - so the poll time travels with the data. */
    polledAt: z.string(),
  }),
});

export const laneApprovalsGet = defineRpc({
  name: "lanes.approvals.get",
  input: z.object({}).optional(),
  output: z.object({
    approvals: z.array(
      z.object({
        id: z.string(),
        agentId: z.string().optional(),
        toolName: z.string().optional(),
        createdAt: z.string().optional(),
      }),
    ),
    degraded: z.boolean(),
    error: z.string().nullable(),
    polledAt: z.string(),
  }),
});

/** Shared shape the client renders; exported for tests so derivation is testable alone. */
export function buildGraphSnapshot(
  agents: Parameters<typeof buildSeats>[1],
  degraded: boolean,
  error: string | null,
  polledAt: string,
) {
  const graph = parseProtocol(PROTOCOL);
  const seats = buildSeats(graph, agents);
  return {
    graph,
    seats,
    swimlanes: buildSwimlanes(graph),
    edgeEvidence: graph.edgeEvidence ?? {},
    rules: {
      oneOccupantPerSeat: graph.rules?.oneOccupantPerSeat ?? true,
      spawnRequiresVacantOrOverride: graph.rules?.spawnRequiresVacantOrOverride ?? true,
      floatersTray: graph.rules?.floatersTray ?? "agents outside seats render separately",
      unpairedJuniorIsViolation: graph.rules?.unpairedJuniorIsViolation ?? true,
      vacantShows: graph.rules?.vacantShows ?? ["lastOccupant", "closeTime", "reason"],
    },
    floaters: buildFloaters(graph, agents),
    violations: unpairedJuniors(seats),
    degraded,
    error,
    polledAt,
  };
}