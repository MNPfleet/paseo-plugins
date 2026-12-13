import path from "node:path";
import { realpath } from "node:fs/promises";
import { ErrorCode, SwarmError } from "./errors";
import { isSensitiveKey, looksSecret } from "./redact";

/**
 * Resolves a caller-supplied path and refuses anything outside the configured
 * roots. Symlinks are resolved first when the path exists, so a link inside a
 * root cannot point outside it. This is the boundary that keeps a rogue agent
 * from reaching daemon configuration or the root bridge through a staged path.
 */
export async function resolveWithinRoots(input: string, roots: readonly string[]): Promise<string> {
  if (typeof input !== "string" || input.trim() === "") {
    throw new SwarmError(ErrorCode.INVALID_INPUT, "path is required");
  }
  if (input.includes("\0")) {
    throw new SwarmError(ErrorCode.FORBIDDEN_PATH, "path contains a NUL byte");
  }
  if (roots.length === 0) {
    throw new SwarmError(ErrorCode.FORBIDDEN_PATH, "no workspace roots are configured");
  }
  const resolvedRoots = roots.map((root) => path.resolve(root));
  const candidate = path.resolve(input);

  let real = candidate;
  try {
    real = await realpath(candidate);
  } catch {
    // A path that does not exist yet: check its nearest existing ancestor.
    let parent = path.dirname(candidate);
    for (;;) {
      try {
        const realParent = await realpath(parent);
        real = path.join(realParent, path.relative(parent, candidate));
        break;
      } catch {
        const next = path.dirname(parent);
        if (next === parent) break;
        parent = next;
      }
    }
  }

  for (const root of resolvedRoots) {
    let realRoot = root;
    try {
      realRoot = await realpath(root);
    } catch {
      // root missing: compare on the resolved form
    }
    const relative = path.relative(realRoot, real);
    if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
      return real;
    }
  }
  throw new SwarmError(ErrorCode.FORBIDDEN_PATH, "path is outside the allowed workspace roots");
}

/** Rejects agent-supplied payloads that try to smuggle secret values in. */
export function assertNoSecretValues(value: unknown, depth = 0, seen = new WeakSet<object>()): void {
  if (depth > 8) throw new SwarmError(ErrorCode.INVALID_INPUT, "payload is too deeply nested");
  if (typeof value === "string") {
    if (looksSecret(value)) {
      throw new SwarmError(ErrorCode.INVALID_INPUT, "payload looks like it contains a secret; pass a path instead");
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 1000)) assertNoSecretValues(item, depth + 1, seen);
    return;
  }
  if (typeof value === "object" && value !== null) {
    if (seen.has(value)) return;
    seen.add(value);
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveKey(key)) {
        // Secrets are paths only: a sensitive key may hold an absolute path.
        if (typeof item === "string" && path.isAbsolute(item) && !looksSecret(item)) continue;
        throw new SwarmError(ErrorCode.INVALID_INPUT, `field "${key}" must be an absolute path, never a secret value`);
      }
      assertNoSecretValues(item, depth + 1, seen);
    }
  }
}

/** Truncates text to a UTF-8 byte budget without splitting code points. */
export function clampUtf8(text: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(text).length <= maxBytes) return text;
  let out = "";
  let used = 0;
  for (const char of text) {
    const size = encoder.encode(char).length;
    if (used + size > maxBytes) break;
    out += char;
    used += size;
  }
  return `${out}…[truncated]`;
}
