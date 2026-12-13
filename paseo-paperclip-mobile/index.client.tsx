import type { PluginClientContext } from "@getpaseo/plugin/client";
import { PaperclipSurface } from "./client/paperclip";
import { paperclipConfigGetRpc } from "./shared/paperclip";

export default function contribute(client: PluginClientContext) {
  client.addSurface("paperclip-main", PaperclipSurface);
  client.addSidebarItem({
    id: "paperclip",
    title: "Paperclip",
    icon: "Paperclip",
    surface: "paperclip-main",
  });
  client.addWorkspacePanel({
    id: "paperclip-panel",
    title: "Paperclip",
    icon: "Paperclip",
    context: "workspace",
    Component: PaperclipSurface,
  });
  client.addCommandCenterItem({
    id: "open-paperclip",
    title: "Open Paperclip (relay-encrypted board)",
    icon: "Paperclip",
    keywords: ["paperclip", "board", "task", "issue", "relay", "browser"],
    context: "global",
    onSelect({ openSurface }) {
      openSurface("paperclip-main");
    },
  });
  client.addSlashCommand({
    name: "paperclip",
    description: "Open Paperclip relay board",
    argumentHint: "",
    context: "workspace",
    async onSubmit({ args, rpc, openSurface, openPanel }) {
      const path = (args ?? "").trim().replace(/^\/+/, "");
      if (path) {
        // /paperclip <path> opens the encrypted page directly in the browser.
        try {
          const cfg = await rpc(paperclipConfigGetRpc, {});
          const base = (cfg.apiUrl || "https://192.168.1.157:3443").replace(/\/+$/, "");
          const { openExternal } = await import("./client/web");
          await openExternal(`${base}/${path}`);
          return;
        } catch {
          // fall through to opening the surface
        }
      }
      try {
        openSurface("paperclip-main");
      } catch {
        openPanel("paperclip-panel");
      }
    },
  });
  return () => {};
}
