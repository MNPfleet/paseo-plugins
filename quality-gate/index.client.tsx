import type { PluginClientContext, PluginAgentCommandContext } from "@getpaseo/plugin/client";
import { QualityGatePanel } from "./client/quality";

export default function contribute(client: PluginClientContext): () => void {
  client.addWorkspacePanel({
    id: "quality-gate",
    title: "Quality Gate",
    icon: "ShieldCheck",
    context: "agent",
    locations: ["workspace", "explorer"],
    Component: QualityGatePanel,
  });
  client.addCommandCenterItem({
    id: "open-quality-gate",
    title: "Open Quality Gate",
    icon: "ShieldCheck",
    context: "agent",
    onSelect({ openPanel }: PluginAgentCommandContext): void {
      openPanel("quality-gate");
    },
  });
  return () => {};
}
