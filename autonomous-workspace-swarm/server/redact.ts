/**
 * Secret redaction. The swarm never stores secret *values*: settings are paths
 * and agent input is schema-validated. This module is the last line of defence
 * for anything that does reach a log line (error text, bridged mail bodies,
 * agent-provided strings).
 */

const SENSITIVE_KEY = /(secret|token|password|passwd|api[-_]?key|private[-_]?key|authorization|credential|cookie|session[-_]?key)/i;

const VALUE_PATTERNS: Array<[RegExp, string | ((substring: string, ...args: string[]) => string)]> = [
  // PEM blocks (private keys, certificates with key material).
  [/-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY|PRIVATE KEY BLOCK)[A-Z0-9 ]*-----[\s\S]*?-----END [A-Z0-9 ]*-----/g, "[REDACTED:PEM]"],
  // Common provider token shapes.
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED:KEY]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "[REDACTED:GITHUB]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED:GITHUB]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED:AWS]"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED:SLACK]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED:JWT]"],
  // KEY=value / KEY: value assignments in free text.
  [/\b([A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY|CREDENTIAL)[A-Za-z0-9_]*)\s*[=:]\s*("[^"]*"|'[^']*'|[^\s,;]+)/gi, (_m: string, key: string) => `${key}=[REDACTED]`],
  // Bearer tokens.
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [REDACTED]"],
];

const MAX_DEPTH = 8;

function redactString(value: string): string {
  let result = value;
  for (const [pattern, replacement] of VALUE_PATTERNS) {
    if (typeof replacement === "function") {
      result = result.replace(pattern, replacement as (substring: string, ...args: string[]) => string);
    } else {
      result = result.replace(pattern, replacement);
    }
  }
  return result;
}

/** Redacts secrets from an arbitrary string. Always returns a string. */
export function redactText(value: string): string {
  return redactString(value);
}

/** Deep-redacts objects. Sensitive keys become `[REDACTED]`; strings are pattern-scrubbed. */
export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return "[TRUNCATED]";
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => redactValue(item, depth + 1));
  if (value instanceof Error) return redactString(value.message);
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY.test(key) ? "[REDACTED]" : redactValue(item, depth + 1);
    }
    return out;
  }
  return value;
}

/** Whether a string looks like it carries a secret; used to reject agent input early. */
export function looksSecret(value: string): boolean {
  return redactString(value) !== value;
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}
