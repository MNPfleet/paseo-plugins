import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";

export function FleetSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Network"
      active={currentScreen?.screenId === "fleet"}
      onPress={() => openScreen({ screenId: "fleet" })}
    />
  );
}
