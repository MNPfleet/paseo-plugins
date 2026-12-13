import type { PluginClientContext } from "@getpaseo/plugin/client";
import { LinkSurface } from "./client/link";

export default function contribute(client: PluginClientContext) {
  client.addSurface("paperclip-link", LinkSurface);
  client.addSidebarItem({
    id: "paperclip-link",
    title: "Paperclip Link",
    icon: "Link",
    surface: "paperclip-link",
  });
  return () => {};
}
