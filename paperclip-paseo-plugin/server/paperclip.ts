import type { RpcInput } from "@getpaseo/plugin";

function baseUrl(): string {
  const raw = process.env.PAPERCLIP_API_URL ?? "http://127.0.0.1:3100";
  return raw.replace(/\/+$/, "");
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json", ...extra };
  const key = process.env.PAPERCLIP_API_KEY;
  if (key && key.length > 0) h.Authorization = `Bearer ${key}`;
  return h;
}

async function api(path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${baseUrl()}${path}`, {
    ...init,
    headers: headers((init?.headers as Record<string, string>) ?? {}),
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text };
  }
  if (!res.ok) {
    const msg =
      (body && (body.error ?? body.message)) || `Paperclip API ${res.status} on ${path}`;
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return body;
}

async function firstCompanyId(explicit?: string): Promise<string> {
  if (explicit) return explicit;
  const envCompany = process.env.PAPERCLIP_COMPANY_ID;
  if (envCompany) return envCompany;
  const companies = await api("/api/companies");
  const list = Array.isArray(companies) ? companies : companies?.companies ?? companies?.data ?? [];
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error(
      "No Paperclip companies found. Set PAPERCLIP_COMPANY_ID on the daemon or create a company first.",
    );
  }
  return list[0].id;
}

function assigneeOf(issue: any): string | undefined {
  return (
    issue?.assigneeAgentName ??
    issue?.assignee?.name ??
    issue?.assigneeAgentId ??
    undefined
  );
}

export async function getStatus(_input: RpcInput<typeof import("../shared/paperclip").paperclipStatus>) {
  const url = baseUrl();
  // Board-level /api/companies requires operator auth; agent keys validate via /api/agents/me.
  try {
    const companies = await api("/api/companies");
    const list = Array.isArray(companies) ? companies : companies?.companies ?? [];
    return {
      configured: true,
      baseUrl: url,
      companyCount: Array.isArray(list) ? list.length : undefined,
    };
  } catch (listErr) {
    try {
      const me: any = await api("/api/agents/me");
      if (me?.id) {
        return { configured: true, baseUrl: url, companyCount: 1 };
      }
      throw new Error("Unexpected response from /api/agents/me.");
    } catch {
      const message = listErr instanceof Error ? listErr.message : String(listErr);
      const hint =
        message.includes("Board access required") || message.includes("401") || message.includes("403")
          ? `${message}. Set PAPERCLIP_API_KEY on the daemon machine (Paperclip runs in authenticated mode).`
          : message;
      return { configured: false, baseUrl: url, error: hint };
    }
  }
}

export async function getDashboard(input: { companyId?: string }) {
  const companyId = await firstCompanyId(input.companyId);
  const dashboard = await api(`/api/companies/${companyId}/dashboard`);
  const company = {
    id: dashboard?.company?.id ?? dashboard?.companyId ?? dashboard?.id ?? companyId,
    name: dashboard?.company?.name ?? dashboard?.companyName ?? dashboard?.name ?? "Paperclip",
    issuePrefix: dashboard?.company?.issuePrefix ?? dashboard?.issuePrefix ?? undefined,
  };
  const stats = {
    agentsActive: dashboard?.agents?.active ?? dashboard?.agentsActive ?? undefined,
    agentsPaused: dashboard?.agents?.paused ?? undefined,
    open: dashboard?.tasks?.open ?? dashboard?.open ?? undefined,
    inProgress: dashboard?.tasks?.inProgress ?? undefined,
    blocked: dashboard?.tasks?.blocked ?? undefined,
    pendingApprovals: dashboard?.pendingApprovals ?? undefined,
  };
  return { company, stats, raw: undefined };
}

export async function getIssues(input: {
  companyId?: string;
  status?: string;
  query?: string;
  limit?: number;
}) {
  const companyId = await firstCompanyId(input.companyId);
  const status = input.status ?? "todo,in_progress,blocked";
  let qs = `status=${encodeURIComponent(status)}`;
  if (input.query) qs += `&q=${encodeURIComponent(input.query)}`;
  const list = await api(`/api/companies/${companyId}/issues?${qs}`);
  const arr: any[] = Array.isArray(list) ? list : list?.issues ?? list?.data ?? [];
  const issues = arr.slice(0, input.limit ?? 30).map((i: any) => ({
    id: String(i.id),
    identifier: i.identifier ?? i.issueIdentifier ?? undefined,
    title: String(i.title ?? "(untitled)"),
    status: String(i.status ?? "unknown"),
    priority: i.priority ? String(i.priority) : undefined,
    assignee: assigneeOf(i),
  }));
  return { issues };
}

export async function getIssueDetail(input: { issueId: string }) {
  const issue = await api(`/api/issues/${input.issueId}`);
  let comments: any[] = [];
  try {
    const c = await api(`/api/issues/${input.issueId}/comments?order=asc`);
    comments = Array.isArray(c) ? c : c?.comments ?? c?.data ?? [];
  } catch {
    comments = [];
  }
  return { issue, comments: comments.slice(-20) };
}

export async function updateIssue(input: { issueId: string; status: string; comment?: string }) {
  const body: Record<string, unknown> = { status: input.status };
  if (input.comment) body.comment = input.comment;
  const updated = await api(`/api/issues/${input.issueId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  void updated;
  return { success: true, message: `Moved to ${input.status}.` };
}

export async function addComment(input: { issueId: string; body: string }) {
  await api(`/api/issues/${input.issueId}/comments`, {
    method: "POST",
    body: JSON.stringify({ body: input.body }),
  });
  return { success: true, message: "Comment posted." };
}

export async function createIssue(input: {
  companyId?: string;
  title: string;
  description?: string;
  priority?: string;
}) {
  const companyId = await firstCompanyId(input.companyId);
  const body: Record<string, unknown> = {
    title: input.title,
    priority: input.priority ?? "medium",
  };
  if (input.description) body.description = input.description;
  const created: any = await api(`/api/companies/${companyId}/issues`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  const issue = created?.issue ?? created;
  return {
    success: true,
    id: issue?.id ? String(issue.id) : undefined,
    identifier: issue?.identifier ? String(issue.identifier) : undefined,
    message: issue?.identifier ? `Created ${issue.identifier}.` : "Task created.",
  };
}

export async function getAgents(input: { companyId?: string }) {
  const companyId = await firstCompanyId(input.companyId);
  const list = await api(`/api/companies/${companyId}/agents`);
  const arr: any[] = Array.isArray(list) ? list : list?.agents ?? list?.data ?? [];
  return {
    agents: arr.map((a: any) => ({
      id: String(a.id),
      name: String(a.name ?? a.shortname ?? a.id),
      status: String(a.status ?? (a.paused ? "paused" : "active")),
      paused: a.paused ?? a.status === "paused" ? true : undefined,
    })),
  };
}

export async function agentAction(input: { agentId: string; action: string; reason?: string }) {
  const { agentId, action } = input;
  if (action === "pause") {
    await api(`/api/agents/${agentId}/pause`, { method: "POST", body: JSON.stringify({}) });
    return { success: true, message: "Agent paused." };
  }
  if (action === "resume") {
    await api(`/api/agents/${agentId}/resume`, { method: "POST", body: JSON.stringify({}) });
    return { success: true, message: "Agent resumed." };
  }
  const body: Record<string, unknown> = { source: "on_demand" };
  if (input.reason) body.reason = input.reason;
  await api(`/api/agents/${agentId}/wakeup`, { method: "POST", body: JSON.stringify(body) });
  return { success: true, message: "Wakeup requested." };
}

function approvalTitle(a: any): string {
  const p = a?.payload ?? {};
  if (typeof p.title === "string" && p.title) return p.title;
  if (a?.type === "hire_agent" && typeof p.role === "string" && p.role) {
    return `Hire: ${p.role}`;
  }
  if (typeof a?.title === "string" && a.title) return a.title;
  return `${a?.type ?? "approval"} (no title)`;
}

function approvalDescription(a: any): string | undefined {
  const p = a?.payload ?? {};
  for (const k of ["description", "summary", "body", "detail", "reason"]) {
    if (typeof p[k] === "string" && p[k].trim()) return p[k].trim().slice(0, 1200);
  }
  return undefined;
}

function approvalMeta(a: any): string[] {
  const p = a?.payload ?? {};
  const skip = new Set(["title", "description", "summary", "body", "detail", "reason", "role"]);
  const out: string[] = [];
  for (const [k, v] of Object.entries(p)) {
    if (skip.has(k)) continue;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      const s = `${k}: ${String(v)}`;
      out.push(s.length > 160 ? `${s.slice(0, 160)}…` : s);
    }
  }
  return out.slice(0, 8);
}

function commentAuthor(c: any): string | undefined {
  return (
    c?.authorName ?? c?.author?.name ?? c?.userName ?? c?.agentName ?? undefined
  );
}

function commentBody(c: any): string {
  const b = c?.body ?? c?.text ?? "";
  const s = typeof b === "string" ? b : JSON.stringify(b);
  return s.length > 400 ? `${s.slice(0, 400)}…` : s;
}

export async function getApprovals(input: { companyId?: string }) {
  const companyId = await firstCompanyId(input.companyId);
  const list = await api(`/api/companies/${companyId}/approvals`);
  const arr: any[] = Array.isArray(list) ? list : list?.approvals ?? list?.data ?? [];
  const isPending = (a: any) => {
    const s = String(a.status ?? "").toLowerCase();
    return s === "pending" || s === "open" || s === "awaiting";
  };
  const pending = arr.filter(isPending);
  const decided = arr
    .filter((a) => !isPending(a))
    .sort((x, y) => String(y.decidedAt ?? y.updatedAt ?? "").localeCompare(String(x.decidedAt ?? x.updatedAt ?? "")))
    .slice(0, 5);
  const shown = [...pending, ...decided].slice(0, 30);

  // Resolve agent ids to display names for "requested by".
  let agentNames: Record<string, string> = {};
  try {
    const agents = await api(`/api/companies/${companyId}/agents`);
    const aArr: any[] = Array.isArray(agents) ? agents : agents?.agents ?? agents?.data ?? [];
    for (const a of aArr) {
      agentNames[String(a.id)] = String(a.name ?? a.shortname ?? a.id);
    }
  } catch {
    agentNames = {};
  }

  const enriched = await Promise.all(
    shown.map(async (a: any) => {
      const id = String(a.id);
      let linkedIssues: any[] | undefined;
      try {
        const issues = await api(`/api/approvals/${id}/issues`);
        const iArr: any[] = Array.isArray(issues) ? issues : issues?.issues ?? issues?.data ?? [];
        linkedIssues = iArr.slice(0, 5).map((i: any) => ({
          id: String(i.id),
          identifier: i.identifier ?? i.issueIdentifier ?? undefined,
          title: String(i.title ?? "(untitled)"),
          status: String(i.status ?? "unknown"),
        }));
      } catch {
        linkedIssues = undefined;
      }
      let comments: any[] | undefined;
      try {
        const c = await api(`/api/approvals/${id}/comments?order=asc`);
        const cArr: any[] = Array.isArray(c) ? c : c?.comments ?? c?.data ?? [];
        comments = cArr.slice(-3).map((cm: any) => ({
          author: commentAuthor(cm),
          body: commentBody(cm),
        }));
      } catch {
        comments = undefined;
      }
      const reqAgent = a.requestedByAgentId ? String(a.requestedByAgentId) : undefined;
      return {
        id,
        type: String(a.type ?? "approval"),
        title: approvalTitle(a),
        status: String(a.status ?? "pending"),
        description: approvalDescription(a),
        meta: approvalMeta(a),
        requestedBy: reqAgent
          ? `agent ${agentNames[reqAgent] ?? reqAgent}`
          : a.requestedByUserId
            ? `user ${String(a.requestedByUserId).slice(0, 8)}…`
            : undefined,
        createdAt: a.createdAt ? String(a.createdAt) : undefined,
        decidedAt: a.decidedAt ? String(a.decidedAt) : undefined,
        decidedBy: a.decidedByUserId ? `user ${String(a.decidedByUserId).slice(0, 8)}…` : undefined,
        decisionNote: typeof a.decisionNote === "string" && a.decisionNote ? a.decisionNote.slice(0, 500) : undefined,
        linkedIssues,
        comments,
      };
    }),
  );
  return { approvals: enriched };
}

export async function resolveApproval(input: { approvalId: string; decision: string; note?: string }) {
  const body: Record<string, unknown> = {};
  if (input.note) body.decisionNote = input.note;
  const route = input.decision === "approve" ? "approve" : "reject";
  try {
    await api(`/api/approvals/${input.approvalId}/${route}`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Approving/rejecting is board-only: an agent API key always gets 403 here.
    if (msg.includes("Board access required") || msg.includes("Board authentication required")) {
      throw new Error(
        "Board access required: approving needs a BOARD API key, but the daemon has an agent key. " +
          "Create one in the Paperclip web UI (board user → API keys, e.g. name 'paseo-mobile-board'), " +
          "put it in ~/.config/paseo/env as PAPERCLIP_API_KEY, and restart the Paseo daemon.",
      );
    }
    throw e;
  }
  return { success: true, message: input.decision === "approve" ? "Approved." : "Rejected." };
}
