import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Host-scoped settings. Host approvals are intentionally not here: the server-side settings
 * handle is read-only, so approvals live in the plugin data directory (`hosts.json`) and are
 * managed through the Hosts panel.
 */
export const arfSettingsSchema = z.object({
  dataDir: z.string().min(1).max(512).default("~/.paseo/agent-relay-fleet"),
  paseoCliPath: z.string().min(1).max(512).default("paseo"),
  paseoHome: z.string().max(512).optional(),
  cliTimeoutMs: z.number().int().min(1_000).max(120_000).default(30_000),
  waitTimeoutMs: z.number().int().min(1_000).max(120_000).default(30_000),
  ackTimeoutMs: z.number().int().min(500).max(300_000).default(30_000),
  pollMs: z.number().int().min(50).max(5_000).default(750),
  maxMessageChars: z.number().int().min(1).max(50_000).default(20_000),
  telemetryEnabled: z.boolean().default(true),
  receiptTtlMs: z.number().int().min(60_000).max(604_800_000).default(86_400_000),
  maxConcurrent: z.number().int().min(1).max(32).default(4),
  maxQueue: z.number().int().min(0).max(1_000).default(100),
  ratePerSecond: z.number().int().min(1).max(100).default(8),
  strictAck: z.boolean().default(false),
});

export type ArfSettings = z.infer<typeof arfSettingsSchema>;

export const arfSettings = defineSettings({
  id: "agent-relay-fleet",
  scope: "host",
  version: 1,
  schema: arfSettingsSchema,
});
