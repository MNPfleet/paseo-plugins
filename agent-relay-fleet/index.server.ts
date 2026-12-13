import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { Envelope } from "./shared/errors";
import { errorEnvelope, okEnvelope } from "./shared/errors";
import { arfRpc } from "./shared/rpcs";
import { arfSettings } from "./shared/settings";
import { toArfError } from "./server/errors";
import { FleetService } from "./server/service";

async function wrap<T>(operation: () => Promise<T>): Promise<Envelope<T>> {
  try {
    return okEnvelope(await operation());
  } catch (error) {
    return errorEnvelope(toArfError(error).toPayload());
  }
}

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(arfSettings);
  const service = new FleetService(settings);

  server.handle(arfRpc.runtimeInfo, (input) => wrap(() => service.runtimeInfo(input.host)));
  server.handle(arfRpc.snapshot, () => wrap(() => service.snapshot()));

  server.handle(arfRpc.seatRegister, (input) => wrap(() => service.registerSeat(input)));
  server.handle(arfRpc.seatVerify, (input) => wrap(() => service.verifySeat(input.seatId)));
  server.handle(arfRpc.seatUpdate, (input) => wrap(() => service.updateSeat(input)));
  server.handle(arfRpc.seatRetire, (input) =>
    wrap(() => service.retireSeat(input.seatId, input.reason)),
  );
  server.handle(arfRpc.seatRemove, (input) =>
    wrap(() => service.removeSeat(input.seatId, input.confirm)),
  );

  server.handle(arfRpc.hostList, () => wrap(() => service.hostList()));
  server.handle(arfRpc.hostApprove, (input) => wrap(() => service.hostApprove(input.host)));
  server.handle(arfRpc.hostRevoke, (input) => wrap(() => service.hostRevoke(input.host)));

  server.handle(arfRpc.relaySend, (input) => wrap(() => service.relaySend(input)));
  server.handle(arfRpc.laneDispatch, (input) => wrap(() => service.laneDispatch(input)));
  server.handle(arfRpc.agentsScan, (input) => wrap(() => service.scanAgents(input.host)));
  server.handle(arfRpc.dataPurge, (input) => wrap(() => service.purgeData(input.confirm)));
  server.handle(arfRpc.health, (input) => wrap(() => service.health(input.probeCli)));

  return async () => {
    await service.dispose();
  };
}
