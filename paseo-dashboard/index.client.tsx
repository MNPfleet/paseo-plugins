import type { PluginClientContext, PluginGlobalCommandContext, PluginWorkspaceCommandContext, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { DashboardSurface } from "./client/dashboard";
import { registerHostPlayAudio } from "./client/playback";
// Ensure explicit client types are imported for 0.8 migration (useRpc/PluginWorkspacePanelProps etc. live in @getpaseo/plugin/client)
type _WorkspacePanelCheck = PluginWorkspacePanelProps;
type _WorkspaceCommandCheck = PluginWorkspaceCommandContext;

export default function contribute(client: PluginClientContext) {
  // Surfaces only get theme/host/layout props; bridge host audio playback for them.
  registerHostPlayAudio((source) => client.playAudio(source));
  client.addSurface("dashboard-main", DashboardSurface);
  client.addSidebarItem({ id: "dashboard", title: "Dashboard", icon: "LayoutDashboard", surface: "dashboard-main" });
  client.addWorkspacePanel({ id: "dashboard-panel", title: "Dashboard", icon: "LayoutDashboard", context: "workspace", Component: DashboardSurface });
  client.addCommandCenterItem({
    id: "open-dashboard",
    title: "Open Dashboard",
    icon: "LayoutDashboard",
    keywords: ["dashboard", "health", "system", "monitor", "protocol", "control"],
    context: "global",
    onSelect: (ctx: PluginGlobalCommandContext) => { ctx.openSurface("dashboard-main"); },
  });
  return () => {};
}
