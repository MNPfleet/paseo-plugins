import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const recordList = z.object({
  issues: z.array(z.record(z.string(), z.unknown())).optional(),
  projects: z.array(z.record(z.string(), z.unknown())).optional(),
  goals: z.array(z.record(z.string(), z.unknown())).optional(),
  documents: z.array(z.record(z.string(), z.unknown())).optional(),
  workProducts: z.array(z.record(z.string(), z.unknown())).optional(),
  children: z.array(z.record(z.string(), z.unknown())).optional(),
  attachments: z.array(z.record(z.string(), z.unknown())).optional(),
  comments: z.array(z.record(z.string(), z.unknown())).optional(),
  items: z.array(z.record(z.string(), z.unknown())).optional(),
  data: z.array(z.record(z.string(), z.unknown())).optional(),
});

// Connection — stored on daemon (600), all traffic runs daemon-side so the
// phone only talks Paseo relay (E2E) and never touches Paperclip directly.
export const paperclipConfigGetRpc = defineRpc({
  name: "paperclip.config.get",
  input: z.object({}),
  output: z.object({
    apiUrl: z.string(),
    hasKey: z.boolean(),
    companyId: z.string().nullable(),
    status: z.string(),
    keyPreview: z.string().nullable(),
  }),
});

export const paperclipConfigSetRpc = defineRpc({
  name: "paperclip.config.set",
  input: z.object({
    apiUrl: z.string().min(1).max(200),
    apiKey: z.string().min(1).max(500),
    companyId: z.string().min(1).max(100),
  }),
  output: z.object({ ok: z.boolean(), message: z.string() }),
});

export const paperclipHealthRpc = defineRpc({
  name: "paperclip.health",
  input: z.object({}),
  output: z.object({
    ok: z.boolean(),
    status: z.string(),
    deploymentMode: z.string().nullable(),
    error: z.string().nullable(),
  }),
});

export const paperclipInboxRpc = defineRpc({
  name: "paperclip.inbox",
  input: z.object({ limit: z.number().min(1).max(100).optional() }),
  output: z.object({
    issues: z.array(z.record(z.string(), z.unknown())),
    total: z.number().optional(),
    error: z.string().nullable(),
  }),
});

export const paperclipBoardRpc = defineRpc({
  name: "paperclip.board",
  input: z.object({
    projectId: z.string().optional(),
    limit: z.number().min(1).max(200).optional(),
  }),
  output: z.object({
    issues: z.array(z.record(z.string(), z.unknown())),
    total: z.number().optional(),
    error: z.string().nullable(),
  }),
});

export const paperclipIssueGetRpc = defineRpc({
  name: "paperclip.issue.get",
  input: z.object({ issueId: z.string().min(1) }),
  output: z.object({
    issue: z.record(z.string(), z.unknown()).nullable(),
    error: z.string().nullable(),
  }),
});

export const paperclipHeartbeatContextRpc = defineRpc({
  name: "paperclip.heartbeat-context",
  input: z.object({ issueId: z.string().min(1) }),
  output: z.object({
    context: z.record(z.string(), z.unknown()).nullable(),
    error: z.string().nullable(),
  }),
});

export const paperclipIssueCheckoutRpc = defineRpc({
  name: "paperclip.issue.checkout",
  input: z.object({ issueId: z.string().min(1) }),
  output: z.object({
    ok: z.boolean(),
    issue: z.record(z.string(), z.unknown()).nullable(),
    error: z.string().nullable(),
  }),
});

const statusEnum = z.enum(["backlog", "todo", "in_progress", "in_review", "done", "blocked", "cancelled"]);

export const paperclipIssueUpdateRpc = defineRpc({
  name: "paperclip.issue.update",
  input: z.object({
    issueId: z.string().min(1),
    status: statusEnum.optional(),
    priority: z.enum(["critical", "high", "medium", "low"]).optional(),
    comment: z.string().max(8000).optional(),
    title: z.string().max(200).optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    issue: z.record(z.string(), z.unknown()).nullable(),
    error: z.string().nullable(),
  }),
});

export const paperclipIssueReleaseRpc = defineRpc({
  name: "paperclip.issue.release",
  input: z.object({ issueId: z.string().min(1) }),
  output: z.object({ ok: z.boolean(), error: z.string().nullable() }),
});

export const paperclipIssueCreateRpc = defineRpc({
  name: "paperclip.issue.create",
  input: z.object({
    title: z.string().min(1).max(200),
    description: z.string().max(8000).optional(),
    priority: z.enum(["critical", "high", "medium", "low"]).optional(),
    status: statusEnum.optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    issue: z.record(z.string(), z.unknown()).nullable(),
    error: z.string().nullable(),
  }),
});

export const paperclipCommentAddRpc = defineRpc({
  name: "paperclip.comment.add",
  input: z.object({
    issueId: z.string().min(1),
    body: z.string().min(1).max(8000),
  }),
  output: z.object({
    ok: z.boolean(),
    comment: z.record(z.string(), z.unknown()).nullable(),
    error: z.string().nullable(),
  }),
});

export const paperclipCommentsListRpc = defineRpc({
  name: "paperclip.comments.list",
  input: z.object({ issueId: z.string().min(1) }),
  output: z.object({
    comments: z.array(z.record(z.string(), z.unknown())),
    error: z.string().nullable(),
  }),
});

export const paperclipProjectsListRpc = defineRpc({
  name: "paperclip.projects.list",
  input: z.object({}),
  output: z.object({
    projects: z.array(z.record(z.string(), z.unknown())),
    error: z.string().nullable(),
  }),
});

export const paperclipGoalsListRpc = defineRpc({
  name: "paperclip.goals.list",
  input: z.object({}),
  output: z.object({
    goals: z.array(z.record(z.string(), z.unknown())),
    error: z.string().nullable(),
  }),
});

export const paperclipDocumentsListRpc = defineRpc({
  name: "paperclip.documents.list",
  input: z.object({ issueId: z.string().min(1) }),
  output: z.object({
    documents: z.array(z.record(z.string(), z.unknown())),
    error: z.string().nullable(),
  }),
});

export const paperclipWorkProductsListRpc = defineRpc({
  name: "paperclip.work-products.list",
  input: z.object({ issueId: z.string().min(1) }),
  output: z.object({
    workProducts: z.array(z.record(z.string(), z.unknown())),
    error: z.string().nullable(),
  }),
});

export const paperclipChildrenListRpc = defineRpc({
  name: "paperclip.children.list",
  input: z.object({ issueId: z.string().min(1) }),
  output: z.object({
    children: z.array(z.record(z.string(), z.unknown())),
    error: z.string().nullable(),
  }),
});

export const paperclipAttachmentsListRpc = defineRpc({
  name: "paperclip.attachments.list",
  input: z.object({ issueId: z.string().min(1) }),
  output: z.object({
    attachments: z.array(z.record(z.string(), z.unknown())),
    error: z.string().nullable(),
  }),
});

export const paperclipAgentsMeRpc = defineRpc({
  name: "paperclip.agents.me",
  input: z.object({}),
  output: z.object({
    agent: z.record(z.string(), z.unknown()).nullable(),
    error: z.string().nullable(),
  }),
});

export type RecordList = z.infer<typeof recordList>;
