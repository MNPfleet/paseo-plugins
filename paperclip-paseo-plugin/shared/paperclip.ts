import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// Connection status — tells the mobile UI whether the daemon can reach Paperclip.
export const paperclipStatus = defineRpc({
  name: "paperclip.status",
  input: z.object({}),
  output: z.object({
    configured: z.boolean(),
    baseUrl: z.string(),
    companyCount: z.number().optional(),
    error: z.string().optional(),
  }),
});

// Board dashboard for a company (or first company when companyId omitted).
export const paperclipDashboard = defineRpc({
  name: "paperclip.dashboard",
  input: z.object({ companyId: z.string().optional() }),
  output: z.object({
    company: z.object({
      id: z.string(),
      name: z.string(),
      issuePrefix: z.string().optional(),
    }),
    stats: z.object({
      agentsActive: z.number().optional(),
      agentsPaused: z.number().optional(),
      open: z.number().optional(),
      inProgress: z.number().optional(),
      blocked: z.number().optional(),
      pendingApprovals: z.number().optional(),
    }),
    raw: z.any().optional(),
  }),
});

// Task / issue list.
export const paperclipIssues = defineRpc({
  name: "paperclip.issues",
  input: z.object({
    companyId: z.string().optional(),
    status: z.string().default("todo,in_progress,blocked"),
    query: z.string().optional(),
    limit: z.number().min(1).max(100).default(30),
  }),
  output: z.object({
    issues: z.array(
      z.object({
        id: z.string(),
        identifier: z.string().optional(),
        title: z.string(),
        status: z.string(),
        priority: z.string().optional(),
        assignee: z.string().optional(),
      }),
    ),
  }),
});

// Single issue + recent comments.
export const paperclipIssueDetail = defineRpc({
  name: "paperclip.issue_detail",
  input: z.object({ issueId: z.string() }),
  output: z.object({
    issue: z.any(),
    comments: z.array(z.any()),
  }),
});

// Update issue status with optional comment.
export const paperclipUpdateIssue = defineRpc({
  name: "paperclip.update_issue",
  input: z.object({
    issueId: z.string(),
    status: z.enum(["backlog", "todo", "in_progress", "in_review", "done", "blocked", "cancelled"]),
    comment: z.string().optional(),
  }),
  output: z.object({ success: z.boolean(), message: z.string().optional() }),
});

// Post a markdown comment.
export const paperclipAddComment = defineRpc({
  name: "paperclip.add_comment",
  input: z.object({ issueId: z.string(), body: z.string().min(1).max(20000) }),
  output: z.object({ success: z.boolean(), message: z.string().optional() }),
});

// Create a new task / issue.
export const paperclipCreateIssue = defineRpc({
  name: "paperclip.create_issue",
  input: z.object({
    companyId: z.string().optional(),
    title: z.string().min(1).max(300),
    description: z.string().max(20000).optional(),
    priority: z.enum(["critical", "high", "medium", "low"]).default("medium"),
  }),
  output: z.object({
    success: z.boolean(),
    id: z.string().optional(),
    identifier: z.string().optional(),
    message: z.string().optional(),
  }),
});

// Agent roster for control actions.
export const paperclipAgents = defineRpc({
  name: "paperclip.agents",
  input: z.object({ companyId: z.string().optional() }),
  output: z.object({
    agents: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        status: z.string(),
        paused: z.boolean().optional(),
      }),
    ),
  }),
});

// Pause / resume / wake an agent.
export const paperclipAgentAction = defineRpc({
  name: "paperclip.agent_action",
  input: z.object({
    agentId: z.string(),
    action: z.enum(["pause", "resume", "wakeup"]),
    reason: z.string().max(500).optional(),
  }),
  output: z.object({ success: z.boolean(), message: z.string().optional() }),
});

// Pending approvals (enriched) + recently decided, pending first.
export const paperclipApprovals = defineRpc({
  name: "paperclip.approvals",
  input: z.object({ companyId: z.string().optional() }),
  output: z.object({
    approvals: z.array(
      z.object({
        id: z.string(),
        type: z.string(),
        title: z.string(),
        status: z.string(),
        description: z.string().optional(),
        meta: z.array(z.string()).optional(),
        requestedBy: z.string().optional(),
        createdAt: z.string().optional(),
        decidedAt: z.string().optional(),
        decidedBy: z.string().optional(),
        decisionNote: z.string().optional(),
        linkedIssues: z.array(
          z.object({
            id: z.string(),
            identifier: z.string().optional(),
            title: z.string(),
            status: z.string(),
          }),
        ).optional(),
        comments: z.array(
          z.object({ author: z.string().optional(), body: z.string() }),
        ).optional(),
      }),
    ),
  }),
});

// Approve or reject an approval.
export const paperclipResolveApproval = defineRpc({
  name: "paperclip.resolve_approval",
  input: z.object({
    approvalId: z.string(),
    decision: z.enum(["approve", "reject"]),
    note: z.string().max(5000).optional(),
  }),
  output: z.object({ success: z.boolean(), message: z.string().optional() }),
});
