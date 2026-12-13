import type { PluginServerContext } from "@getpaseo/plugin/server";
import { handleQualityGateStatus } from "./server/quality";
import { QualityGateStatusRpc } from "./shared/quality.shared";

export default function contribute(server: PluginServerContext): () => void {
  server.handle(QualityGateStatusRpc, handleQualityGateStatus);
  return () => {};
}
