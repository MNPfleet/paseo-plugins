import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  handleWgStatus,
  handleWgRotate,
  handleWgSwitch,
  handleWgProfiles,
  handleWgResumeAgents,
  handleWgAgentStatus,
  handleWgGenerateKeys,
  handleWgAddProfile,
  handleWgRemoveProfile,
  handleWgProfileConfig,
  handleWgDeployHost,
} from "./server/wg";
import {
  wgStatus,
  wgRotate,
  wgSwitch,
  wgProfiles,
  wgResumeAgents,
  wgAgentStatus,
  wgGenerateKeys,
  wgAddProfile,
  wgRemoveProfile,
  wgProfileConfig,
  wgDeployHost,
} from "./shared/wg-contracts";

export default function contribute(server: PluginServerContext) {
  server.handle(wgStatus, handleWgStatus);
  server.handle(wgRotate, handleWgRotate);
  server.handle(wgSwitch, handleWgSwitch);
  server.handle(wgProfiles, handleWgProfiles);
  server.handle(wgResumeAgents, handleWgResumeAgents);
  server.handle(wgAgentStatus, handleWgAgentStatus);
  server.handle(wgGenerateKeys, handleWgGenerateKeys);
  server.handle(wgAddProfile, handleWgAddProfile);
  server.handle(wgRemoveProfile, handleWgRemoveProfile);
  server.handle(wgProfileConfig, handleWgProfileConfig);
  server.handle(wgDeployHost, handleWgDeployHost);

  console.log("Plugin ready: paseo-wg server (WireGuard status, rotate, switch, profiles, resume-agents, keys, add-profile, remove-profile, deploy-host)");
  return async () => {
    // No persistent resources to clean up
  };
}
