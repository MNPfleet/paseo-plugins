import type { PluginClientContext } from "@getpaseo/plugin/client";
import { PaperclipSurface } from "./client/paperclip";

export default function contribute(client: PluginClientContext) {
  client.addSurface("paperclip-main", PaperclipSurface);
  client.addSidebarItem({
    id: "paperclip",
    title: "Paperclip",
    icon: "ClipboardList",
    surface: "paperclip-main",
  });
  client.addWorkspacePanel({
    id: "paperclip-panel",
    title: "Paperclip",
    icon: "ClipboardList",
    context: "workspace",
    Component: PaperclipSurface as any,
  });
  client.addCommandCenterItem({
    id: "open-paperclip",
    title: "Open Paperclip",
    icon: "ClipboardList",
    keywords: ["paperclip", "board", "tasks", "issues", "agents"],
    context: "global",
    onSelect({ openSurface }) {
      openSurface("paperclip-main");
    },
  });
  client.addSlashCommand({
    name: "paperclip",
    description: "Open the Paperclip board",
    argumentHint: "",
    context: "workspace",
    async onSubmit({ openPanel }) {
      openPanel("paperclip-panel");
    },
  });
  return () => {};
}
