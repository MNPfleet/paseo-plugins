import fs from "node:fs";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { RpcInput } from "@getpaseo/plugin";
import {
  modelGateStatus,
  modelGateResolve,
  modelGateHealth,
  ModelGateStatusOutput,
  ModelGateResolveOutput,
  ModelGateHealthOutput,
} from '../shared/model-gate.js';
import { registryPath, getCachedRegistry, readRegistry, cacheAgeMs, lastRegistryReload, validateRegistry } from './registry.js';
import { isProviderRegistered } from './provider.js';
import { isForwardType, resolveForwardType } from './resolve.js';
import { getResolvedCount, getUnresolvedCount } from './intercept.js';
import { latestHeartbeat, isStale, allRecords } from './heartbeat.js';
import { PINNED_MODELS } from './security.js';

// Corroboration pending: count of suspected (single-agent) models.
function corroborationPendingCount(): number {
  // We don't have live agent data in plugin; report suspected count from a cached scan if available.
  // For v1, return 0 unless a scan has been recorded. Keep simple.
  return 0;
}

export function getStatus(
  _input: RpcInput<typeof modelGateStatus>,
  _ctx: PluginHandlerContext,
): ModelGateStatusOutput {
  const reg = getCachedRegistry() ?? readRegistry();
  const scanInterval = reg?.gateConfig?.scanIntervalMinutes ?? 30;
  const hb = latestHeartbeat();
  const stale = hb ? isStale(scanInterval) : false;
  const watchdogHeartbeat = hb;
  const schemaVersion = reg ? reg.schemaVersion : null;
  const forwardTypeCount = reg ? Object.keys(reg.forwardTypes ?? {}).length : 0;
  // corroboration pending = suspected models count (0 in v1 without live agent scan)
  const pending = corroborationPendingCount();
  return {
    providerRegistered: isProviderRegistered(),
    registryPath: registryPath(),
    schemaVersion,
    forwardTypeCount,
    resolvedCount: getResolvedCount(),
    unresolvedCount: getUnresolvedCount(),
    lastRegistryReload: lastRegistryReload(),
    cacheAgeMs: cacheAgeMs(),
    watchdogHeartbeat,
    stale,
    corroborationPending: pending,
  };
}

export function resolveType(
  input: RpcInput<typeof modelGateResolve>,
  _ctx: PluginHandlerContext,
): ModelGateResolveOutput {
  const type = input.type;
  if (!isForwardType(type)) {
    return { resolved: false };
  }
  const r = resolveForwardType(type);
  if (!r) return { resolved: false };
  return { resolved: true, provider: r.provider, model: r.model, thinking: r.thinking };
}

export function health(
  _input: RpcInput<typeof modelGateHealth>,
  _ctx: PluginHandlerContext,
): ModelGateHealthOutput {
  const reg = getCachedRegistry() ?? readRegistry();
  let valid = true;
  const errors: string[] = [];
  if (!reg) {
    // try validate raw
    try {
      const raw = fs.readFileSync(registryPath(), "utf-8");
      const parsed = JSON.parse(raw);
      const errs = validateRegistry(parsed);
      if (errs.length) {
        valid = false;
        errors.push(...errs);
      }
    } catch (e) {
      valid = false;
      errors.push(e instanceof Error ? e.message : String(e));
    }
  } else {
    // validate cached by re-reading raw
    try {
      const raw = fs.readFileSync(registryPath(), "utf-8");
      const parsed = JSON.parse(raw);
      const errs = validateRegistry(parsed);
      if (errs.length) {
        valid = false;
        errors.push(...errs);
      }
    } catch (e) {
      valid = false;
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  // pinned mismatch
  const pm = pinnedMismatchCheck();
  return {
    valid,
    errors,
    pinnedModelsCount: PINNED_MODELS.size,
    corroborationPending: corroborationPendingCount(),
    pinnedMismatch: pm,
  };
}

function pinnedMismatchCheck(): boolean {
  const reg = getCachedRegistry() ?? readRegistry();
  if (!reg) return false;
  const registryPinned = new Set(Object.keys(reg.pinnedModels ?? {}));
  if (registryPinned.size === 0) return PINNED_MODELS.size > 0;
  if (registryPinned.size !== PINNED_MODELS.size) return true;
  for (const m of PINNED_MODELS) {
    if (!registryPinned.has(m)) return true;
  }
  return false;
}

// re-export for index
export { allRecords };