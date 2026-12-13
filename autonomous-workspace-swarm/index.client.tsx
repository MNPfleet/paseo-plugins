import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { SwarmScreen } from "./client/swarm-screen";

function SwarmSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return <SidebarRow icon="Network" active={currentScreen?.screenId === "swarm"} onPress={() => openScreen({ screenId: "swarm" })} />;
}

export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: "swarm", title: "Swarm", Component: SwarmScreen });
  client.addSidebarHeaderItem({ id: "swarm", title: "Swarm", Component: SwarmSidebarItem });
  return () => {};
}
