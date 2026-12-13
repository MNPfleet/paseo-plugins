import type { PluginContext } from "@getpaseo/plugin";
import { MainSurface } from "./main.client";
import {
  getGitStatus,
  getRecentCommits,
  stageFiles,
  unstageFiles,
  createBranch,
} from "./contracts.shared";
import {
  handleGetGitStatus,
  handleGetRecentCommits,
  handleStageFiles,
  handleUnstageFiles,
  handleCreateBranch,
} from "./git.server";

export default function contribute(plugin: PluginContext) {
  plugin.addSurface("main", MainSurface);

  plugin.addSidebarItem({
    id: "git-status",
    title: "Git Status",
    icon: "GitBranch",
    surface: "main",
  });

  plugin.addWorkspacePanel({
    id: "git-status-panel",
    title: "Git Status",
    icon: "GitBranch",
    context: "workspace",
    Component: MainSurface,
  });

  plugin.addCommandCenterItem({
    id: "open-git-status",
    title: "Open Git Status",
    icon: "GitBranch",
    keywords: ["git", "branch", "status", "commit"],
    context: "global",
    onSelect({ openSurface }) {
      openSurface("main");
    },
  });

  plugin.handle(getGitStatus, handleGetGitStatus);
  plugin.handle(getRecentCommits, handleGetRecentCommits);
  plugin.handle(stageFiles, handleStageFiles);
  plugin.handle(unstageFiles, handleUnstageFiles);
  plugin.handle(createBranch, handleCreateBranch);

  return () => {};
}
