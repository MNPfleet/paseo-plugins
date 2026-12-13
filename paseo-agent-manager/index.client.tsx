import type { PluginClientContext } from "@getpaseo/plugin/client";
import { AgentManagerPanel } from "./client/manager-panel";
import { contributeCommandCenter, contributeSlashCommands } from "./client/command-center";

export default function contribute(client: PluginClientContext) {
  // Workspace panel (per-workspace): Agent Manager tree grouped by protocol department
  client.addWorkspacePanel({
    id: "agent-manager",
    title: "Agent Manager",
    icon: "Users",
    context: "workspace",
    locations: ["workspace", "explorer"],
    Component: AgentManagerPanel as any,
  });

  // Command Center: global "Open Agent Manager"
  contributeCommandCenter(client);

  // Slash command: /agent-route <description>
  contributeSlashCommands(client);

  return () => {
    // No client-side resources to clean up beyond what the SDK handles
  };
}
