import type { PluginServerContext } from "@getpaseo/plugin/server";
import { decryptLink, encryptLink, getLinkConfig } from "./server/link";
import { decryptLinkRpc, encryptLinkRpc, getLinkConfigRpc } from "./shared/link";

export default function contribute(server: PluginServerContext) {
  server.handle(encryptLinkRpc, encryptLink as any);
  server.handle(decryptLinkRpc, decryptLink as any);
  server.handle(getLinkConfigRpc, getLinkConfig as any);
  console.log("Plugin ready: paseo-paperclip-encrypted-link (AES-GCM, http :8787 /p/<token>)");
  return () => {};
}
