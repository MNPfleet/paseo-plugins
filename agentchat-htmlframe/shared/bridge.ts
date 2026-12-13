/**
 * Wire contracts for the HtmlFrame <-> plugin <-> composer bridge.
 * Zod validates on both sides of every RPC and every inbound frame message.
 */
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const platformSchema = z.enum(["ios", "android", "web"]);
const idSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9._:-]+$/);
const itemSchema = z
  .object({
    id: idSchema,
    label: z.string().min(1).max(200),
    checked: z.boolean(),
  })
  .strict();

export const frameReadySchema = z
  .object({
    type: z.literal("frame.ready"),
    messageId: idSchema,
    platform: platformSchema,
  })
  .strict();

export const framePingSchema = z
  .object({
    type: z.literal("frame.ping"),
    messageId: idSchema,
  })
  .strict();

export const frameCancelSchema = z
  .object({
    type: z.literal("frame.cancel"),
    messageId: idSchema,
  })
  .strict();

export const checklistSubmitSchema = z
  .object({
    type: z.literal("checklist.submit"),
    messageId: idSchema,
    platform: platformSchema,
    items: z.array(itemSchema).min(1).max(64),
    note: z.string().max(2000).optional(),
  })
  .strict();

/** Every value the frame is allowed to post to the plugin. */
export const frameMessageSchema = z.discriminatedUnion("type", [
  frameReadySchema,
  framePingSchema,
  frameCancelSchema,
  checklistSubmitSchema,
]);
export type FrameMessage = z.infer<typeof frameMessageSchema>;

export const bridgeAckSchema = z
  .object({
    type: z.literal("bridge.ack"),
    messageId: idSchema,
    platform: platformSchema.optional(),
    itemCount: z.number().int().nonnegative().optional(),
  })
  .strict();

export const bridgePongSchema = z
  .object({
    type: z.literal("bridge.pong"),
    messageId: idSchema,
  })
  .strict();

export const bridgeErrorSchema = z
  .object({
    type: z.literal("bridge.error"),
    messageId: idSchema,
    code: z.string().min(1).max(64),
    retryable: z.boolean(),
    message: z.string().max(200),
  })
  .strict();

/** The frame is told the normalized result through ref.postMessage after injection. */
export const bridgeInjectedSchema = z
  .object({
    type: z.literal("bridge.injected"),
    messageId: idSchema,
    itemCount: z.number().int().nonnegative(),
    checkedCount: z.number().int().nonnegative(),
  })
  .strict();

export const normalizeInputSchema = checklistSubmitSchema.omit({ type: true });
export type NormalizeInput = z.infer<typeof normalizeInputSchema>;

export const normalizedOutputSchema = z
  .object({
    messageId: idSchema,
    prompt: z.string().min(1).max(16000),
    itemCount: z.number().int().nonnegative(),
    checkedCount: z.number().int().nonnegative(),
    byteCount: z.number().int().nonnegative(),
  })
  .strict();
export type NormalizedOutput = z.infer<typeof normalizedOutputSchema>;

/** Server-side normalization; the client never decides the prompt format. */
export const normalizeRpc = defineRpc({
  name: "agentchat-htmlframe.normalize",
  input: normalizeInputSchema,
  output: normalizedOutputSchema,
});

export const telemetryOutputSchema = z
  .object({
    received: z.number().int().nonnegative(),
    accepted: z.number().int().nonnegative(),
    rejected: z.number().int().nonnegative(),
    duplicates: z.number().int().nonnegative(),
    rateLimited: z.number().int().nonnegative(),
    tooLarge: z.number().int().nonnegative(),
    rpcFailures: z.number().int().nonnegative(),
    bytesIn: z.number().int().nonnegative(),
    bytesOut: z.number().int().nonnegative(),
    maxInFlight: z.number().int().nonnegative(),
    totalLatencyMs: z.number().int().nonnegative(),
    byCode: z.record(z.string(), z.number().int().nonnegative()),
  })
  .strict();
export type TelemetryOutput = z.infer<typeof telemetryOutputSchema>;

/** Aggregate counters only, for the bridge health readout. No PII. */
export const statsRpc = defineRpc({
  name: "agentchat-htmlframe.stats",
  input: z.object({}).strict(),
  output: telemetryOutputSchema,
});
