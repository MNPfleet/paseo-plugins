import { defineSettings } from "@getpaseo/plugin";
import { SettingsSchema } from "./protocol";

/**
 * One settings definition shared by the plugin server and the dashboard, so
 * both sides validate the same schema. Host scope: a setting applies to the
 * daemon, not to one device. Values are limits and paths - never secrets.
 */
export const swarmSettingsDefinition = defineSettings({
  id: "autonomous-workspace-swarm",
  scope: "host",
  version: 1,
  schema: SettingsSchema,
});
