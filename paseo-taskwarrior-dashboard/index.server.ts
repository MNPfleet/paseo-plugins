import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  listTasks,
  getBoard,
  doneTask,
  addTask,
  updateTask,
  getStats,
  getDashboard,
  getOpenPorts,
  getNetworkStats,
  getSystemHealth,
  getMeasure,
  getAgents,
} from "./shared/contracts.shared";
import {
  handleListTasks,
  handleGetBoard,
  handleDoneTask,
  handleAddTask,
  handleUpdateTask,
  handleGetOpenPorts,
  handleGetNetworkStats,
  handleGetSystemHealth,
  handleGetMeasure,
} from "./server/tw.server";
import { handleGetStats, handleGetDashboard } from "./server/tw.dashboard.ts";

import { createDaemonConnection } from "./server/inbox/daemon.ts";
import { registerHandlers } from "./server/inbox/handlers.ts";
import { createProjectResolver } from "./server/inbox/project-key.ts";
import { InboxStore } from "./server/inbox/store.ts";
import { AgentSnapshotStore } from "./server/agents-store.ts";
import { handleGetAgents } from "./server/agents.ts";
import { inboxFilterSettings } from "./shared/inbox-support/filter-settings.ts";
import {
  laneApprovalsGet,
  laneGraphGet,
  buildGraphSnapshot,
} from "./shared/lane-contracts.ts";
import { readApprovals, readLive } from "./server/lanes-live.ts";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(inboxFilterSettings);
  const inboxStore = new InboxStore();
  const inboxDaemon = createDaemonConnection();
  registerHandlers(server, { store: inboxStore, resolveProject: createProjectResolver(), daemon: inboxDaemon });
  server.handle(listTasks, handleListTasks as any);
  server.handle(getBoard, handleGetBoard as any);
  server.handle(doneTask, handleDoneTask as any);
  server.handle(addTask, handleAddTask as any);
  server.handle(updateTask, handleUpdateTask as any);
  server.handle(getStats, handleGetStats as any);
  server.handle(getDashboard, handleGetDashboard as any);
  server.handle(getOpenPorts, handleGetOpenPorts as any);
  server.handle(getNetworkStats, handleGetNetworkStats as any);
  server.handle(getSystemHealth, handleGetSystemHealth as any);
  server.handle(getMeasure, handleGetMeasure as any);
  server.handle(laneGraphGet, (async () => {
    const live = await readLive();
    return buildGraphSnapshot(live.agents, live.degraded, live.error, live.polledAt);
  }) as any);
  server.handle(laneApprovalsGet, (async () => {
    const snapshot = await readApprovals();
    return {
      approvals: snapshot.approvals,
      degraded: snapshot.degraded,
      error: snapshot.error,
      polledAt: snapshot.polledAt,
    };
  }) as any);
  const agentsStore = new AgentSnapshotStore();
  server.handle(getAgents, ((input: any) =>
    handleGetAgents(input, agentsStore, inboxDaemon)) as any);
  console.log("Plugin ready: paseo-taskwarrior-dashboard server (with inbox, agents, update + ports + network + health)");
  return async () => {
    await inboxDaemon.close();
    inboxStore.close();
    agentsStore.close();
  };
}
