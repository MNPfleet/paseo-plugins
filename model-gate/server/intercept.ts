import type { PluginHookContext } from "@getpaseo/plugin/server";
import type { PluginBeforeRequests } from "@getpaseo/plugin/server";
import { isForwardType } from './resolve.js';
import { resolveForwardType } from './resolve.js';
import { readRegistry } from './registry.js';
import { redactLogLine } from './security.js';

type AgentCreateRequest = PluginBeforeRequests["agent.create"];

let resolvedCount = 0;
let unresolvedCount = 0;
let deprecatedCount = 0;

export function getResolvedCount(): number {
  return resolvedCount;
}
export function getUnresolvedCount(): number {
  return unresolvedCount;
}
export function getDeprecatedCount(): number {
  return deprecatedCount;
}
export function resetCounts(): void {
  resolvedCount = 0;
  unresolvedCount = 0;
  deprecatedCount = 0;
}

const DEPRECATED_REPLACEMENT = "opencode/beam-free";

function isModelDeprecated(model: string): boolean {
  const reg = readRegistry();
  if (!reg) return false;
  const deprecated = reg.deprecatedModels ?? {};
  return Object.prototype.hasOwnProperty.call(deprecated, model);
}

export async function interceptAgentCreate(
  { request }: { request: AgentCreateRequest },
  _context: PluginHookContext,
): Promise<AgentCreateRequest | void> {
  const config = request.config;
  if (config.provider !== "model-gate") return request;
  const type = config.model;
  if (!type || !isForwardType(type)) {
    // pass through (concrete model or unknown)
    return request;
  }
  const resolved = resolveForwardType(type);
  if (!resolved) {
    unresolvedCount += 1;
    console.warn(redactLogLine(`[model-gate] failed to resolve ${type}; passing through`));
    return request;
  }
  let finalModel = resolved.model;
  let finalProvider = resolved.provider;
  let finalThinking = resolved.thinking ?? config.thinkingOptionId;
  if (isModelDeprecated(finalModel)) {
    deprecatedCount += 1;
    const reg = readRegistry();
    const replacement = reg?.gateConfig?.defaultReplacement ?? DEPRECATED_REPLACEMENT;
    console.warn(redactLogLine(`[model-gate] ${type} resolves to deprecated model ${finalModel}; rerouting to ${replacement} for agent ${config.title ?? ""}`));
    finalModel = replacement;
    finalProvider = "opencode";
    finalThinking = "high";
  }
  resolvedCount += 1;
  console.log(redactLogLine(`[model-gate] resolved ${type} -> ${finalProvider}/${finalModel} (${finalThinking ?? "default"}) for agent ${config.title ?? ""}`));
  return {
    ...request,
    config: {
      ...config,
      provider: finalProvider,
      model: finalModel,
      thinkingOptionId: finalThinking,
    },
  };
}