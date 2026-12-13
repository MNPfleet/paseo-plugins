import type { PluginServerContext } from "@getpaseo/plugin/server";
import { modelGateStatus, modelGateResolve, modelGateHealth } from './shared/model-gate.js';
import { getStatus, resolveType, health } from './server/model-gate.js';
import { registerGateProvider } from './server/provider.js';
import { interceptAgentCreate } from './server/intercept.js';
import { recordTurn } from './server/heartbeat.js';

export default function contribute(server: PluginServerContext) {
  registerGateProvider(server);

  server.before("agent.create", interceptAgentCreate);

  server.on("agent.turn_ended", ({ agent, outcome }) => {
    recordTurn(agent, outcome);
  });

  server.on("agent.created", () => {
    // bookkeeping hook placeholder; resolution already counted in intercept
  });

  server.handle(modelGateStatus, getStatus as any);
  server.handle(modelGateResolve, resolveType as any);
  server.handle(modelGateHealth, health as any);

  console.log("Plugin ready: model-gate");
  return () => {};
}