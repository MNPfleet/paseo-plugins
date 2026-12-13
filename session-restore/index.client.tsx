import type { PluginClientContext } from "@getpaseo/plugin/client";
import { RestoreSurface } from "./client/restore";

export default function contribute(client: PluginClientContext) {
  client.addSurface("restore", RestoreSurface);
  client.addSidebarItem({
    id: "restore",
    title: "Restore sessions",
    icon: "History",
    surface: "restore",
  });
  client.addCommandCenterItem({
    id: "restore-sessions",
    title: "Restore closed sessions",
    icon: "History",
    context: "workspace",
    onSelect({ openSurface }) {
      openSurface("restore");
    },
  });
  return () => {};
}
