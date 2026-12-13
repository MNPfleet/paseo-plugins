import { useRpc } from "@getpaseo/plugin/client";
import { useMemo } from "react";
import type { ArfErrorPayload, Envelope } from "../shared/errors";
import { arfRpc } from "../shared/rpcs";

export class FleetClientError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(payload: ArfErrorPayload) {
    super(payload.message);
    this.name = "FleetClientError";
    this.code = payload.code;
    this.retryable = payload.retryable;
    this.details = payload.details;
  }
}

export function unwrap<T>(envelope: Envelope<T>): T {
  if (envelope.ok) return envelope.data;
  throw new FleetClientError(envelope.error);
}

export function errorMessage(error: unknown): string {
  if (error instanceof FleetClientError) return `${error.code}: ${error.message}`;
  if (error instanceof Error) return error.message;
  return String(error);
}

export function errorCode(error: unknown): string | null {
  return error instanceof FleetClientError ? error.code : null;
}

/**
 * Typed RPC surface for the fleet screens. Every call resolves to data or rejects with a
 * `FleetClientError` carrying the stable ARF code.
 */
export function useFleetApi() {
  const runtimeInfoRpc = useRpc(arfRpc.runtimeInfo);
  const snapshotRpc = useRpc(arfRpc.snapshot);
  const seatRegisterRpc = useRpc(arfRpc.seatRegister);
  const seatVerifyRpc = useRpc(arfRpc.seatVerify);
  const seatUpdateRpc = useRpc(arfRpc.seatUpdate);
  const seatRetireRpc = useRpc(arfRpc.seatRetire);
  const seatRemoveRpc = useRpc(arfRpc.seatRemove);
  const hostListRpc = useRpc(arfRpc.hostList);
  const hostApproveRpc = useRpc(arfRpc.hostApprove);
  const hostRevokeRpc = useRpc(arfRpc.hostRevoke);
  const relaySendRpc = useRpc(arfRpc.relaySend);
  const laneDispatchRpc = useRpc(arfRpc.laneDispatch);
  const agentsScanRpc = useRpc(arfRpc.agentsScan);
  const dataPurgeRpc = useRpc(arfRpc.dataPurge);
  const healthRpc = useRpc(arfRpc.health);

  return useMemo(
    () => ({
      runtimeInfo: (host = "local") => runtimeInfoRpc({ host }).then(unwrap),
      snapshot: () => snapshotRpc({}).then(unwrap),
      registerSeat: (input: Parameters<typeof seatRegisterRpc>[0]) =>
        seatRegisterRpc(input).then(unwrap),
      verifySeat: (seatId: string) => seatVerifyRpc({ seatId }).then(unwrap),
      updateSeat: (input: Parameters<typeof seatUpdateRpc>[0]) =>
        seatUpdateRpc(input).then(unwrap),
      retireSeat: (seatId: string, reason?: string) =>
        seatRetireRpc({ seatId, ...(reason ? { reason } : {}) }).then(unwrap),
      removeSeat: (seatId: string) => seatRemoveRpc({ seatId, confirm: true }).then(unwrap),
      listHosts: () => hostListRpc({}).then(unwrap),
      approveHost: (host: string) => hostApproveRpc({ host }).then(unwrap),
      revokeHost: (host: string) => hostRevokeRpc({ host }).then(unwrap),
      relaySend: (input: Parameters<typeof relaySendRpc>[0]) => relaySendRpc(input).then(unwrap),
      laneDispatch: (input: Parameters<typeof laneDispatchRpc>[0]) =>
        laneDispatchRpc(input).then(unwrap),
      scanAgents: (host = "local") => agentsScanRpc({ host }).then(unwrap),
      purgeData: () => dataPurgeRpc({ confirm: "PURGE" }).then(unwrap),
      health: (probeCli = true) => healthRpc({ probeCli }).then(unwrap),
    }),
    [
      runtimeInfoRpc,
      snapshotRpc,
      seatRegisterRpc,
      seatVerifyRpc,
      seatUpdateRpc,
      seatRetireRpc,
      seatRemoveRpc,
      hostListRpc,
      hostApproveRpc,
      hostRevokeRpc,
      relaySendRpc,
      laneDispatchRpc,
      agentsScanRpc,
      dataPurgeRpc,
      healthRpc,
    ],
  );
}

export type FleetApi = ReturnType<typeof useFleetApi>;

/** Generate a client-side idempotency key. Not a secret; uniqueness is what matters. */
export function newIdempotencyKey(): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `ui-${Date.now().toString(36)}-${random}`;
}
