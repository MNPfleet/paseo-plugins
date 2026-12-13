import type { PluginClientContext } from "@getpaseo/plugin/client";
import { FleetScreen } from "./client/fleet-screen";
import { FleetSettingsScreen } from "./client/settings-screen";
import { FleetSidebarItem } from "./client/sidebar";

export default function contribute(client: PluginClientContext) {
  client.addScreen({
    id: "fleet",
    title: "Agent Relay Fleet",
    Component: FleetScreen,
  });
  client.addSidebarHeaderItem({
    id: "fleet",
    title: "Agent Relay Fleet",
    Component: FleetSidebarItem,
  });
  client.addSettingsScreen({
    id: "fleet-settings",
    title: "Agent Relay Fleet",
    icon: "Network",
    Component: FleetSettingsScreen,
  });
  return () => {};
}
