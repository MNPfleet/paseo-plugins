import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  handleAgentsMe,
  handleAttachmentsList,
  handleBoard,
  handleCheckout,
  handleChildrenList,
  handleCommentAdd,
  handleCommentsList,
  handleConfigGet,
  handleConfigSet,
  handleDocumentsList,
  handleGoalsList,
  handleHealth,
  handleHeartbeatContext,
  handleInbox,
  handleIssueCreate,
  handleIssueGet,
  handleIssueRelease,
  handleIssueUpdate,
  handleProjectsList,
  handleWorkProductsList,
} from "./server/paperclip";
import {
  paperclipAgentsMeRpc,
  paperclipAttachmentsListRpc,
  paperclipBoardRpc,
  paperclipChildrenListRpc,
  paperclipCommentAddRpc,
  paperclipCommentsListRpc,
  paperclipConfigGetRpc,
  paperclipConfigSetRpc,
  paperclipDocumentsListRpc,
  paperclipGoalsListRpc,
  paperclipHealthRpc,
  paperclipHeartbeatContextRpc,
  paperclipInboxRpc,
  paperclipIssueCheckoutRpc,
  paperclipIssueCreateRpc,
  paperclipIssueGetRpc,
  paperclipIssueReleaseRpc,
  paperclipIssueUpdateRpc,
  paperclipProjectsListRpc,
  paperclipWorkProductsListRpc,
} from "./shared/paperclip";

export default function contribute(server: PluginServerContext) {
  server.handle(paperclipConfigGetRpc, handleConfigGet as never);
  server.handle(paperclipConfigSetRpc, handleConfigSet as never);
  server.handle(paperclipHealthRpc, handleHealth as never);
  server.handle(paperclipInboxRpc, handleInbox as never);
  server.handle(paperclipBoardRpc, handleBoard as never);
  server.handle(paperclipIssueGetRpc, handleIssueGet as never);
  server.handle(paperclipHeartbeatContextRpc, handleHeartbeatContext as never);
  server.handle(paperclipIssueCheckoutRpc, handleCheckout as never);
  server.handle(paperclipIssueUpdateRpc, handleIssueUpdate as never);
  server.handle(paperclipIssueReleaseRpc, handleIssueRelease as never);
  server.handle(paperclipIssueCreateRpc, handleIssueCreate as never);
  server.handle(paperclipCommentAddRpc, handleCommentAdd as never);
  server.handle(paperclipCommentsListRpc, handleCommentsList as never);
  server.handle(paperclipProjectsListRpc, handleProjectsList as never);
  server.handle(paperclipGoalsListRpc, handleGoalsList as never);
  server.handle(paperclipDocumentsListRpc, handleDocumentsList as never);
  server.handle(paperclipWorkProductsListRpc, handleWorkProductsList as never);
  server.handle(paperclipChildrenListRpc, handleChildrenList as never);
  server.handle(paperclipAttachmentsListRpc, handleAttachmentsList as never);
  server.handle(paperclipAgentsMeRpc, handleAgentsMe as never);
  console.log("[paperclip-mobile] server RPCs registered — relay-encrypted daemon proxy, no lattice");
  return () => {};
}
