import type { PluginClientContext, PluginAgentCommandContext } from "@getpaseo/plugin/client";
import { ProtocolStatusPanel } from "./client/protocol-panel";

export default function contribute(client: PluginClientContext): () => void {
  const cleanups: Array<() => void> = [];

  cleanups.push(
    client.addWorkspacePanel({
      id: "playbook-protocol",
      title: "Playbook Protocol",
      icon: "ShieldCheck",
      context: "agent",
      locations: ["workspace", "explorer"],
      Component: ProtocolStatusPanel,
    }),
  );

  cleanups.push(
    client.addCommandCenterItem({
      id: "open-playbook-protocol",
      title: "Open Playbook Protocol",
      icon: "ShieldCheck",
      context: "agent",
      onSelect({ openPanel }: PluginAgentCommandContext): void {
        openPanel("playbook-protocol");
      },
    }),
  );

  return () => {
    for (const fn of cleanups) {
      try {
        fn();
      } catch (_e) {
        // ignore cleanup errors
      }
    }
  };
}
