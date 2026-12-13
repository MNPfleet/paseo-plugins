import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Per-request speech rate. Default 0.8 (spec: default speed 1.25 -> 1/1.25);
 * clamped to 0.5-1.5 so a bad client value can never stall or shred speech.
 */
export const lengthScaleInput = z
  .number()
  .finite()
  .optional()
  .transform((v) => {
    const scale = typeof v === "number" ? v : 0.8;
    return Math.min(1.5, Math.max(0.5, scale));
  });

export const readerSpeak = defineRpc({
  name: "reader.speak",
  // Output shape unchanged: { success, audioBase64?, mimeType?, message? }.
  input: z.object({
    text: z.string().min(1).max(3600),
    lengthScale: lengthScaleInput,
    voice: z.enum(["norman", "amy"]).optional(),
  }),
  output: z.object({
    success: z.boolean(),
    audioBase64: z.string().optional(),
    mimeType: z.string().optional(),
    message: z.string().optional(),
  }),
});
