import { getForwardType, readRegistry, warmCache } from './registry.js';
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
export function isForwardType(value) {
    if (!value)
        return false;
    return FORWARD_TYPES.has(value);
}
export function resolveForwardType(type) {
    if (!isForwardType(type))
        return null;
    // ensure cache warm
    const cached = getForwardType(type);
    if (cached)
        return cached;
    // try re-read
    readRegistry();
    return getForwardType(type);
}
export function resolveAll() {
    const out = {};
    for (const t of FORWARD_TYPES) {
        out[t] = resolveForwardType(t);
    }
    return out;
}
export { warmCache };
