import type { PluginClientContext } from "@getpaseo/plugin/client";
import { AgentBoardSurface, NotesPanel } from "./client/main";

export default function contribute(client: PluginClientContext) {
  client.addSurface("agent-board", AgentBoardSurface);
  client.addSidebarItem({
    id: "agent-board",
    title: "Agent board",
    icon: "PanelsTopLeft",
    surface: "agent-board",
  });
  client.addWorkspacePanel({
    id: "notes",
    title: "Workspace notes",
    icon: "ListPlus",
    context: "workspace",
    Component: NotesPanel,
  });
  client.addCommandCenterItem({
    id: "open-agent-board",
    title: "Open agent board",
    icon: "PanelsTopLeft",
    context: "global",
    onSelect: ({ openSurface }) => openSurface("agent-board"),
  });
  client.addCommandCenterItem({
    id: "open-notes",
    title: "Open workspace notes",
    icon: "ListPlus",
    context: "workspace",
    onSelect: ({ openPanel }) => openPanel("notes"),
  });
  return () => {};
}
