// shared/contracts.v2.ts — FROZEN. Amend only via a spec revision.
import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const VOICES = ["norman", "amy"] as const;
export type Voice = (typeof VOICES)[number];

/** Default 0.8 (speed 1.25), clamped to 0.5-1.5. */
export const lengthScaleInput = z
  .number()
  .finite()
  .optional()
  .transform((v) => {
    const scale = typeof v === "number" ? v : 0.8;
    return Math.min(1.5, Math.max(0.5, scale));
  });

const speakInput = z.object({
  text: z.string().min(1).max(3600),
  lengthScale: lengthScaleInput,
  voice: z.enum(VOICES).optional(),
});

/** Complete audio/wav file bytes. MIME is always audio/wav. */
export const readerSpeak = defineRpc({
  name: "reader.speak",
  input: speakInput,
  output: z.instanceof(Uint8Array),
});

export const streamMeta = z.object({
  type: z.literal("chunk"),
  index: z.number().int().min(0),
  mimeType: z.literal("audio/wav"),
  durationMs: z.number().int().min(0),
  textChars: z.number().int().min(0),
});

export const streamDone = z.object({
  type: z.literal("done"),
  chunks: z.number().int().min(0),
});

export const streamError = z.object({
  type: z.literal("error"),
  message: z.string(),
});

export const readerStreamEvent = z.union([
  z.instanceof(Uint8Array),
  streamMeta,
  streamDone,
  streamError,
]);

export const readerStream = defineSubscription({
  name: "reader.stream",
  input: z.object({
    texts: z.array(z.string().min(1).max(3600)).min(1).max(64),
    lengthScale: lengthScaleInput,
    voice: z.enum(VOICES).optional(),
  }),
  event: readerStreamEvent,
});

export const readerPrewarm = defineRpc({
  name: "reader.prewarm",
  input: speakInput,
  output: z.object({
    cached: z.boolean(),
    bytes: z.number().int().min(0),
  }),
});

export const readerVoices = defineRpc({
  name: "reader.voices",
  input: z.object({}),
  output: z.object({
    voices: z.array(z.enum(VOICES)),
    active: z.enum(VOICES),
  }),
});

export const readerStats = defineRpc({
  name: "reader.stats",
  input: z.object({}),
  output: z.object({
    hits: z.number().int().min(0),
    misses: z.number().int().min(0),
    cacheBytes: z.number().int().min(0),
    workers: z.number().int().min(0),
  }),
});
