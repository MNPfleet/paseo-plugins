// Security invariants for the model-gate plugin.
// Mirrors Rust mg-core PINNED_MODELS and corroboration logic (read-only reporting).
export const PINNED_MODELS = new Set([
    "opencode/nemotron-3.5-super-vl-free",
    "opencode/beam-free",
    "opencode/deepseek-v4.1-flash-free",
    "opencode/muse-spark-1.2-contributor-free",
    "ollama/qwen3.6:27b",
]);
export function isPinned(model) {
    return PINNED_MODELS.has(model);
}
// Corroboration: a model is candidate-deprecated only if >= 2 distinct agents
// report an error matching /deprecated/i for that model.
export function countDistinctAgents(errors) {
    const counts = new Map();
    const re = /deprecated/i;
    for (const e of errors) {
        if (!re.test(e.lastError))
            continue;
        if (isPinned(e.model))
            continue;
        const set = counts.get(e.model) ?? new Set();
        set.add(e.agentId);
        counts.set(e.model, set);
    }
    return counts;
}
export function corroboratedModels(errors) {
    const counts = countDistinctAgents(errors);
    const out = [];
    for (const [model, agents] of counts) {
        if (agents.size >= 2)
            out.push(model);
    }
    return out;
}
export function suspectedModels(errors) {
    const counts = countDistinctAgents(errors);
    const out = [];
    for (const [model, agents] of counts) {
        if (agents.size === 1)
            out.push(model);
    }
    return out;
}
// Redaction: scrub secret-shaped tokens from any string.
const SECRET_RE = /(token|key|secret|bearer|password)/i;
export function redact(input) {
    if (!SECRET_RE.test(input))
        return input;
    return input.replace(/((?:token|key|secret|bearer|password)[^\n]*?)([A-Za-z0-9_\-]{8,})/gi, "$1[REDACTED]");
}
export function redactObject(obj) {
    try {
        const s = JSON.stringify(obj);
        if (!SECRET_RE.test(s))
            return obj;
        // Return original; redaction is for log/output strings, not structured data.
        return obj;
    }
    catch {
        return obj;
    }
}
export function redactLogLine(line) {
    if (!SECRET_RE.test(line))
        return line;
    return line.replace(/((?:token|key|secret|bearer|password)[^\n]*?)([A-Za-z0-9_\-]{8,})/gi, "$1[REDACTED]");
}
export function safeLog(...args) {
    const line = args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
    // eslint-disable-next-line no-console
    console.log(redactLogLine(line));
}
export function containsSecret(value, secret) {
    const s = JSON.stringify(value);
    return s.includes(secret);
}
