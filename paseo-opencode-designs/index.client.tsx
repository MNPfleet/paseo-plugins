import type { PluginClientContext } from "@getpaseo/plugin/client";
import { OpenDesignsPanel } from "./client/od-panel";

export default function contribute(client: PluginClientContext) {
  client.addWorkspacePanel({
    id: "opencode-designs",
    title: "OpenDesigns",
    icon: "FileText",
    context: "workspace",
    locations: ["workspace", "explorer"],
    Component: OpenDesignsPanel,
  });

  client.addCommandCenterItem({
    id: "open-opencode-designs",
    title: "Open OpenDesigns panel",
    icon: "FileText",
    context: "workspace",
    onSelect({ openPanel }) {
      openPanel("opencode-designs");
    },
  });

  return () => {};
}
