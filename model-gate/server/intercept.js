import { isForwardType } from './resolve.js';
import { resolveForwardType } from './resolve.js';
import { redactLogLine } from './security.js';
let resolvedCount = 0;
let unresolvedCount = 0;
export function getResolvedCount() {
    return resolvedCount;
}
export function getUnresolvedCount() {
    return unresolvedCount;
}
export function resetCounts() {
    resolvedCount = 0;
    unresolvedCount = 0;
}
export async function interceptAgentCreate({ request }, _context) {
    const config = request.config;
    if (config.provider !== "model-gate")
        return request;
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
    resolvedCount += 1;
    console.log(redactLogLine(`[model-gate] resolved ${type} -> ${resolved.provider}/${resolved.model} (${resolved.thinking ?? "default"}) for agent ${config.title ?? ""}`));
    return {
        ...request,
        config: {
            ...config,
            provider: resolved.provider,
            model: resolved.model,
            thinkingOptionId: resolved.thinking ?? config.thinkingOptionId,
        },
    };
}
