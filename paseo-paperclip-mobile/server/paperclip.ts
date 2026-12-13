import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { RpcInput } from "@getpaseo/plugin";
import type {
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
} from "../shared/paperclip";

const CONFIG_DIR = join(homedir(), ".config", "paseo-plugins");
const CONFIG_PATH = join(CONFIG_DIR, "paperclip-mobile.json");

type StoredConfig = { apiUrl: string; apiKey: string; companyId: string };

function normalizeUrl(raw: string): string {
  let u = raw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  return u;
}

async function loadConfig(): Promise<StoredConfig | null> {
  try {
    const raw = await fs.readFile(CONFIG_PATH, "utf-8");
    const parsed = JSON.parse(raw) as Partial<StoredConfig>;
    if (parsed.apiUrl && parsed.apiKey && parsed.companyId) {
      return { apiUrl: normalizeUrl(parsed.apiUrl), apiKey: parsed.apiKey, companyId: parsed.companyId };
    }
    return null;
  } catch {
    return null;
  }
}

function envFallback(): StoredConfig | null {
  const apiUrl = process.env.PAPERCLIP_API_URL;
  const apiKey = process.env.PAPERCLIP_API_KEY;
  const companyId = process.env.PAPERCLIP_COMPANY_ID;
  if (apiUrl && apiKey && companyId) return { apiUrl: normalizeUrl(apiUrl), apiKey, companyId };
  return null;
}

async function effective(): Promise<StoredConfig | null> {
  return (await loadConfig()) ?? envFallback();
}

function headers(apiKey: string, runId?: string): Record<string, string> {
  const h: Record<string, string> = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" };
  if (runId) h["X-Paperclip-Run-Id"] = runId;
  return h;
}

async function fetchJson(url: string, init: RequestInit) {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { ok: res.ok, status: res.status, body, text };
}

function extractList(body: unknown): Record<string, unknown>[] {
  if (Array.isArray(body)) return body as Record<string, unknown>[];
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    for (const k of ["issues", "projects", "goals", "documents", "workProducts", "children", "attachments", "comments", "items", "data", "results"]) {
      if (Array.isArray(b[k])) return b[k] as Record<string, unknown>[];
    }
  }
  return [];
}

const NOT_CONFIGURED = "Not configured — open Settings tab and save API URL, key, company.";

export async function handleConfigGet(_input: RpcInput<typeof paperclipConfigGetRpc>) {
  const cfg = (await loadConfig()) ?? envFallback();
  if (!cfg) {
    return { apiUrl: "https://192.168.1.157:3443", hasKey: false, companyId: null, status: `not_configured: ${NOT_CONFIGURED}`, keyPreview: null };
  }
  let status = "configured — traffic runs daemon-side over Paseo relay (E2E)";
  try {
    const r = await fetch(`${cfg.apiUrl}/api/health`);
    if (!r.ok) status = `configured but Paperclip health failed: ${r.status}`;
  } catch (e) {
    status = `configured but Paperclip unreachable from daemon: ${String(e).slice(0, 160)}`;
  }
  return { apiUrl: cfg.apiUrl, hasKey: !!cfg.apiKey, companyId: cfg.companyId, status, keyPreview: cfg.apiKey ? `${cfg.apiKey.slice(0, 6)}…${cfg.apiKey.slice(-4)}` : null };
}

export async function handleConfigSet({ apiUrl, apiKey, companyId }: RpcInput<typeof paperclipConfigSetRpc>) {
  const url = normalizeUrl(apiUrl);
  try {
    new URL(url);
  } catch {
    return { ok: false, message: "URL did not parse. Use http://192.168.1.157:3100 or http://127.0.0.1:3100" };
  }
  try {
    const r = await fetch(`${url}/api/agents/me`, { headers: headers(apiKey) });
    if (!r.ok) {
      const txt = await r.text();
      return { ok: false, message: `Paperclip auth failed (${r.status}): ${txt.slice(0, 200)}` };
    }
  } catch (e) {
    return { ok: false, message: `Cannot reach Paperclip at ${url}: ${String(e).slice(0, 200)}` };
  }
  await fs.mkdir(CONFIG_DIR, { recursive: true });
  await fs.writeFile(CONFIG_PATH, JSON.stringify({ apiUrl: url, apiKey, companyId }, null, 2), "utf-8");
  try {
    await fs.chmod(CONFIG_PATH, 0o600);
  } catch {
    // non-posix — ignore
  }
  console.log(`[paperclip-mobile] config saved to ${CONFIG_PATH} for ${url}`);
  return { ok: true, message: "Saved — board traffic stays on the encrypted relay path" };
}

export async function handleHealth(_input: RpcInput<typeof paperclipHealthRpc>) {
  const cfg = await effective();
  if (!cfg) return { ok: false, status: "not_configured", deploymentMode: null, error: NOT_CONFIGURED };
  try {
    // Probe via loopback HTTP (same service the TLS proxy fronts), so the
    // daemon never has to trust the self-signed LAN cert.
    const r = await fetchJson("http://127.0.0.1:3100/api/health", { method: "GET" });
    if (!r.ok) return { ok: false, status: `http_${r.status}`, deploymentMode: null, error: r.text.slice(0, 300) };
    const body = r.body as Record<string, unknown>;
    return { ok: true, status: String(body.status ?? "ok"), deploymentMode: (body.deploymentMode as string) ?? null, error: null };
  } catch (e) {
    return { ok: false, status: "fetch_failed", deploymentMode: null, error: String(e).slice(0, 300) };
  }
}

export async function handleInbox(input: RpcInput<typeof paperclipInboxRpc>) {
  const cfg = await effective();
  if (!cfg) return { issues: [], error: NOT_CONFIGURED };
  try {
    const r = await fetchJson(`${cfg.apiUrl}/api/agents/me/inbox-lite`, { headers: headers(cfg.apiKey) });
    if (!r.ok) return { issues: [], error: `inbox-lite ${r.status}: ${r.text.slice(0, 300)}` };
    let issues = extractList(r.body);
    const limit = input.limit ?? 40;
    if (issues.length > limit) issues = issues.slice(0, limit);
    return { issues, total: issues.length, error: null };
  } catch (e) {
    return { issues: [], error: String(e).slice(0, 300) };
  }
}

export async function handleBoard(input: RpcInput<typeof paperclipBoardRpc>) {
  const cfg = await effective();
  if (!cfg) return { issues: [], error: NOT_CONFIGURED };
  try {
    const r = await fetchJson(`${cfg.apiUrl}/api/companies/${cfg.companyId}/issues?view=compact`, { headers: headers(cfg.apiKey) });
    if (!r.ok) return { issues: [], error: `board ${r.status}: ${r.text.slice(0, 300)}` };
    let issues = extractList(r.body);
    if (input.projectId) issues = issues.filter((x) => String((x as { projectId?: unknown }).projectId ?? "") === input.projectId);
    const limit = input.limit ?? 200;
    if (issues.length > limit) issues = issues.slice(0, limit);
    return { issues, total: issues.length, error: null };
  } catch (e) {
    return { issues: [], error: String(e).slice(0, 300) };
  }
}

export async function handleIssueGet({ issueId }: RpcInput<typeof paperclipIssueGetRpc>) {
  const cfg = await effective();
  if (!cfg) return { issue: null, error: NOT_CONFIGURED };
  try {
    const r = await fetchJson(`${cfg.apiUrl}/api/issues/${issueId}`, { headers: headers(cfg.apiKey) });
    if (!r.ok) return { issue: null, error: `${r.status}: ${r.text.slice(0, 300)}` };
    return { issue: r.body as Record<string, unknown>, error: null };
  } catch (e) {
    return { issue: null, error: String(e).slice(0, 300) };
  }
}

export async function handleHeartbeatContext({ issueId }: RpcInput<typeof paperclipHeartbeatContextRpc>) {
  const cfg = await effective();
  if (!cfg) return { context: null, error: NOT_CONFIGURED };
  try {
    const r = await fetchJson(`${cfg.apiUrl}/api/issues/${issueId}/heartbeat-context`, { headers: headers(cfg.apiKey) });
    if (!r.ok) return { context: null, error: `${r.status}: ${r.text.slice(0, 300)}` };
    return { context: r.body as Record<string, unknown>, error: null };
  } catch (e) {
    return { context: null, error: String(e).slice(0, 300) };
  }
}

export async function handleCheckout({ issueId }: RpcInput<typeof paperclipIssueCheckoutRpc>) {
  const cfg = await effective();
  if (!cfg) return { ok: false, issue: null, error: NOT_CONFIGURED };
  try {
    const me = await fetchJson(`${cfg.apiUrl}/api/agents/me`, { headers: headers(cfg.apiKey) });
    if (!me.ok) return { ok: false, issue: null, error: `agents/me ${me.status}: ${me.text.slice(0, 200)}` };
    const agentId = (me.body as { id: string }).id;
    const runId = `paseo-mobile-${Date.now().toString(36)}`;
    const r = await fetchJson(`${cfg.apiUrl}/api/issues/${issueId}/checkout`, {
      method: "POST",
      headers: headers(cfg.apiKey, runId),
      body: JSON.stringify({ agentId, expectedStatuses: ["todo", "backlog", "blocked", "in_review"] }),
    });
    if (!r.ok) return { ok: false, issue: null, error: `${r.status}: ${r.text.slice(0, 400)}` };
    return { ok: true, issue: r.body as Record<string, unknown>, error: null };
  } catch (e) {
    return { ok: false, issue: null, error: String(e).slice(0, 300) };
  }
}

export async function handleIssueUpdate({ issueId, status, priority, comment, title }: RpcInput<typeof paperclipIssueUpdateRpc>) {
  const cfg = await effective();
  if (!cfg) return { ok: false, issue: null, error: NOT_CONFIGURED };
  try {
    const runId = `paseo-mobile-${Date.now().toString(36)}`;
    const payload: Record<string, unknown> = {};
    if (status) payload.status = status;
    if (priority) payload.priority = priority;
    if (title) payload.title = title;
    if (comment) payload.comment = comment;
    const r = await fetchJson(`${cfg.apiUrl}/api/issues/${issueId}`, {
      method: "PATCH",
      headers: headers(cfg.apiKey, runId),
      body: JSON.stringify(payload),
    });
    if (!r.ok) return { ok: false, issue: null, error: `${r.status}: ${r.text.slice(0, 400)}` };
    if (!r.body || (typeof r.body === "object" && Object.keys(r.body as object).length === 0 && r.text.trim() === "")) {
      return { ok: false, issue: null, error: "Empty response — write may have failed" };
    }
    return { ok: true, issue: r.body as Record<string, unknown>, error: null };
  } catch (e) {
    return { ok: false, issue: null, error: String(e).slice(0, 300) };
  }
}

export async function handleIssueRelease({ issueId }: RpcInput<typeof paperclipIssueReleaseRpc>) {
  const cfg = await effective();
  if (!cfg) return { ok: false, error: NOT_CONFIGURED };
  try {
    const runId = `paseo-mobile-${Date.now().toString(36)}`;
    const r = await fetchJson(`${cfg.apiUrl}/api/issues/${issueId}/release`, {
      method: "POST",
      headers: headers(cfg.apiKey, runId),
      body: JSON.stringify({}),
    });
    if (!r.ok) return { ok: false, error: `${r.status}: ${r.text.slice(0, 300)}` };
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 300) };
  }
}

export async function handleIssueCreate({ title, description, priority, status }: RpcInput<typeof paperclipIssueCreateRpc>) {
  const cfg = await effective();
  if (!cfg) return { ok: false, issue: null, error: NOT_CONFIGURED };
  try {
    const runId = `paseo-mobile-${Date.now().toString(36)}`;
    const r = await fetchJson(`${cfg.apiUrl}/api/companies/${cfg.companyId}/issues`, {
      method: "POST",
      headers: headers(cfg.apiKey, runId),
      body: JSON.stringify({ title, description, priority, status: status ?? "todo" }),
    });
    if (!r.ok) return { ok: false, issue: null, error: `${r.status}: ${r.text.slice(0, 400)}` };
    return { ok: true, issue: r.body as Record<string, unknown>, error: null };
  } catch (e) {
    return { ok: false, issue: null, error: String(e).slice(0, 300) };
  }
}

export async function handleCommentAdd({ issueId, body }: RpcInput<typeof paperclipCommentAddRpc>) {
  const cfg = await effective();
  if (!cfg) return { ok: false, comment: null, error: NOT_CONFIGURED };
  try {
    const runId = `paseo-mobile-${Date.now().toString(36)}`;
    const r = await fetchJson(`${cfg.apiUrl}/api/issues/${issueId}/comments`, {
      method: "POST",
      headers: headers(cfg.apiKey, runId),
      body: JSON.stringify({ body }),
    });
    if (!r.ok) return { ok: false, comment: null, error: `${r.status}: ${r.text.slice(0, 400)}` };
    return { ok: true, comment: r.body as Record<string, unknown>, error: null };
  } catch (e) {
    return { ok: false, comment: null, error: String(e).slice(0, 300) };
  }
}

export async function handleCommentsList({ issueId }: RpcInput<typeof paperclipCommentsListRpc>) {
  const cfg = await effective();
  if (!cfg) return { comments: [], error: NOT_CONFIGURED };
  try {
    const r = await fetchJson(`${cfg.apiUrl}/api/issues/${issueId}/comments?order=asc`, { headers: headers(cfg.apiKey) });
    if (!r.ok) return { comments: [], error: `${r.status}: ${r.text.slice(0, 300)}` };
    return { comments: extractList(r.body), error: null };
  } catch (e) {
    return { comments: [], error: String(e).slice(0, 300) };
  }
}

async function subList(issueId: string, suffix: string) {
  const cfg = await effective();
  if (!cfg) return { items: [], error: NOT_CONFIGURED };
  try {
    const r = await fetchJson(`${cfg.apiUrl}/api/issues/${issueId}/${suffix}`, { headers: headers(cfg.apiKey) });
    if (!r.ok) return { items: [], error: `${r.status}: ${r.text.slice(0, 300)}` };
    return { items: extractList(r.body), error: null };
  } catch (e) {
    return { items: [], error: String(e).slice(0, 300) };
  }
}

export async function handleProjectsList(_input: RpcInput<typeof paperclipProjectsListRpc>) {
  const cfg = await effective();
  if (!cfg) return { projects: [], error: NOT_CONFIGURED };
  try {
    const r = await fetchJson(`${cfg.apiUrl}/api/companies/${cfg.companyId}/projects`, { headers: headers(cfg.apiKey) });
    if (!r.ok) return { projects: [], error: `${r.status}: ${r.text.slice(0, 300)}` };
    return { projects: extractList(r.body), error: null };
  } catch (e) {
    return { projects: [], error: String(e).slice(0, 300) };
  }
}

export async function handleGoalsList(_input: RpcInput<typeof paperclipGoalsListRpc>) {
  const cfg = await effective();
  if (!cfg) return { goals: [], error: NOT_CONFIGURED };
  try {
    const r = await fetchJson(`${cfg.apiUrl}/api/companies/${cfg.companyId}/goals`, { headers: headers(cfg.apiKey) });
    if (!r.ok) return { goals: [], error: `${r.status}: ${r.text.slice(0, 300)}` };
    return { goals: extractList(r.body), error: null };
  } catch (e) {
    return { goals: [], error: String(e).slice(0, 300) };
  }
}

export async function handleDocumentsList({ issueId }: RpcInput<typeof paperclipDocumentsListRpc>) {
  const res = await subList(issueId, "documents");
  return { documents: res.items, error: res.error };
}

export async function handleWorkProductsList({ issueId }: RpcInput<typeof paperclipWorkProductsListRpc>) {
  const res = await subList(issueId, "work-products");
  return { workProducts: res.items, error: res.error };
}

export async function handleAttachmentsList({ issueId }: RpcInput<typeof paperclipAttachmentsListRpc>) {
  const res = await subList(issueId, "attachments");
  return { attachments: res.items, error: res.error };
}

export async function handleChildrenList({ issueId }: RpcInput<typeof paperclipChildrenListRpc>) {
  const cfg = await effective();
  if (!cfg) return { children: [], error: NOT_CONFIGURED };
  try {
    const r = await fetchJson(`${cfg.apiUrl}/api/issues/${issueId}/children`, { headers: headers(cfg.apiKey) });
    if (r.ok) return { children: extractList(r.body), error: null };
    const b = await fetchJson(`${cfg.apiUrl}/api/companies/${cfg.companyId}/issues?view=compact`, { headers: headers(cfg.apiKey) });
    if (!b.ok) return { children: [], error: `${b.status}: ${b.text.slice(0, 300)}` };
    const children = extractList(b.body).filter((x) => {
      const o = x as { parentId?: unknown };
      return String(o.parentId ?? "") === issueId;
    });
    return { children, error: null };
  } catch (e) {
    return { children: [], error: String(e).slice(0, 300) };
  }
}

export async function handleAgentsMe(_input: RpcInput<typeof paperclipAgentsMeRpc>) {
  const cfg = await effective();
  if (!cfg) return { agent: null, error: NOT_CONFIGURED };
  try {
    const r = await fetchJson(`${cfg.apiUrl}/api/agents/me`, { headers: headers(cfg.apiKey) });
    if (!r.ok) return { agent: null, error: `${r.status}: ${r.text.slice(0, 300)}` };
    return { agent: r.body as Record<string, unknown>, error: null };
  } catch (e) {
    return { agent: null, error: String(e).slice(0, 300) };
  }
}
