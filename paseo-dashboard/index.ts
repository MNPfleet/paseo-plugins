import type { PluginClientContext, PluginGlobalCommandContext, PluginWorkspaceCommandContext, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { DashboardSurface } from "./client/dashboard";
type _WorkspacePanelCheck = PluginWorkspacePanelProps;
type _WorkspaceCommandCheck = PluginWorkspaceCommandContext;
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
  handleDashboardWorktreeMap,
} from "./server/dashboard.server";

export function server(s: PluginServerContext) {
  s.handle(dashboardHealth, handleDashboardHealth as any);
  s.handle(dashboardSystemInfo, handleDashboardSystemInfo as any);
  s.handle(dashboardServices, handleDashboardServices as any);
  s.handle(dashboardSystemServices, handleDashboardSystemServices as any);
  s.handle(dashboardRestartService, handleDashboardRestartService as any);
  s.handle(dashboardContainers, handleDashboardContainers as any);
  s.handle(dashboardContainerAction, handleDashboardContainerAction as any);
  s.handle(dashboardGpu, handleDashboardGpu as any);
  s.handle(dashboardOllama, handleDashboardOllama as any);
  s.handle(dashboardLogs, handleDashboardLogs as any);
  s.handle(dashboardSchedules, handleDashboardSchedules as any);
  s.handle(dashboardTasks, handleDashboardTasks as any);
  s.handle(dashboardTaskAdd, handleDashboardTaskAdd as any);
  s.handle(dashboardTaskDone, handleDashboardTaskDone as any);
  s.handle(dashboardToggleSchedule, handleDashboardToggleSchedule as any);
  s.handle(dashboardWorkspaces, handleDashboardWorkspaces as any);
  s.handle(dashboardAgents, handleDashboardAgents as any);
  s.handle(dashboardSpeak, handleDashboardSpeak as any);
  s.handle(dashboardAutopilot, handleDashboardAutopilot as any);
  s.handle(dashboardPrograms, handleDashboardPrograms as any);
  s.handle(dashboardBrief, handleDashboardBrief as any);
  s.handle(dashboardControlCenter, handleDashboardControlCenter as any);
  s.handle(dashboardComfyuiStats, handleDashboardComfyuiStats as any);
  s.handle(dashboardWorktreeMap, handleDashboardWorktreeMap as any);
  console.log("Plugin ready: paseo-dashboard server (shim)");
}

export function client(c: PluginClientContext) {
  c.addSurface("dashboard-main", DashboardSurface);
  c.addSidebarItem({ id: "dashboard", title: "Dashboard", icon: "LayoutDashboard", surface: "dashboard-main" });
  c.addWorkspacePanel({ id: "dashboard-panel", title: "Dashboard", icon: "LayoutDashboard", context: "workspace", Component: DashboardSurface });
  c.addCommandCenterItem({
    id: "open-dashboard",
    title: "Open Dashboard",
    icon: "LayoutDashboard",
    keywords: ["dashboard", "health", "system", "monitor", "protocol", "control"],
    context: "global",
    onSelect: (ctx: PluginGlobalCommandContext) => { ctx.openSurface("dashboard-main"); },
  });
}

// Shim for daemon still expecting single default ( <0.8.0 host) — delegates to both
export default function contribute(plugin: any) {
  if (typeof plugin.handle === "function") {
    server(plugin as PluginServerContext);
  }
  if (typeof plugin.addSurface === "function") {
    client(plugin as PluginClientContext);
  }
  console.log("Plugin ready: paseo-dashboard");
  return () => {};
}
