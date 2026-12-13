import { getForwardType, readRegistry, warmCache } from './registry.js';

export type ResolvedModel = { provider: string; model: string; thinking?: string };

const FORWARD_TYPES = new Set([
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

export function isForwardType(value: string | undefined | null): boolean {
  if (!value) return false;
  return FORWARD_TYPES.has(value);
}

export function resolveForwardType(type: string): ResolvedModel | null {
  if (!isForwardType(type)) return null;
  // ensure cache warm
  const cached = getForwardType(type);
  if (cached) return cached;
  // try re-read
  readRegistry();
  return getForwardType(type);
}

export function resolveAll(): Record<string, ResolvedModel | null> {
  const out: Record<string, ResolvedModel | null> = {};
  for (const t of FORWARD_TYPES) {
    out[t] = resolveForwardType(t);
  }
  return out;
}

export { warmCache };