import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { ChatScreen } from "./client/chat-screen";

const SCREEN_ID = "chat";

function ChatItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="MessagesSquare"
      active={currentScreen?.screenId === SCREEN_ID}
      onPress={() => openScreen({ screenId: SCREEN_ID })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  client.addScreen({
    id: SCREEN_ID,
    title: "Agent chat + structured input",
    Component: ChatScreen,
  });
  client.addSidebarHeaderItem({
    id: SCREEN_ID,
    title: "Agent chat + structured input",
    Component: ChatItem,
  });
  client.addCommandCenterItem({
    id: "open-agentchat-htmlframe",
    title: "Open agent chat with structured input",
    icon: "MessagesSquare",
    context: "global",
    onSelect({ openScreen }) {
      openScreen({ screenId: SCREEN_ID });
    },
  });
  return () => {};
}
