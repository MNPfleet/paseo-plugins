import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { PluginClientContext, PluginAgentCommandContext } from "@getpaseo/plugin/client";
import { QualityGatePanel } from "./client/quality";
import { handleQualityGateStatus } from "./server/quality";
import { QualityGateStatusRpc } from "./shared/quality.shared";

export function server(s: PluginServerContext): void {
  s.handle(QualityGateStatusRpc, handleQualityGateStatus);
}

export function client(c: PluginClientContext): () => void {
  const cleanups: Array<() => void> = [];
  cleanups.push(
    c.addWorkspacePanel({
      id: "quality-gate",
      title: "Quality Gate",
      icon: "ShieldCheck",
      context: "agent",
      locations: ["workspace", "explorer"],
      Component: QualityGatePanel,
    }),
  );
  cleanups.push(
    c.addCommandCenterItem({
      id: "open-quality-gate",
      title: "Open Quality Gate",
      icon: "ShieldCheck",
      context: "agent",
      onSelect({ openPanel }: PluginAgentCommandContext): void {
        openPanel("quality-gate");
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
    p.handle(QualityGateStatusRpc, handleQualityGateStatus);
  }
  if (typeof p.addWorkspacePanel === "function") {
    p.addWorkspacePanel({
      id: "quality-gate",
      title: "Quality Gate",
      icon: "ShieldCheck",
      context: "agent",
      locations: ["workspace", "explorer"],
      Component: QualityGatePanel,
    });
  }
  if (typeof p.addCommandCenterItem === "function") {
    p.addCommandCenterItem({
      id: "open-quality-gate",
      title: "Open Quality Gate",
      icon: "ShieldCheck",
      context: "agent",
      onSelect({ openPanel }: { openPanel: (id: string) => void }): void {
        openPanel("quality-gate");
      },
    });
  }
  return () => {};
}
