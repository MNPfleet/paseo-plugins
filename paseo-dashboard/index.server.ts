import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  dashboardHealth,
  dashboardSystemInfo,
  dashboardServices,
  dashboardSystemServices,
  dashboardRestartService,
  dashboardContainers,
  dashboardContainerAction,
  dashboardGpu,
  dashboardOllama,
  dashboardLogs,
  dashboardSchedules,
  dashboardTasks,
  dashboardTaskAdd,
  dashboardTaskDone,
  dashboardToggleSchedule,
  dashboardWorkspaces,
  dashboardAgents,
  dashboardSpeak,
  dashboardAutopilot,
  dashboardPrograms,
  dashboardBrief,
  dashboardControlCenter,
  dashboardComfyuiStats,
  dashboardVpnStatus,
  dashboardVpnSwitch,
  dashboardVpnHistory,
  dashboardWorktreeMap,
} from "./shared/contracts.shared";
import {
  handleDashboardHealth,
  handleDashboardSystemInfo,
  handleDashboardServices,
  handleDashboardSystemServices,
  handleDashboardRestartService,
  handleDashboardContainers,
  handleDashboardContainerAction,
  handleDashboardGpu,
  handleDashboardOllama,
  handleDashboardLogs,
  handleDashboardSchedules,
  handleDashboardTasks,
  handleDashboardTaskAdd,
  handleDashboardTaskDone,
  handleDashboardToggleSchedule,
  handleDashboardWorkspaces,
  handleDashboardAgents,
  handleDashboardSpeak,
  handleDashboardAutopilot,
  handleDashboardPrograms,
  handleDashboardBrief,
  handleDashboardControlCenter,
  handleDashboardComfyuiStats,
  handleDashboardVpnStatus,
  handleDashboardVpnSwitch,
  handleDashboardVpnHistory,
  handleDashboardWorktreeMap,
} from "./server/dashboard.server";

export default function contribute(server: PluginServerContext) {
  server.handle(dashboardHealth, handleDashboardHealth as any);
  server.handle(dashboardSystemInfo, handleDashboardSystemInfo as any);
  server.handle(dashboardServices, handleDashboardServices as any);
  server.handle(dashboardSystemServices, handleDashboardSystemServices as any);
  server.handle(dashboardRestartService, handleDashboardRestartService as any);
  server.handle(dashboardContainers, handleDashboardContainers as any);
  server.handle(dashboardContainerAction, handleDashboardContainerAction as any);
  server.handle(dashboardGpu, handleDashboardGpu as any);
  server.handle(dashboardOllama, handleDashboardOllama as any);
  server.handle(dashboardLogs, handleDashboardLogs as any);
  server.handle(dashboardSchedules, handleDashboardSchedules as any);
  server.handle(dashboardTasks, handleDashboardTasks as any);
  server.handle(dashboardTaskAdd, handleDashboardTaskAdd as any);
  server.handle(dashboardTaskDone, handleDashboardTaskDone as any);
  server.handle(dashboardToggleSchedule, handleDashboardToggleSchedule as any);
  server.handle(dashboardWorkspaces, handleDashboardWorkspaces as any);
  server.handle(dashboardAgents, handleDashboardAgents as any);
  server.handle(dashboardSpeak, handleDashboardSpeak as any);
  server.handle(dashboardAutopilot, handleDashboardAutopilot as any);
  server.handle(dashboardPrograms, handleDashboardPrograms as any);
  server.handle(dashboardBrief, handleDashboardBrief as any);
  server.handle(dashboardControlCenter, handleDashboardControlCenter as any);
  server.handle(dashboardComfyuiStats, handleDashboardComfyuiStats as any);
  server.handle(dashboardVpnStatus, handleDashboardVpnStatus as any);
  server.handle(dashboardVpnSwitch, handleDashboardVpnSwitch as any);
  server.handle(dashboardVpnHistory, handleDashboardVpnHistory as any);
  server.handle(dashboardWorktreeMap, handleDashboardWorktreeMap as any);
  console.log("Plugin ready: paseo-dashboard server");
  return () => {};
}
