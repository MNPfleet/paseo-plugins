import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Persisted reader settings (host scope: shared by every client on the daemon).
 *
 * - autoRead: follow new agent replies automatically on this client.
 * - speed: playback speed label; the client maps it to piper length_scale.
 */
export const SPEED_KEYS = ["1", "1.25", "1.5", "2"] as const;
export type SpeedKey = (typeof SPEED_KEYS)[number];

/** Playback speed → piper length_scale (higher scale = slower speech). */
export const SPEED_TO_LENGTH_SCALE: Record<SpeedKey, number> = {
  "1": 1.0,
  "1.25": 0.8,
  "1.5": 0.65,
  "2": 0.5,
};

export const VOICE_KEYS = ["norman", "amy"] as const;
export type VoiceKey = (typeof VOICE_KEYS)[number];

export const readSettings = defineSettings({
  id: "read",
  scope: "host",
  version: 3,
  schema: z.object({
    autoRead: z.boolean().default(false),
    speed: z.enum(SPEED_KEYS).default("1.25"),
    tapMode: z.enum(["toggle", "reread"]).default("toggle"),
    voice: z.enum(VOICE_KEYS).default("norman"),
  }),
  migrate: (values) => ({
    ...((values as Record<string, unknown> | null) ?? {}),
    tapMode: "toggle",
    voice: "norman",
  }),
});

export type ReadSettings = z.infer<(typeof readSettings)["schema"]>;
