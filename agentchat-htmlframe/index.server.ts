import type { PluginServerContext } from "@getpaseo/plugin/server";
import { normalize, stats } from "./server/bridge";
import { normalizeRpc, statsRpc } from "./shared/bridge";

export default function contribute(server: PluginServerContext) {
  server.handle(normalizeRpc, normalize);
  server.handle(statsRpc, stats);
  // Fixed text only: plugin logs must never contain user payloads.
  console.log("agentchat-htmlframe: bridge handlers registered");
  return () => {};
}
