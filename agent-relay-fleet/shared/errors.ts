import { z } from "zod";

/**
 * Stable error codes crossing the plugin RPC boundary. Client code may branch on these,
 * so never renumber or rename an existing code without a migration.
 */
export const ARF_ERROR_CODES = [
  "INVALID_INPUT",
  "INTERNAL",
  "CONFIRMATION_REQUIRED",
  "PASEO_CLI_NOT_FOUND",
  "PASEO_CLI_TIMEOUT",
  "PASEO_CLI_FAILED",
  "PASEO_VERSION_UNSUPPORTED",
  "PASEO_VERSION_UNKNOWN",
  "HOST_INVALID",
  "HOST_NOT_APPROVED",
  "HOST_IN_USE",
  "SEAT_NOT_FOUND",
  "SEAT_LABEL_TAKEN",
  "SEAT_AGENT_TAKEN",
  "SEAT_NOT_ACTIVE",
  "SEAT_NOT_RETIRED",
  "DUPLICATE_ELLIS_SEAT",
  "SEAT_REPLACE_INVALID",
  "AGENT_NOT_FOUND",
  "AGENT_ARCHIVED",
  "AGENT_ID_MISMATCH",
  "ROLE_POLICY_VIOLATION",
  "NO_CEO_SEAT",
  "AMBIGUOUS_CEO_SEAT",
  "INTERRUPT_REQUIRES_URGENCY",
  "MESSAGE_EMPTY",
  "MESSAGE_TOO_LONG",
  "IDEMPOTENCY_CONFLICT",
  "DELIVERY_IN_PROGRESS",
  "DELIVERY_REJECTED",
  "DELIVERY_UNVERIFIED",
  "BACKPRESSURE",
  "BUSY",
  "REGISTRY_CORRUPT",
  "REGISTRY_LOCK_TIMEOUT",
  "RECEIPTS_CORRUPT",
  "HOSTS_CORRUPT",
  "SETTINGS_INVALID",
  "DATA_DIR_INVALID",
  "PURGE_REFUSED",
] as const;

export type ArfErrorCode = (typeof ARF_ERROR_CODES)[number];

export const ArfErrorSchema = z.object({
  code: z.enum(ARF_ERROR_CODES),
  message: z.string(),
  retryable: z.boolean(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export type ArfErrorPayload = z.infer<typeof ArfErrorSchema>;

export type Envelope<T> =
  | { ok: true; data: T }
  | { ok: false; error: ArfErrorPayload };

export function envelopeSchema<T extends z.ZodType>(data: T) {
  return z.union([
    z.object({ ok: z.literal(true), data }),
    z.object({ ok: z.literal(false), error: ArfErrorSchema }),
  ]);
}

export function okEnvelope<T>(data: T): Envelope<T> {
  return { ok: true, data };
}

export function errorEnvelope(error: ArfErrorPayload): Envelope<never> {
  return { ok: false, error };
}
