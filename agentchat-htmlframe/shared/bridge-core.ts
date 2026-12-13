/**
 * Runtime-neutral bridge primitives shared by the client and daemon bundles.
 *
 * This module deliberately has no imports: it is pure TypeScript so the same
 * code is used by the plugin, by the typechecker, and by the Node test harness.
 * It contains no PII, no secrets, and no platform globals.
 */

/** Paseo allows at most 4 MiB in either direction of an HtmlFrame message. */
export const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
export const MAX_ITEMS = 64;
export const MAX_LABEL_CHARS = 200;
export const MAX_NOTE_CHARS = 2000;
export const MAX_PROMPT_CHARS = 16000;
export const MAX_ID_CHARS = 128;
export const MAX_DOMAIN_CHARS = 512;

/** Bounded token bucket: 12 immediate submissions, refilling at 6/s. */
export const RATE_CAPACITY = 12;
export const RATE_REFILL_PER_SEC = 6;

/** Bounded LRU of message ids so a replayed postMessage cannot inject twice. */
export const DEDUPE_MAX = 512;

/** A normalize RPC must answer within this window. */
export const RPC_TIMEOUT_MS = 5000;

export type Platform = "ios" | "android" | "web";
export type Direction = "in" | "out";

export type ErrorCode =
  | "BAD_ENVELOPE"
  | "MSG_TOO_LARGE"
  | "RATE_LIMITED"
  | "DUPLICATE"
  | "INVALID_PAYLOAD"
  | "FRAME_INACTIVE"
  | "CSP_VIOLATION"
  | "RPC_TIMEOUT"
  | "COMPOSER_UNAVAILABLE"
  | "UPSTREAM_ERROR";

export const ERROR_CODES: readonly ErrorCode[] = [
  "BAD_ENVELOPE",
  "MSG_TOO_LARGE",
  "RATE_LIMITED",
  "DUPLICATE",
  "INVALID_PAYLOAD",
  "FRAME_INACTIVE",
  "CSP_VIOLATION",
  "RPC_TIMEOUT",
  "COMPOSER_UNAVAILABLE",
  "UPSTREAM_ERROR",
];

export interface BridgeErrorOptions {
  retryable?: boolean;
  direction?: Direction;
}

/** Structured error. `message` is always safe to log: no payloads, no secrets. */
export class BridgeError extends Error {
  code: ErrorCode;
  retryable: boolean;
  direction: Direction | undefined;

  constructor(code: ErrorCode, message: string, options: BridgeErrorOptions = {}) {
    super(message);
    this.name = "BridgeError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.direction = options.direction;
  }
}

export function isBridgeError(value: unknown): value is BridgeError {
  return value instanceof BridgeError;
}

export function codeOf(value: unknown): ErrorCode {
  if (isBridgeError(value)) return value.code;
  return "UPSTREAM_ERROR";
}

/** Never log an error object from a foreign boundary; log this instead. */
export function safeErrorMessage(value: unknown): string {
  if (isBridgeError(value)) return `${value.code}: ${value.message}`;
  return "UPSTREAM_ERROR: operation failed";
}

/** Count UTF-8 bytes without TextEncoder, so this works on Hermes as well as web. */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** Enforce the 4 MiB per-message limit in both directions. Returns the byte count. */
export function assertWithinLimit(value: unknown, direction: Direction): number {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    throw new BridgeError("BAD_ENVELOPE", "Value is not JSON serializable", { direction });
  }
  if (typeof text !== "string") {
    throw new BridgeError("BAD_ENVELOPE", "Value has no JSON representation", { direction });
  }
  const bytes = utf8ByteLength(text);
  if (bytes > MAX_MESSAGE_BYTES) {
    throw new BridgeError(
      "MSG_TOO_LARGE",
      `Message exceeds the 4 MiB limit (${bytes} bytes)`,
      { direction },
    );
  }
  return bytes;
}

export function isSafeMessageId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= MAX_ID_CHARS &&
    /^[A-Za-z0-9._:-]+$/.test(value)
  );
}

// Explicit origins only: no path prefixes (a redirect from that path could
// escape the prefix), no query, no fragment, no wildcard, no IP literal.
const DOMAIN_PATTERN = /^(https|wss):\/\/([^/?#]+)$/;

/**
 * Stricter than the frame itself: only explicit https (resources) or https/wss
 * (connect) origins with a dotted hostname. No paths, wildcards, IPs, quoted
 * entries, schemes without a host, or whitespace. Default: two empty lists.
 */
export function isSafeDomain(value: unknown, kind: "resource" | "connect"): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_DOMAIN_CHARS) {
    return false;
  }
  if (value !== value.trim() || /[\s"'`<>*]/.test(value)) return false;
  const match = DOMAIN_PATTERN.exec(value);
  if (!match) return false;
  const scheme = match[1];
  if (scheme !== "https" && !(kind === "connect" && scheme === "wss")) return false;
  const authority = match[2];
  if (!authority || authority.length > 255) return false;
  const portMatch = /:(\d+)$/.exec(authority);
  if (portMatch) {
    const port = Number(portMatch[1]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  const host = authority.replace(/:\d+$/, "").toLowerCase();
  if (host.startsWith("[") || host.includes("]")) return false; // IPv6 literal
  if (/^[0-9.]+$/.test(host)) return false; // IPv4 literal and numeric hosts
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return false; // require a dotted hostname
  if (host.split(".").some((part) => part.length === 0 || part.startsWith("-") || part.endsWith("-"))) {
    return false;
  }
  return true;
}

export interface ValidatedCsp {
  resourceDomains: string[];
  connectDomains: string[];
}

/** Validates the explicit allowlists; an invalid entry is a hard error. */
export function validateCspDomains(
  resourceDomains: readonly string[] = [],
  connectDomains: readonly string[] = [],
): ValidatedCsp {
  const check = (list: readonly string[], kind: "resource" | "connect") => {
    list.forEach((entry, index) => {
      if (!isSafeDomain(entry, kind)) {
        // Index only: never echo a rejected entry into logs.
        throw new BridgeError("CSP_VIOLATION", `Rejected ${kind} domain at index ${index}`);
      }
    });
  };
  check(resourceDomains, "resource");
  check(connectDomains, "connect");
  return {
    resourceDomains: [...resourceDomains],
    connectDomains: [...connectDomains],
  };
}

/** Lazy-refilling token bucket. No timers, no background work. */
export class TokenBucket {
  readonly capacity: number;
  readonly refillPerSec: number;
  private tokens: number;
  private lastMs: number;

  constructor(capacity: number, refillPerSec: number, nowMs = 0) {
    this.capacity = capacity;
    this.refillPerSec = refillPerSec;
    this.tokens = capacity;
    this.lastMs = nowMs;
  }

  private refill(nowMs: number): void {
    const elapsed = Math.max(0, nowMs - this.lastMs);
    this.tokens = Math.min(this.capacity, this.tokens + (elapsed / 1000) * this.refillPerSec);
    this.lastMs = nowMs;
  }

  tryTake(nowMs = 0): boolean {
    this.refill(nowMs);
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  retryAfterMs(nowMs = 0): number {
    this.refill(nowMs);
    if (this.tokens >= 1) return 0;
    return Math.ceil(((1 - this.tokens) / this.refillPerSec) * 1000);
  }

  get available(): number {
    return this.tokens;
  }
}

/** Bounded LRU set, used for idempotent handling of replayed message ids. */
export class BoundedIdSet {
  readonly max: number;
  private ids: Set<string>;

  constructor(max: number) {
    this.max = Math.max(1, Math.floor(max));
    this.ids = new Set<string>();
  }

  has(id: string): boolean {
    if (!this.ids.has(id)) return false;
    this.ids.delete(id);
    this.ids.add(id);
    return true;
  }

  add(id: string): void {
    if (this.ids.has(id)) {
      this.ids.delete(id);
    } else if (this.ids.size >= this.max) {
      const oldest = this.ids.values().next();
      if (!oldest.done) this.ids.delete(oldest.value);
    }
    this.ids.add(id);
  }

  delete(id: string): void {
    this.ids.delete(id);
  }

  get size(): number {
    return this.ids.size;
  }
}

export interface TelemetrySnapshot {
  received: number;
  accepted: number;
  rejected: number;
  duplicates: number;
  rateLimited: number;
  tooLarge: number;
  rpcFailures: number;
  bytesIn: number;
  bytesOut: number;
  maxInFlight: number;
  totalLatencyMs: number;
  byCode: Record<string, number>;
}

/**
 * Counters only. No message text, agent ids, hosts, or user data are recorded.
 */
export function createTelemetry() {
  const byCode: Record<string, number> = {};
  let received = 0;
  let accepted = 0;
  let rejected = 0;
  let duplicates = 0;
  let rateLimited = 0;
  let tooLarge = 0;
  let rpcFailures = 0;
  let bytesIn = 0;
  let bytesOut = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  let totalLatencyMs = 0;

  const known = new Set<string>(ERROR_CODES);

  return {
    begin(): void {
      inFlight += 1;
      if (inFlight > maxInFlight) maxInFlight = inFlight;
    },
    end(): void {
      inFlight = Math.max(0, inFlight - 1);
    },
    noteBytes(direction: Direction, count: number): void {
      if (count <= 0) return;
      if (direction === "in") bytesIn += count;
      else bytesOut += count;
    },
    record(
      kind: "received" | "accepted" | "rejected",
      options: {
        code?: string;
        bytesIn?: number;
        bytesOut?: number;
        latencyMs?: number;
      } = {},
    ): void {
      if (kind === "received") received += 1;
      if (kind === "accepted") accepted += 1;
      if (kind === "rejected") {
        rejected += 1;
        const code = options.code && known.has(options.code) ? options.code : "UPSTREAM_ERROR";
        byCode[code] = (byCode[code] ?? 0) + 1;
        if (code === "DUPLICATE") duplicates += 1;
        if (code === "RATE_LIMITED") rateLimited += 1;
        if (code === "MSG_TOO_LARGE") tooLarge += 1;
        if (code === "RPC_TIMEOUT" || code === "UPSTREAM_ERROR") rpcFailures += 1;
      }
      if (options.bytesIn) bytesIn += options.bytesIn;
      if (options.bytesOut) bytesOut += options.bytesOut;
      if (options.latencyMs) totalLatencyMs += options.latencyMs;
    },
    snapshot(): TelemetrySnapshot {
      return {
        received,
        accepted,
        rejected,
        duplicates,
        rateLimited,
        tooLarge,
        rpcFailures,
        bytesIn,
        bytesOut,
        maxInFlight,
        totalLatencyMs,
        byCode: { ...byCode },
      };
    },
  };
}

export type Telemetry = ReturnType<typeof createTelemetry>;

/** Reject a slow RPC instead of letting a stalled call hold a bridge slot. */
export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  code: ErrorCode = "RPC_TIMEOUT",
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new BridgeError(code, `Operation timed out after ${ms} ms`, { retryable: true })),
      ms,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export interface ChecklistItemInput {
  id: string;
  label: string;
  checked: boolean;
}

export interface SubmissionInput {
  messageId: string;
  platform: Platform;
  items: ChecklistItemInput[];
  note?: string | undefined;
}

export interface NormalizedSubmission {
  messageId: string;
  prompt: string;
  itemCount: number;
  checkedCount: number;
  byteCount: number;
}

function cleanText(value: unknown, maxChars: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxChars);
}

/** Re-validate and normalize a submission into one bounded composer prompt. */
export function normalizeSubmission(input: SubmissionInput): NormalizedSubmission {
  if (!isSafeMessageId(input?.messageId)) {
    throw new BridgeError("INVALID_PAYLOAD", "Invalid message id");
  }
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > MAX_ITEMS) {
    throw new BridgeError("INVALID_PAYLOAD", "Checklist must have 1 to 64 items");
  }
  if (input.platform !== "ios" && input.platform !== "android" && input.platform !== "web") {
    throw new BridgeError("INVALID_PAYLOAD", "Invalid platform");
  }

  const seenItems = new Set<string>();
  const lines: string[] = ["Structured input from HtmlFrame"];
  let checkedCount = 0;

  for (const raw of input.items) {
    if (!raw || typeof raw !== "object") {
      throw new BridgeError("INVALID_PAYLOAD", "Invalid checklist item");
    }
    const id = cleanText(raw.id, MAX_ID_CHARS);
    const label = cleanText(raw.label, MAX_LABEL_CHARS);
    if (!isSafeMessageId(id) || label.length === 0) {
      throw new BridgeError("INVALID_PAYLOAD", "Invalid checklist item");
    }
    if (seenItems.has(id)) {
      throw new BridgeError("INVALID_PAYLOAD", "Duplicate checklist item id");
    }
    seenItems.add(id);
    if (raw.checked === true) checkedCount += 1;
    lines.push(`- [${raw.checked === true ? "x" : " "}] ${label}`);
  }

  const note = cleanText(input.note, MAX_NOTE_CHARS);
  if (note) lines.push("", `Note: ${note}`);

  let prompt = lines.join("\n");
  if (prompt.length > MAX_PROMPT_CHARS) {
    prompt = `${prompt.slice(0, MAX_PROMPT_CHARS - 16)}\n[truncated]`;
  }

  return {
    messageId: input.messageId,
    prompt,
    itemCount: input.items.length,
    checkedCount,
    byteCount: utf8ByteLength(prompt),
  };
}

/** Safe, bounded text for status surfaces and error events. */
export function displayText(value: unknown, maxChars = 200): string {
  const text = typeof value === "string" ? value : "unknown error";
  return cleanText(text, maxChars);
}
