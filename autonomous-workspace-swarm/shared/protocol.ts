import { z } from "zod";

// ---------------------------------------------------------------------------
// Wire protocol for the Autonomous Workspace Swarm.
//
// Everything that crosses a process boundary (agent tool -> plugin, client ->
// plugin, plugin -> disk journal) is validated by one of these schemas. The
// protocol is deliberately small and total-orderable: every mail envelope
// carries a Lamport clock, a per-sender sequence number and a nonce so two
// concurrent rotations can never both win.
// ---------------------------------------------------------------------------

export const PROTOCOL_VERSION = 1;

export const SeatNameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9._-]*$/, "seat names are lowercase alphanumeric with . _ -");

export const SwarmIdSchema = z.string().uuid();

export const AgentIdSchema = z.string().min(1).max(128);

/** Address of a mail recipient: a seat, a role, or a raw agent id. */
export const MailAddressSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("seat"), seat: SeatNameSchema }),
  z.object({ kind: z.literal("role"), role: z.string().min(1).max(64) }),
  z.object({ kind: z.literal("agent"), agentId: AgentIdSchema }),
]);

export const MailKindSchema = z.enum([
  "report",
  "request",
  "reply",
  "task",
  "result",
  "heartbeat",
  "rotation.proposal",
  "rotation.vote",
  "rotation.decision",
  "seat.claim",
  "seat.release",
  "stop",
  "paseo-mail",
]);

export const MailEnvelopeSchema = z.object({
  v: z.literal(PROTOCOL_VERSION),
  /** Globally unique id: `m_<lamport>_<senderSeq>_<nonce>`. */
  id: z.string().min(8).max(160),
  swarmId: SwarmIdSchema,
  from: z.object({ seat: SeatNameSchema, agentId: AgentIdSchema }),
  to: MailAddressSchema,
  kind: MailKindSchema,
  subject: z.string().max(200).default(""),
  body: z.string().max(65536),
  /** Wall clock at send time (informational only; never used alone for ordering). */
  sentAt: z.string().datetime(),
  /** Lamport clock; the primary ordering key. */
  lamport: z.number().int().nonnegative(),
  /** Strictly increasing per sender, persisted before send. */
  senderSeq: z.number().int().positive(),
  /** Random nonce, breaks ties between equal (lamport, senderSeq). */
  nonce: z.string().min(8).max(64),
  /** Leader term this message was produced under, for rotation messages. */
  term: z.number().int().nonnegative().optional(),
  /** Fencing token of the leader that produced it, for rotation messages. */
  fencingToken: z.number().int().nonnegative().optional(),
  /** Mail id this replies to. */
  inReplyTo: z.string().max(160).nullable().default(null),
  /** External id (e.g. Paseo Mail id) for idempotent bridge ingest. */
  externalId: z.string().max(160).nullable().default(null),
});
export type MailEnvelope = z.infer<typeof MailEnvelopeSchema>;

export const SeatStatusSchema = z.enum(["active", "vacant", "stopping", "stopped", "failed", "quarantined"]);

export const SeatRecordSchema = z.object({
  swarmId: SwarmIdSchema,
  seat: SeatNameSchema,
  generation: z.number().int().positive(),
  agentId: AgentIdSchema.nullable(),
  agentTitle: z.string().nullable().default(null),
  workspaceId: z.string().nullable().default(null),
  status: SeatStatusSchema,
  /** Installation that created this seat; only it may ever archive the agent. */
  ownerInstallation: z.string().min(1).max(64),
  managed: z.boolean(),
  leaseHolder: z.string().max(64).nullable(),
  leaseExpiresAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  labels: z.record(z.string(), z.string()).default({}),
});
export type SeatRecord = z.infer<typeof SeatRecordSchema>;

export const LeaderRecordSchema = z.object({
  swarmId: SwarmIdSchema,
  seat: SeatNameSchema,
  agentId: AgentIdSchema.nullable(),
  /** Monotonic election term. */
  term: z.number().int().positive(),
  /** Monotonic fencing token; every state write must carry it. */
  fencingToken: z.number().int().positive(),
  holderNonce: z.string().min(8).max(64),
  acquiredAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  heartbeatAt: z.string().datetime(),
});
export type LeaderRecord = z.infer<typeof LeaderRecordSchema>;

export const TaskStatusSchema = z.enum(["queued", "claimed", "running", "done", "failed", "cancelled", "expired"]);

export const TaskRecordSchema = z.object({
  id: z.string().min(8).max(160),
  swarmId: SwarmIdSchema,
  title: z.string().min(1).max(200),
  description: z.string().max(65536).default(""),
  status: TaskStatusSchema,
  createdBy: z.string().min(1).max(64),
  claimedBySeat: SeatNameSchema.nullable(),
  claimedByAgent: AgentIdSchema.nullable(),
  claimNonce: z.string().max(64).nullable(),
  leaseExpiresAt: z.string().datetime().nullable(),
  attempts: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive(),
  result: z.string().max(65536).nullable(),
  error: z.string().max(4096).nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type TaskRecord = z.infer<typeof TaskRecordSchema>;

export const ProposalKindSchema = z.enum(["rotate", "assign", "spawn", "archive", "policy"]);

export const ProposalSchema = z.object({
  id: z.string().min(8).max(160),
  swarmId: SwarmIdSchema,
  kind: ProposalKindSchema,
  proposerSeat: SeatNameSchema,
  /** Term in which the proposal was made; a decision in a later term supersedes it. */
  term: z.number().int().nonnegative(),
  nonce: z.string().min(8).max(64),
  payload: z.record(z.string(), z.unknown()),
  votes: z.record(z.string(), z.enum(["approve", "reject"])).default({}),
  status: z.enum(["open", "accepted", "rejected", "superseded", "expired"]),
  createdAt: z.string().datetime(),
  decidedAt: z.string().datetime().nullable(),
  decisionFencing: z.number().int().nonnegative().nullable(),
});
export type Proposal = z.infer<typeof ProposalSchema>;

export const SettingsSchema = z.object({
  enabled: z.boolean().default(true),
  maxSeatsPerSwarm: z.number().int().min(1).max(64).default(12),
  maxMailBacklog: z.number().int().min(10).max(100000).default(2000),
  maxMessageBytes: z.number().int().min(1024).max(1_048_576).default(65536),
  leaseTtlMs: z.number().int().min(5000).max(600000).default(30000),
  heartbeatMs: z.number().int().min(1000).max(300000).default(10000),
  rotationIntervalMs: z.number().int().min(10000).max(86_400_000).default(60000),
  stopGraceMs: z.number().int().min(1000).max(600000).default(30000),
  rateLimitPerMinute: z.number().int().min(1).max(10000).default(120),
  maxInflightTasksPerSeat: z.number().int().min(1).max(32).default(2),
  /** Optional read-only bridge to the Paseo Mail plugin data directory. Path only. */
  paseoMailDataDir: z.string().max(4096).nullable().default(null),
  /** Roots the swarm may create workspaces/agents under. Paths only. */
  allowedWorkspaceRoots: z.array(z.string().max(4096)).max(64).default([]),
  /** provider/model used when a seat is spawned; empty means spawning is disabled. */
  defaultProvider: z.string().max(200).default(""),
  /** Spawned workers are background agents by default. */
  spawnBackground: z.boolean().default(false),
  /** Cap on agents this installation may spawn per swarm. */
  maxSpawnedAgentsPerSwarm: z.number().int().min(0).max(64).default(8),
  /** Seats that are never archived automatically, only interrupted. */
  protectedSeats: z.array(z.string().max(64)).max(32).default(["ellis"]),
  /** Allow creating daemon schedules through the `paseo schedule` CLI. */
  schedulerEnabled: z.boolean().default(false),
  /** Executable used for daemon CLI calls. */
  paseoBin: z.string().max(1024).default("paseo"),
  /** Emit aggregate counters only; never titles, bodies or agent ids. */
  telemetryEnabled: z.boolean().default(true),
  logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),
});
export type SwarmSettings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: SwarmSettings = SettingsSchema.parse({});

export const MetricsSchema = z.object({
  mailSent: z.number().int().nonnegative(),
  mailDelivered: z.number().int().nonnegative(),
  mailRejected: z.number().int().nonnegative(),
  tasksClaimed: z.number().int().nonnegative(),
  tasksCompleted: z.number().int().nonnegative(),
  tasksFailed: z.number().int().nonnegative(),
  leaseAcquisitions: z.number().int().nonnegative(),
  leaseLost: z.number().int().nonnegative(),
  rotationRacesLost: z.number().int().nonnegative(),
  stopRequests: z.number().int().nonnegative(),
  stopFallbacks: z.number().int().nonnegative(),
  rateLimited: z.number().int().nonnegative(),
  errors: z.record(z.string(), z.number().int().nonnegative()).default({}),
});
export type Metrics = z.infer<typeof MetricsSchema>;

export function emptyMetrics(): Metrics {
  return {
    mailSent: 0,
    mailDelivered: 0,
    mailRejected: 0,
    tasksClaimed: 0,
    tasksCompleted: 0,
    tasksFailed: 0,
    leaseAcquisitions: 0,
    leaseLost: 0,
    rotationRacesLost: 0,
    stopRequests: 0,
    stopFallbacks: 0,
    rateLimited: 0,
    errors: {},
  };
}

/** Total order over mail envelopes. Wall clock is only a tie-breaker. */
export function compareMail(a: MailEnvelope, b: MailEnvelope): number {
  if (a.lamport !== b.lamport) return a.lamport - b.lamport;
  if (a.senderSeq !== b.senderSeq) return a.senderSeq - b.senderSeq;
  const t = a.sentAt.localeCompare(b.sentAt);
  if (t !== 0) return t;
  if (a.from.seat !== b.from.seat) return a.from.seat.localeCompare(b.from.seat);
  return a.nonce.localeCompare(b.nonce);
}

export type MailAddress = z.infer<typeof MailAddressSchema>;
export type MailKind = z.infer<typeof MailKindSchema>;
export type SeatStatus = z.infer<typeof SeatStatusSchema>;
export type ProposalKind = z.infer<typeof ProposalKindSchema>;
