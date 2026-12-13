import { z } from "zod";
import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { LeaderRecordSchema, MailEnvelopeSchema, MetricsSchema, ProposalSchema, SeatRecordSchema, SwarmIdSchema, TaskRecordSchema } from "./protocol";

// ---------------------------------------------------------------------------
// RPCs served by the plugin and consumed by the client dashboard.
// ---------------------------------------------------------------------------

export const swarmListRpc = defineRpc({
  name: "swarm.list",
  input: z.object({}),
  output: z.object({
    swarms: z.array(
      z.object({
        id: SwarmIdSchema,
        name: z.string(),
        createdAt: z.string(),
        seats: z.number().int().nonnegative(),
        backlog: z.number().int().nonnegative(),
      }),
    ),
  }),
});

export const swarmCreateRpc = defineRpc({
  name: "swarm.create",
  input: z.object({ name: z.string().min(1).max(120) }),
  output: z.object({ id: SwarmIdSchema, name: z.string(), createdAt: z.string() }),
});

export const swarmStatusRpc = defineRpc({
  name: "swarm.status",
  input: z.object({ swarmId: SwarmIdSchema }),
  output: z.object({
    swarmId: SwarmIdSchema,
    leader: LeaderRecordSchema.nullable(),
    seats: z.array(SeatRecordSchema),
    backlog: z.number().int().nonnegative(),
    tasks: z.array(TaskRecordSchema),
    proposals: z.array(ProposalSchema),
    metrics: MetricsSchema,
    recoveredAt: z.string().nullable(),
  }),
});

export const swarmMailListRpc = defineRpc({
  name: "swarm.mail.list",
  input: z.object({ swarmId: SwarmIdSchema, limit: z.number().int().min(1).max(500).default(100) }),
  output: z.object({ mails: z.array(MailEnvelopeSchema) }),
});

export const swarmMetricsRpc = defineRpc({
  name: "swarm.metrics",
  input: z.object({}),
  output: z.object({ metrics: MetricsSchema }),
});

export const swarmStopRpc = defineRpc({
  name: "swarm.stop",
  input: z.object({ swarmId: SwarmIdSchema, reason: z.string().max(500).default("dashboard stop") }),
  output: z.object({ stopped: z.number().int().nonnegative(), seatsReleased: z.number().int().nonnegative() }),
});

// ---------------------------------------------------------------------------
// Subscription: live dashboard updates. Events are aggregate-only snapshots.
// ---------------------------------------------------------------------------

export const SwarmEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("seat"), swarmId: SwarmIdSchema, seat: SeatRecordSchema }),
  z.object({ type: z.literal("leader"), swarmId: SwarmIdSchema, leader: LeaderRecordSchema.nullable() }),
  z.object({ type: z.literal("mail"), swarmId: SwarmIdSchema, mail: MailEnvelopeSchema }),
  z.object({ type: z.literal("metrics"), metrics: MetricsSchema }),
]);

export const swarmEventsSubscription = defineSubscription({
  name: "swarm.events",
  input: z.object({ swarmId: SwarmIdSchema.optional() }),
  event: SwarmEventSchema,
});

export type SwarmEvent = z.infer<typeof SwarmEventSchema>;
