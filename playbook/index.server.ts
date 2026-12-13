import type { PluginServerContext } from "@getpaseo/plugin/server";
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

export default function contribute(server: PluginServerContext): () => void {
  server.handle(ProtocolStatusRpc, handleProtocolStatus);
  server.handle(BriefChecklistRpc, handleBriefChecklist);
  server.handle(ProtocolCheckRpc, handleProtocolCheck);
  return () => {};
}

export function server(s: PluginServerContext): void {
  s.handle(ProtocolStatusRpc, handleProtocolStatus);
  s.handle(BriefChecklistRpc, handleBriefChecklist);
  s.handle(ProtocolCheckRpc, handleProtocolCheck);
}
