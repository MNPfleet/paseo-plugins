import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createOdList, createOdRead, createOdSettings } from "./server/od-artifacts";
import { odListRpc, odReadRpc, odSettingsRpc } from "./shared/od-artifacts";

export default function contribute(server: PluginServerContext) {
  server.handle(odListRpc, createOdList);
  server.handle(odReadRpc, createOdRead);
  server.handle(odSettingsRpc, createOdSettings);
  return () => {};
}
