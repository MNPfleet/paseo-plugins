import type { PluginClientContext, PluginGlobalCommandContext } from "@getpaseo/plugin/client";
import { DashboardSurface, WorkspacePanel } from "./client/main";
import { contributeHeaderButtons } from "./client/inbox/header-button.tsx";
import { contributeComposerPills } from "./client/inbox/composer-pills.tsx";
import { requestDashboardTab } from "./client/inbox/dashboard-tab.ts";
import { notifyItemsChanged, requestDraft, requestSelection } from "./client/inbox/selection.ts";
import { WorkspaceInboxPanel } from "./client/inbox/workspace-panel.tsx";
import { saveNote, starAgent } from "./shared/inbox-contracts.ts";
import { parseInboxCommand } from "./shared/inbox-support/slash-command.ts";

export default function contribute(client: PluginClientContext) {
  // Surfaces
  client.addSurface("tw-dashboard", DashboardSurface);

  // Sidebar (global)
  client.addSidebarItem({
    id: "tw-dashboard",
    title: "TaskWarrior",
    icon: "ClipboardCheck",
    surface: "tw-dashboard",
  });

  // Workspace panel (per-workspace)
  client.addWorkspacePanel({
    id: "tw-dashboard-panel",
    title: "Tasks",
    icon: "ClipboardCheck",
    context: "workspace",
    Component: WorkspacePanel as any,
  });

  // Command center
  client.addCommandCenterItem({
    id: "open-tw-dashboard",
    title: "Open TaskWarrior Dashboard",
    icon: "ClipboardCheck",
    keywords: ["task", "taskwarrior", "taskchampion", "sync", "board", "kanban", "taskstrider"],
    context: "global",
    onSelect(ctx: PluginGlobalCommandContext) {
      ctx.openSurface("tw-dashboard");
    },
  });

  const removeInbox = contributeInbox(client);

  return () => {
    removeInbox();
  };
}

function contributeInbox(client: PluginClientContext) {
  // Single-UI: the Inbox lives as a tab inside tw-dashboard. Commands open the
  // dashboard and steer it to the inbox tab; selections/drafts ride the queue.
  const openInboxTab = (openSurface: (surface: string) => void) => {
    openSurface("tw-dashboard");
    requestDashboardTab("inbox");
  };
  const inboxRemovers = [
    client.addWorkspacePanel({
      id: "workspace-inbox",
      title: "Inbox",
      icon: "Inbox",
      context: "workspace",
      locations: ["workspace", "explorer"],
      Component: WorkspaceInboxPanel,
    }),
    client.addCommandCenterItem({
      id: "open",
      title: "Inbox",
      icon: "Inbox",
      keywords: ["open"],
      context: "global",
      onSelect: ({ openSurface }) => openInboxTab(openSurface),
    }),
    client.addCommandCenterItem({
      id: "star-agent",
      title: "Add agent to Inbox",
      icon: "Star",
      keywords: ["star", "favorite", "bookmark", "inbox"],
      context: "agent",
      async onSelect({ agent, rpc, openSurface }) {
        const { item } = await rpc(starAgent, { agentId: agent.id });
        requestSelection(item.id);
        openInboxTab(openSurface);
      },
    }),
    client.addCommandCenterItem({
      id: "quick-note",
      title: "New Inbox note",
      icon: "NotebookPen",
      keywords: ["note", "inbox", "capture"],
      context: "workspace",
      onSelect({ workspace, openSurface }) {
        requestDraft({ projectOfWorkspace: workspace.id });
        openInboxTab(openSurface);
      },
    }),
    client.addSlashCommand({
      name: "inbox",
      description: "Add this agent to the Inbox, or save text as a scratch note tagged with this project.",
      argumentHint: "[text]",
      context: "agent",
      async onSubmit({ args, agent, workspace, rpc }) {
        const command = parseInboxCommand(args);
        if (!command.text) {
          await rpc(starAgent, { agentId: agent.id });
        } else {
          await rpc(saveNote, { kind: "scratch", body: command.text, projectOfWorkspace: workspace.id });
        }
        notifyItemsChanged();
      },
    }),
    contributeHeaderButtons(client),
    contributeComposerPills(client),
  ];
  return () => {
    for (const remove of inboxRemovers) remove();
  };
}
