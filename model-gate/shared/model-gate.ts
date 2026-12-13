import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const ModelRefSchema = z.object({
  provider: z.string(),
  model: z.string(),
  thinking: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
});

export const ForwardTypeSchema = z.enum([
  "default-chat",
  "deep-reasoning",
  "fast-path",
  "background-tasks",
  "voice-assistant",
  "code-review",
  "security-scan",
  "data-analysis",
  "creative-writing",
  "legacy-fallback",
]);

export const modelGateStatus = defineRpc({
  name: "model-gate.status",
  input: z.object({}).optional(),
  output: z.object({
    providerRegistered: z.boolean(),
    registryPath: z.string(),
    schemaVersion: z.number().nullable(),
    forwardTypeCount: z.number(),
    resolvedCount: z.number(),
    unresolvedCount: z.number(),
    lastRegistryReload: z.string().nullable(),
    cacheAgeMs: z.number().nullable(),
    watchdogHeartbeat: z.string().nullable(),
    stale: z.boolean(),
    corroborationPending: z.number(),
  }),
});

export const modelGateResolve = defineRpc({
  name: "model-gate.resolve",
  input: z.object({
    type: ForwardTypeSchema,
  }),
  output: z.object({
    resolved: z.boolean(),
    provider: z.string().optional(),
    model: z.string().optional(),
    thinking: z.string().optional(),
  }),
});

export const modelGateHealth = defineRpc({
  name: "model-gate.health",
  input: z.object({}).optional(),
  output: z.object({
    valid: z.boolean(),
    errors: z.array(z.string()),
    pinnedModelsCount: z.number(),
    corroborationPending: z.number(),
    pinnedMismatch: z.boolean(),
  }),
});

export type ModelGateStatusInput = z.infer<typeof modelGateStatus.input>;
export type ModelGateStatusOutput = z.infer<typeof modelGateStatus.output>;
export type ModelGateResolveInput = z.infer<typeof modelGateResolve.input>;
export type ModelGateResolveOutput = z.infer<typeof modelGateResolve.output>;
export type ModelGateHealthInput = z.infer<typeof modelGateHealth.input>;
export type ModelGateHealthOutput = z.infer<typeof modelGateHealth.output>;