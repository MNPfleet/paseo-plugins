/**
 * Daemon-side normalization and aggregate telemetry for the frame bridge.
 * All errors are structured and carry no user data, agent ids, or payloads.
 */
import type { RpcInput } from "@getpaseo/plugin";
import {
  assertWithinLimit,
  codeOf,
  createTelemetry,
  normalizeSubmission,
  safeErrorMessage,
} from "../shared/bridge-core";
import type { normalizeRpc, statsRpc } from "../shared/bridge";

const telemetry = createTelemetry();

export async function normalize(input: RpcInput<typeof normalizeRpc>) {
  const started = Date.now();
  telemetry.begin();
  telemetry.record("received");
  try {
    const bytesIn = assertWithinLimit(input, "in");
    const result = normalizeSubmission(input);
    telemetry.record("accepted", {
      bytesIn,
      bytesOut: result.byteCount,
      latencyMs: Date.now() - started,
    });
    return result;
  } catch (error: unknown) {
    telemetry.record("rejected", {
      code: codeOf(error),
      latencyMs: Date.now() - started,
    });
    // The RPC layer may surface this text; it is a fixed code and a safe message.
    throw new Error(safeErrorMessage(error));
  } finally {
    telemetry.end();
  }
}

export async function stats(_input: RpcInput<typeof statsRpc>) {
  return telemetry.snapshot();
}
