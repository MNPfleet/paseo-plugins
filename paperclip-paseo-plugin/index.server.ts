import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  paperclipStatus,
  paperclipDashboard,
  paperclipIssues,
  paperclipIssueDetail,
  paperclipUpdateIssue,
  paperclipAddComment,
  paperclipCreateIssue,
  paperclipAgents,
  paperclipAgentAction,
  paperclipApprovals,
  paperclipResolveApproval,
} from "./shared/paperclip";
import {
  getStatus,
  getDashboard,
  getIssues,
  getIssueDetail,
  updateIssue,
  addComment,
  createIssue,
  getAgents,
  agentAction,
  getApprovals,
  resolveApproval,
} from "./server/paperclip";

export default function contribute(server: PluginServerContext) {
  server.handle(paperclipStatus, getStatus as any);
  server.handle(paperclipDashboard, getDashboard as any);
  server.handle(paperclipIssues, getIssues as any);
  server.handle(paperclipIssueDetail, getIssueDetail as any);
  server.handle(paperclipUpdateIssue, updateIssue as any);
  server.handle(paperclipAddComment, addComment as any);
  server.handle(paperclipCreateIssue, createIssue as any);
  server.handle(paperclipAgents, getAgents as any);
  server.handle(paperclipAgentAction, agentAction as any);
  server.handle(paperclipApprovals, getApprovals as any);
  server.handle(paperclipResolveApproval, resolveApproval as any);
  console.log("Plugin ready: paperclip-paseo-plugin server");
  return () => {};
}
