/** Structured error codes. Every code is stable and safe to log. */
export const ErrorCode = {
  INVALID_INPUT: "E_INVALID_INPUT",
  NOT_FOUND: "E_NOT_FOUND",
  CONFLICT: "E_CONFLICT",
  UNAUTHORIZED: "E_UNAUTHORIZED",
  FORBIDDEN_PATH: "E_FORBIDDEN_PATH",
  RATE_LIMITED: "E_RATE_LIMITED",
  BACKPRESSURE: "E_BACKPRESSURE",
  TIMEOUT: "E_TIMEOUT",
  ABORTED: "E_ABORTED",
  LEASE_LOST: "E_LEASE_LOST",
  SEAT_TAKEN: "E_SEAT_TAKEN",
  QUARANTINED: "E_QUARANTINED",
  CORRUPT_STATE: "E_CORRUPT_STATE",
  UPSTREAM: "E_UPSTREAM",
  INTERNAL: "E_INTERNAL",
} as const;
export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];

/**
 * The only error type that crosses to agents. `message` must be written for the
 * agent to act on; it must never contain a secret or raw environment value.
 */
export class SwarmError extends Error {
  readonly code: ErrorCodeValue;
  readonly retryable: boolean;
  readonly details: Record<string, string | number | boolean>;

  constructor(
    code: ErrorCodeValue,
    message: string,
    options: { retryable?: boolean; details?: Record<string, string | number | boolean>; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "SwarmError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.details = options.details ?? {};
  }
}

export interface StructuredError {
  code: ErrorCodeValue;
  message: string;
  retryable: boolean;
  details: Record<string, string | number | boolean>;
}

/** Converts unknown thrown values into a safe, structured shape for tools and logs. */
export function toStructuredError(error: unknown): StructuredError {
  if (error instanceof SwarmError) {
    return { code: error.code, message: error.message, retryable: error.retryable, details: error.details };
  }
  if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
    return { code: ErrorCode.NOT_FOUND, message: "resource not found", retryable: false, details: {} };
  }
  // Never surface a raw message: it may embed paths or secrets.
  return { code: ErrorCode.INTERNAL, message: "internal error", retryable: false, details: {} };
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error as { name?: string })?.name === "AbortError"
  );
}
