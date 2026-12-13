import type { PluginServerContext } from "@getpaseo/plugin/server";
import { startSwarmRuntime } from "./server/runtime";

/**
 * Server contribution entry point.
 *
 * Registers settings, lifecycle hooks, agent tools and dashboard RPCs, then
 * returns the cleanup Paseo calls on disable, reload or daemon shutdown.
 */
export default function contribute(server: PluginServerContext) {
  const runtime = startSwarmRuntime(server);
  return () => runtime.dispose();
}
