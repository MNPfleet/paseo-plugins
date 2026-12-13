import fs from "node:fs";
import path from "node:path";
import { homedir } from "node:os";
import { z } from "zod";
import { PINNED_MODELS } from './security.js';

export function paseoHome(): string {
  return process.env.PASEO_HOME ?? path.join(homedir(), ".paseo");
}

export function registryPath(): string {
  return path.join(paseoHome(), "model-registry.json");
}

export const ThinkingLevelSchema = z.enum(["low", "medium", "high", "xhigh", "max"]);

export const ModelRefSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  thinking: ThinkingLevelSchema.optional(),
});

export const ForwardTypeKeys = [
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
] as const;

export const RegistrySchema = z.object({
  schemaVersion: z.number(),
  updatedAt: z.string(),
  defaultModel: ModelRefSchema,
  thinkingDefault: ThinkingLevelSchema,
  forwardTypes: z.record(z.string(), ModelRefSchema).optional().default({}),
  deprecatedModels: z.record(z.string(), z.any()).optional().default({}),
  pinnedModels: z.record(z.string(), z.any()).optional().default({}),
  assignments: z
    .object({
      agents: z.record(z.string(), z.any()).optional().default({}),
      schedules: z.record(z.string(), z.any()).optional().default({}),
    })
    .optional()
    .default({ agents: {}, schedules: {} }),
  holds: z.record(z.string(), z.any()).optional().default({}),
  gateConfig: z
    .object({
      preflightCheck: z.boolean().optional(),
      autoRollbackOnError: z.boolean().optional(),
      holdStuckAgents: z.boolean().optional(),
      maxStuckMinutes: z.number().optional(),
      defaultReplacement: z.string().optional(),
      scanIntervalMinutes: z.number().int().min(5).max(1440).optional(),
      staleScanWarnMinutes: z.number().optional(),
      agentWriteMode: z.string().optional(),
      concurrency: z.number().int().min(1).max(16).optional(),
      rollbackRetention: z.number().optional(),
      verifyTimeoutSeconds: z.number().optional(),
      forwardModelEnabled: z.boolean().optional(),
    })
    .optional()
    .default({}),
  lastScan: z.any().optional(),
  lastApply: z.any().optional(),
});

export type Registry = z.infer<typeof RegistrySchema>;
export type ModelRef = z.infer<typeof ModelRefSchema>;

const MODEL_ID_RE = /^[a-z0-9-]+\/[A-Za-z0-9._:-]+$/;
const TYPE_NAME_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export function validateRegistry(value: unknown): string[] {
  const errors: string[] = [];
  if (typeof value !== "object" || value === null) {
    errors.push("registry must be an object");
    return errors;
  }
  const v = value as Record<string, unknown>;
  const sv = v.schemaVersion as unknown;
  if (typeof sv !== "number" || ![2, 3].includes(sv as number)) {
    errors.push(`schemaVersion ${sv} not supported (expected 2 or 3)`);
  }
  if (sv === 3 || sv === 2) {
    const ft = v.forwardTypes;
    if (ft !== undefined) {
      if (typeof ft !== "object" || ft === null || Array.isArray(ft)) {
        errors.push("forwardTypes must be an object");
      } else {
        const obj = ft as Record<string, unknown>;
        if (Object.keys(obj).length > 10) {
          errors.push(`forwardTypes has ${Object.keys(obj).length} entries, max 10 allowed`);
        }
        for (const [tname, tdef] of Object.entries(obj)) {
          if (!TYPE_NAME_RE.test(tname)) {
            errors.push(`forwardTypes.${tname} invalid type name`);
          }
          if (typeof tdef !== "object" || tdef === null) {
            errors.push(`forwardTypes.${tname} must be an object`);
            continue;
          }
          const td = tdef as Record<string, unknown>;
          const provider = td.provider;
          if (typeof provider !== "string" || provider === "") {
            errors.push(`forwardTypes.${tname} missing provider`);
          }
          const model = td.model;
          if (typeof model === "string" && model !== "") {
            if (!MODEL_ID_RE.test(model)) {
              errors.push(`forwardTypes.${tname} model invalid: ${model}`);
            }
          }
          const thinking = td.thinking;
          if (typeof thinking === "string") {
            if (!["low", "medium", "high", "xhigh", "max"].includes(thinking)) {
              errors.push(`forwardTypes.${tname} thinking invalid: ${thinking}`);
            }
          }
        }
      }
    }
  }
  // defaultModel
  const dm = v.defaultModel;
  if (typeof dm === "object" && dm !== null) {
    const o = dm as Record<string, unknown>;
    const provider = o.provider;
    const model = o.model;
    if (typeof provider !== "string" || provider === "" || typeof model !== "string" || model === "") {
      errors.push("defaultModel missing provider/model");
    }
    if (typeof model === "string" && model !== "" && !MODEL_ID_RE.test(model)) {
      errors.push(`defaultModel.model invalid: ${model}`);
    }
  } else if (typeof dm === "string") {
    // v2 string form allowed
  } else {
    errors.push("defaultModel missing provider/model");
  }
  // assignments
  const assignments = v.assignments;
  if (typeof assignments === "object" && assignments !== null) {
    for (const scope of ["agents", "schedules"]) {
      const scopeObj = (assignments as Record<string, unknown>)[scope];
      if (typeof scopeObj === "object" && scopeObj !== null) {
        for (const [eid, entry] of Object.entries(scopeObj as Record<string, unknown>)) {
          if (typeof entry === "string") continue;
          if (typeof entry !== "object" || entry === null) {
            errors.push(`${scope}.${eid} not an object`);
            continue;
          }
          const e = entry as Record<string, unknown>;
          const provider = e.provider;
          if (typeof provider !== "string" || provider === "") {
            errors.push(`${scope}.${eid} missing provider`);
          }
          const model = e.model;
          if (typeof model === "string" && model !== "" && !MODEL_ID_RE.test(model)) {
            errors.push(`${scope}.${eid} model invalid: ${model}`);
          }
          if (typeof sv === "number" && sv >= 3) {
            const mt = e.modelType;
            if (typeof mt === "string") {
              if (!ForwardTypeKeys.includes(mt as (typeof ForwardTypeKeys)[number])) {
                errors.push(`${scope}.${eid} modelType invalid: ${mt}`);
              }
            }
          }
        }
      }
    }
  }
  // gateConfig
  const gc = v.gateConfig;
  if (typeof gc === "object" && gc !== null) {
    const g = gc as Record<string, unknown>;
    const c = g.concurrency;
    if (c !== undefined) {
      if (typeof c !== "number" || !Number.isInteger(c) || c < 1 || c > 16) {
        errors.push(`gateConfig.concurrency invalid: ${c}`);
      }
    }
    const s = g.scanIntervalMinutes;
    if (s !== undefined) {
      if (typeof s !== "number" || !Number.isInteger(s) || s < 5 || s > 1440) {
        errors.push(`gateConfig.scanIntervalMinutes invalid: ${s}`);
      }
    }
  }
  return errors;
}

// Cache
let cachedRegistry: Registry | null = null;
let cachedAt: number | null = null;
let lastReload: string | null = null;

export function readRegistry(filePath: string = registryPath()): Registry | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf-8");
    if (raw.length > 4 * 1024 * 1024) return null;
    const parsed = JSON.parse(raw);
    const errors = validateRegistry(parsed);
    if (errors.length > 0) {
      // still try to parse with schema (may fail) -> keep last good
      // log warning
      console.warn("[model-gate] registry validation warnings:", errors.join("; "));
    }
    const result = RegistrySchema.safeParse(parsed);
    if (!result.success) {
      console.warn("[model-gate] registry parse failed:", result.error.message);
      return cachedRegistry; // keep last good
    }
    cachedRegistry = result.data;
    cachedAt = Date.now();
    lastReload = new Date().toISOString();
    return cachedRegistry;
  } catch (e) {
    console.warn("[model-gate] registry read error:", e instanceof Error ? e.message : String(e));
    return cachedRegistry;
  }
}

export function getCachedRegistry(): Registry | null {
  return cachedRegistry;
}

export function cacheAgeMs(): number | null {
  if (cachedAt === null) return null;
  return Date.now() - cachedAt;
}

export function lastRegistryReload(): string | null {
  return lastReload;
}

export function getForwardType(type: string): { provider: string; model: string; thinking?: string } | null {
  const reg = cachedRegistry ?? readRegistry();
  if (!reg) return null;
  const ft = reg.forwardTypes?.[type];
  if (!ft) return null;
  return { provider: ft.provider, model: ft.model, thinking: ft.thinking };
}

export type WatchHandle = { stop: () => void };

export function watchRegistry(filePath: string = registryPath(), onChange?: (reg: Registry | null) => void): WatchHandle {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const trigger = () => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const reg = readRegistry(filePath);
      if (onChange) onChange(reg);
    }, 250);
  };
  let watcher: fs.FSWatcher | null = null;
  try {
    watcher = fs.watch(filePath, () => trigger());
  } catch {
    // fs.watch may fail; fall back to polling
  }
  // polling fallback every 30 min (scanIntervalMinutes default) — here fixed 30 min
  const poll = setInterval(() => {
    trigger();
  }, 30 * 60 * 1000);
  (poll as unknown as NodeJS.Timeout).unref();
  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      if (watcher) watcher.close();
    },
  };
}

// Warm cache at startup
export function warmCache(): void {
  readRegistry();
}

// Check pinned models mismatch with registry's pinnedModels keys
export function pinnedMismatch(): boolean {
  const reg = cachedRegistry ?? readRegistry();
  if (!reg) return false;
  const registryPinned = new Set(Object.keys(reg.pinnedModels ?? {}));
  // Compare with our PINNED_MODELS set
  if (registryPinned.size === 0) return PINNED_MODELS.size > 0; // registry empty => mismatch if we have pinned
  // check equality
  if (registryPinned.size !== PINNED_MODELS.size) return true;
  for (const m of PINNED_MODELS) {
    if (!registryPinned.has(m)) return true;
  }
  return false;
}