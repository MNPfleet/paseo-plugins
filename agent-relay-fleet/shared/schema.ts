import { z } from "zod";

export const SEAT_ROLES = ["ceo", "relay"] as const;
export const SEAT_PROTOCOLS = ["ceo", "relay-only"] as const;
export const SEAT_LIFECYCLES = ["active", "paused", "retired"] as const;
export const RUNTIME_STATUSES = ["running", "idle", "error", "closed", "unknown"] as const;
export const DELIVERY_STATUSES = ["ack", "activity", "unverified"] as const;
export const DELIVERY_KINDS = ["relay", "lane"] as const;
export const TURN_BEHAVIORS = ["queue", "steer", "interrupt"] as const;

export type SeatRole = (typeof SEAT_ROLES)[number];
export type SeatProtocol = (typeof SEAT_PROTOCOLS)[number];
export type SeatLifecycle = (typeof SEAT_LIFECYCLES)[number];
export type RuntimeStatus = (typeof RUNTIME_STATUSES)[number];
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];
export type DeliveryKind = (typeof DELIVERY_KINDS)[number];
export type TurnBehavior = (typeof TURN_BEHAVIORS)[number];

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const UuidSchema = z
  .string()
  .trim()
  .regex(UUID_RE, "must be a UUID");

/**
 * A host is either the literal `local` or a CLI `--host` endpoint. Endpoints never contain
 * whitespace or control characters and never start with `-`, so they cannot be mistaken for a
 * command-line option.
 */
export const HostSchema = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .superRefine((value, ctx) => {
    if (value === "local") return;
    if (value.startsWith("-")) {
      ctx.addIssue({ code: "custom", message: "host must not start with '-'" });
      return;
    }
    if (CONTROL_CHARS.test(value) || /\s/.test(value)) {
      ctx.addIssue({ code: "custom", message: "host must not contain whitespace or control characters" });
      return;
    }
    if (!/^(https?:\/\/[^\s]+|[A-Za-z0-9._\-[\]:]+)$/.test(value)) {
      ctx.addIssue({ code: "custom", message: "host must be 'local', host:port, or an http(s) URL" });
    }
  });

export const SeatLabelSchema = z
  .string()
  .trim()
  .min(1, "label is required")
  .max(80, "label must be at most 80 characters")
  .refine((value) => !CONTROL_CHARS.test(value), "label must not contain control characters");

export const AgentIdSchema = UuidSchema;

export function normalizeLabel(label: string): string {
  return label.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Ellis seats are unique by protocol. A label whose first word is `ellis` (or `ellis-...`,
 * `ellis_...`) counts as an Ellis seat.
 */
export function isEllisLabel(normalizedLabel: string): boolean {
  if (normalizedLabel === "ellis") return true;
  return /^ellis(?:[\s\-_–—]|$)/.test(normalizedLabel);
}

export function normalizeRuntimeStatus(raw: unknown): RuntimeStatus {
  if (typeof raw !== "string") return "unknown";
  const value = raw.trim().toLowerCase();
  return (RUNTIME_STATUSES as readonly string[]).includes(value)
    ? (value as RuntimeStatus)
    : "unknown";
}

export const DeliveryVerificationSchema = z.object({
  status: z.enum(DELIVERY_STATUSES),
  accepted: z.boolean(),
  ackMatched: z.boolean(),
  newItems: z.number().int().min(0),
  latencyMs: z.number().min(0),
  verifiedAt: z.string().min(1),
});

export type DeliveryVerification = z.infer<typeof DeliveryVerificationSchema>;

export const SeatSchema = z.object({
  seatId: UuidSchema,
  label: SeatLabelSchema,
  normalizedLabel: z.string().min(1).max(80),
  role: z.enum(SEAT_ROLES),
  protocol: z.enum(SEAT_PROTOCOLS),
  host: HostSchema,
  agentId: AgentIdSchema,
  agentName: z.string().max(200).optional(),
  provider: z.string().max(100).optional(),
  lifecycle: z.enum(SEAT_LIFECYCLES),
  runtimeStatus: z.enum(RUNTIME_STATUSES),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  lastSeenAt: z.string().min(1).optional(),
  lastVerifiedAt: z.string().min(1).optional(),
  retiredAt: z.string().min(1).optional(),
  retiredReason: z.string().max(500).optional(),
  replacesSeatId: UuidSchema.optional(),
  notes: z.string().max(1000).optional(),
  lastDeliveryAt: z.string().min(1).optional(),
  lastDeliveryStatus: z.enum(DELIVERY_STATUSES).optional(),
  lastDeliveryKind: z.enum(DELIVERY_KINDS).optional(),
  lastMessageId: z.string().max(200).optional(),
});

export type Seat = z.infer<typeof SeatSchema>;

export const RuntimeInfoSchema = z.object({
  host: HostSchema,
  daemonVersion: z.string().max(100).nullable(),
  cliVersion: z.string().max(100).nullable(),
  source: z.enum(["daemon", "cli", "unknown"]),
  basicCli: z.boolean(),
  fleetUi: z.boolean(),
  mode: z.enum(["full", "basic", "unsupported"]),
  degraded: z.boolean(),
  checkedAt: z.string().min(1),
});

export type RuntimeInfo = z.infer<typeof RuntimeInfoSchema>;

export const AgentSummarySchema = z.object({
  agentId: UuidSchema,
  shortId: z.string().max(100).nullable(),
  name: z.string().max(200).nullable(),
  status: z.enum(RUNTIME_STATUSES),
  provider: z.string().max(100).nullable(),
  cwd: z.string().max(2000).nullable(),
  labels: z.array(z.string().max(200)).max(100),
  workspaceId: z.string().max(200).nullable(),
  archived: z.boolean(),
});

export type AgentSummary = z.infer<typeof AgentSummarySchema>;

export const HostEntrySchema = z.object({
  host: HostSchema,
  local: z.boolean(),
  approved: z.boolean(),
  seats: z.number().int().min(0),
  activeSeats: z.number().int().min(0),
});

export type HostEntry = z.infer<typeof HostEntrySchema>;

export const RelayResultSchema = z.object({
  seatId: UuidSchema,
  role: z.enum(SEAT_ROLES),
  kind: z.enum(DELIVERY_KINDS),
  accepted: z.boolean(),
  messageId: z.string().max(200).optional(),
  verification: DeliveryVerificationSchema,
  deduplicated: z.boolean(),
  receiptPersisted: z.boolean(),
  durationMs: z.number().min(0),
});

export type RelayResult = z.infer<typeof RelayResultSchema>;
