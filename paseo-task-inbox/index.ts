import type { PluginContext } from "@getpaseo/plugin";
import { MainSurface, WorkspaceInboxPanel } from "./main.client";
import { listTasks, listInbox, doneTask } from "./contracts.shared";
import { handleListTasks, handleListInbox, handleDoneTask } from "./tasks.server";

export default function contribute(plugin: PluginContext) {
  plugin.addSurface("main", MainSurface);

  plugin.addSidebarItem({
    id: "task-inbox",
    title: "Task Inbox",
    icon: "Activity",
    surface: "main",
  });

  plugin.addWorkspacePanel({
    id: "task-inbox-panel",
    title: "Task Inbox",
    icon: "Activity",
    context: "workspace",
    Component: WorkspaceInboxPanel,
  });

  plugin.addCommandCenterItem({
    id: "open-task-inbox",
    title: "Open Task Inbox",
    icon: "Activity",
    keywords: ["tasks", "inbox", "taskwarrior", "company"],
    context: "global",
    onSelect({ openSurface }) {
      openSurface("main");
    },
  });

  plugin.handle(listTasks, handleListTasks);
  plugin.handle(listInbox, handleListInbox);
  plugin.handle(doneTask, handleDoneTask);

  return () => {};
}
