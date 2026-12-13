import type { ZodError } from "zod";
import type { ArfErrorCode, ArfErrorPayload } from "../shared/errors";

const RETRYABLE: ReadonlySet<ArfErrorCode> = new Set<ArfErrorCode>([
  "PASEO_CLI_TIMEOUT",
  "PASEO_CLI_FAILED",
  "PASEO_VERSION_UNKNOWN",
  "BACKPRESSURE",
  "BUSY",
  "REGISTRY_LOCK_TIMEOUT",
  "DELIVERY_IN_PROGRESS",
  "HOST_IN_USE",
]);

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

/** Remove control characters and bound the size of text that crosses the RPC boundary. */
export function sanitizeText(value: unknown, max = 500): string {
  const text = typeof value === "string" ? value : String(value ?? "");
  return text.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export class ArfError extends Error {
  readonly code: ArfErrorCode;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ArfErrorCode,
    message: string,
    options: { retryable?: boolean; details?: Record<string, unknown>; cause?: unknown } = {},
  ) {
    super(sanitizeText(message, 500), { cause: options.cause });
    this.name = "ArfError";
    this.code = code;
    this.retryable = options.retryable ?? RETRYABLE.has(code);
    this.details = options.details;
  }

  toPayload(): ArfErrorPayload {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.details ? { details: this.details } : {}),
    };
  }
}

export function toArfError(error: unknown): ArfError {
  if (error instanceof ArfError) return error;
  if (isZodError(error)) {
    const first = error.issues[0];
    const path = first?.path?.join(".") ?? "input";
    return new ArfError("INVALID_INPUT", `${path}: ${first?.message ?? "invalid input"}`);
  }
  return new ArfError("INTERNAL", "Unexpected plugin error", { cause: error });
}

function isZodError(error: unknown): error is ZodError {
  return (
    typeof error === "object" &&
    error !== null &&
    "issues" in error &&
    Array.isArray((error as { issues?: unknown }).issues)
  );
}
