import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { PluginClientContext, PluginAgentCommandContext } from "@getpaseo/plugin/client";
import { ProtocolStatusPanel } from "./client/protocol-panel";
import {
  handleProtocolStatus,
  handleBriefChecklist,
  handleProtocolCheck,
} from "./server/enforcement";
import {
  ProtocolStatusRpc,
  BriefChecklistRpc,
  ProtocolCheckRpc,
} from "./shared/protocol.shared";

export function server(s: PluginServerContext): void {
  s.handle(ProtocolStatusRpc, handleProtocolStatus);
  s.handle(BriefChecklistRpc, handleBriefChecklist);
  s.handle(ProtocolCheckRpc, handleProtocolCheck);
}

export function client(c: PluginClientContext): () => void {
  const cleanups: Array<() => void> = [];
  cleanups.push(
    c.addWorkspacePanel({
      id: "playbook-protocol",
      title: "Playbook Protocol",
      icon: "ShieldCheck",
      context: "agent",
      locations: ["workspace", "explorer"],
      Component: ProtocolStatusPanel,
    }),
  );
  cleanups.push(
    c.addCommandCenterItem({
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

// Shim for daemon still expecting single default (<0.8.0 host) — delegates to both
export default function contribute(plugin: unknown): () => void {
  const p = plugin as {
    handle?: (c: unknown, h: unknown) => void;
    addWorkspacePanel?: (c: unknown) => () => void;
    addCommandCenterItem?: (c: unknown) => () => void;
  };
  if (typeof p.handle === "function") {
    p.handle(ProtocolStatusRpc, handleProtocolStatus);
    p.handle(BriefChecklistRpc, handleBriefChecklist);
    p.handle(ProtocolCheckRpc, handleProtocolCheck);
  }
  if (typeof p.addWorkspacePanel === "function") {
    p.addWorkspacePanel({
      id: "playbook-protocol",
      title: "Playbook Protocol",
      icon: "ShieldCheck",
      context: "agent",
      locations: ["workspace", "explorer"],
      Component: ProtocolStatusPanel,
    });
  }
  if (typeof p.addCommandCenterItem === "function") {
    p.addCommandCenterItem({
      id: "open-playbook-protocol",
      title: "Open Playbook Protocol",
      icon: "ShieldCheck",
      context: "agent",
      onSelect({ openPanel }: { openPanel: (id: string) => void }): void {
        openPanel("playbook-protocol");
      },
    });
  }
  return () => {};
}
