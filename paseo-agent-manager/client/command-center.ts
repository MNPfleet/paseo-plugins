// Command Center + slash command registrations for the agent manager plugin.

import type { PluginClientContext } from "@getpaseo/plugin/client";

export function contributeCommandCenter(client: PluginClientContext) {
  // Global command: open the Agent Manager panel in the current workspace
  client.addCommandCenterItem({
    id: "open-agent-manager",
    title: "Open Agent Manager",
    icon: "Users",
    keywords: ["agent", "manager", "protocol", "department", "loop"],
    context: "workspace",
    onSelect(ctx) {
      ctx.openPanel("agent-manager");
    },
  });
}

export function contributeSlashCommands(client: PluginClientContext) {
  // Agent-context slash command: route a work item to a department
  client.addSlashCommand({
    name: "agent-route",
    description: "Route a work item to a protocol department (insight, forge, studio, atelier, growth, investment).",
    argumentHint: "<description>",
    context: "agent",
    async onSubmit({ args, workspace, rpc }: any) {
      if (!args) {
        await rpc("tw.agent.manager.list", {
          view: "protocol",
          workspaceId: workspace?.id ?? null,
        });
        return;
      }
      await rpc("tw.agent.manager.route", {
        workItem: { description: args },
        workspaceId: workspace?.id ?? null,
      });
    },
  });
}
