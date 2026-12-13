import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import os from "os";
import type { Task } from "../shared/contracts.shared";

// 5s cache
let dashCache: { timestamp: number; data: any[] } | null = null;
const DASH_CACHE_TTL_MS = 5000;

export function getCachedAll(): any[] {
  const now = Date.now();
  if (dashCache && now - dashCache.timestamp < DASH_CACHE_TTL_MS) return dashCache.data;
  dashCache = { timestamp: now, data: loadAll() };
  return dashCache.data;
}

export function invalidateCache() { dashCache = null; }

// -------- Task binary discovery --------
const CANDIDATE_BINS = [
  "/home/x/.local/bin/task",
  "/usr/bin/task",
  "/bin/task",
  "task",
];

function findTaskBin(): string {
  for (const bin of CANDIDATE_BINS) {
    if (bin === "task") return bin;
    try {
      if (fs.existsSync(bin)) return bin;
    } catch {}
  }
  return "task";
}

const TASK_BIN = findTaskBin();

function execTask(args: string, timeoutMs = 10000): string {
  const cmd = `${TASK_BIN} ${args} 2>&1`;
  return execSync(cmd, { encoding: "utf-8", timeout: timeoutMs });
}

// -------- Load & map --------
export function loadAll(): any[] {
  const out = execTask("export");
  const trimmed = out.trim();
  if (!trimmed) return [];
  const idx = trimmed.indexOf("[");
  const jsonStr = idx >= 0 ? trimmed.slice(idx) : trimmed;
  try {
    return JSON.parse(jsonStr);
  } catch (e) {
    console.error("[tw.loadAll] parse failed", String(e).slice(0, 300), jsonStr.slice(0, 500));
    return [];
  }
}

export function mapTask(raw: any): Task {
  return {
    id: typeof raw.id === "number" ? raw.id : 0,
    uuid: String(raw.uuid || ""),
    description: String(raw.description || ""),
    project: raw.project ? String(raw.project) : undefined,
    status: String(raw.status || "pending"),
    urgency: typeof raw.urgency === "number" ? raw.urgency : undefined,
    priority: raw.priority ? String(raw.priority) : undefined,
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : undefined,
    entry: raw.entry ? String(raw.entry) : undefined,
    due: raw.due ? String(raw.due) : undefined,
    modified: raw.modified ? String(raw.modified) : undefined,
    annotations: Array.isArray(raw.annotations)
      ? raw.annotations.map((a: any) => ({
          entry: String(a.entry || ""),
          description: String(a.description || ""),
        }))
      : undefined,
  };
}

function applyFilters(all: any[], input: { filter?: string; search?: string; project?: string; priority?: string }): any[] {
  let filtered = all;
  const filter = input.filter || "pending";
  if (filter === "pending") filtered = filtered.filter((t: any) => t.status === "pending");
  else if (filter === "waiting") filtered = filtered.filter((t: any) => t.status === "waiting");
  // "all" keeps everything but we default to pending + waiting for board realism
  if (input.project) filtered = filtered.filter((t: any) => String(t.project || "") === input.project);
  if (input.priority) filtered = filtered.filter((t: any) => String(t.priority || "") === input.priority);
  if (input.search) {
    const q = input.search.toLowerCase();
    filtered = filtered.filter((t: any) =>
      String(t.description || "").toLowerCase().includes(q) ||
      String(t.project || "").toLowerCase().includes(q) ||
      (Array.isArray(t.tags) && t.tags.some((tag: string) => String(tag).toLowerCase().includes(q))) ||
      String(t.uuid || "").toLowerCase().includes(q)
    );
  }
  return filtered;
}

// -------- RPC: listTasks --------
export function handleListTasks(input: { filter?: string; search?: string; project?: string; priority?: string; limit?: number }) {
  try {
    const all = loadAll();
    let filtered = applyFilters(all, input);
    filtered.sort((a: any, b: any) => (b.urgency || 0) - (a.urgency || 0));
    if (input.limit && input.limit > 0) filtered = filtered.slice(0, input.limit);
    return { tasks: filtered.map(mapTask) };
  } catch (e: any) {
    console.error("[tw.tasks.list] failed:", e?.message || e);
    return { tasks: [] };
  }
}

// -------- RPC: getBoard --------
export function handleGetBoard(input: { groupBy?: string; filter?: string }) {
  try {
    const all = loadAll();
    const filter = input.filter || "pending";
    let filtered = applyFilters(all, { filter });
    filtered.sort((a: any, b: any) => (b.urgency || 0) - (a.urgency || 0));
    const groupBy = input.groupBy || "project";
    const groups = new Map<string, any[]>();
    for (const t of filtered) {
      let key: string;
      if (groupBy === "priority") key = t.priority || "none";
      else if (groupBy === "status") key = t.status || "pending";
      else key = t.project || "— no project";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(t);
    }
    // Sort groups: by count desc, then label
    const groupArr = Array.from(groups.entries())
      .map(([key, tasks]) => ({ key, label: key, tasks: tasks.map(mapTask) }))
      .sort((a, b) => b.tasks.length - a.tasks.length || a.label.localeCompare(b.label));
    return { groups: groupArr, total: filtered.length };
  } catch (e: any) {
    console.error("[tw.board.get] failed:", e?.message || e);
    return { groups: [], total: 0 };
  }
}

// -------- RPC: doneTask --------
export function handleDoneTask(input: { uuid: string }) {
  try {
    const uuid = String(input.uuid || "").trim();
    if (!uuid) return { success: false, message: "missing uuid" };
    if (!/^[a-f0-9-]{10,}/i.test(uuid)) return { success: false, message: "invalid uuid" };
    const out = execTask(`${uuid} done rc.confirmation=off`);
    console.log(`[tw.tasks.done] ${uuid}:`, out.slice(0, 200));
    invalidateCache();
    return { success: true, message: out.trim().slice(0, 300) };
  } catch (e: any) {
    const msg = String(e?.message || e).slice(0, 500);
    console.error("[tw.tasks.done] failed:", msg);
    return { success: false, message: msg };
  }
}

// -------- RPC: addTask --------
export function handleAddTask(input: { description: string; project?: string; priority?: string; tags?: string[]; due?: string }) {
  try {
    const desc = String(input.description || "").trim();
    if (!desc) return { success: false, message: "description required" };
    // Build task add command with shell-safe quoting: use JSON-style escaping via simple single-quote wrap
    // Taskwarrior handles args; we escape single quotes in desc
    const esc = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
    let cmd = `add ${esc(desc)}`;
    if (input.project) cmd += ` project:${esc(input.project)}`;
    if (input.priority) cmd += ` priority:${input.priority}`;
    if (input.tags && input.tags.length) {
      for (const t of input.tags) cmd += ` +${t.replace(/[^a-zA-Z0-9_-]/g, "")}`;
    }
    if (input.due) cmd += ` due:${esc(input.due)}`;
    cmd += ` rc.confirmation=off`;
    const out = execTask(cmd);
    console.log(`[tw.tasks.add] ${desc.slice(0, 40)}:`, out.slice(0, 200));
    // Try to extract uuid — task add doesn't print UUID, so fallback to export + search by description
    let uuid: string | undefined;
    const m = out.match(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/i);
    if (m) uuid = m[0];
    else {
      try {
        const all = loadAll();
        // Find most recent pending with matching description (entry desc)
        const candidates = all.filter((t: any) => String(t.description) === desc && t.status === "pending");
        candidates.sort((a: any, b: any) => String(b.entry || "").localeCompare(String(a.entry || "")));
        if (candidates[0]?.uuid) uuid = String(candidates[0].uuid);
      } catch {}
    }
    invalidateCache();
    return { success: true, message: out.trim().slice(0, 300), uuid };
  } catch (e: any) {
    const msg = String(e?.message || e).slice(0, 500);
    console.error("[tw.tasks.add] failed:", msg);
    return { success: false, message: msg };
  }
}


function getAdminToken(): string | undefined {
  // Priority: env var, then ~/.task/admin.token file (0600)
  const env = process.env.ADMIN_EDIT_TOKEN?.trim();
  if (env) return env;
  try {
    const fp = path.join(os.homedir(), ".task", "admin.token");
    if (fs.existsSync(fp)) return fs.readFileSync(fp, "utf-8").trim().slice(0, 128);
  } catch {}
  return undefined;
}

function getEditCount(uuid: string): number {
  try {
    const fp = path.join(os.homedir(), ".task", ".edit-locks.json");
    if (!fs.existsSync(fp)) return 0;
    const data = JSON.parse(fs.readFileSync(fp, "utf-8"));
    return Number(data[uuid] || 0);
  } catch { return 0; }
}

function incEditCount(uuid: string) {
  try {
    const fp = path.join(os.homedir(), ".task", ".edit-locks.json");
    let data: Record<string, number> = {};
    if (fs.existsSync(fp)) {
      try { data = JSON.parse(fs.readFileSync(fp, "utf-8")); } catch {}
    }
    data[uuid] = (Number(data[uuid] || 0) + 1);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, JSON.stringify(data, null, 2), "utf-8");
  } catch (e: any) { console.error("[tw.editLock] inc failed", e?.message); }
}

// -------- RPC: updateTask --------
export function handleUpdateTask(input: { uuid: string; description?: string; project?: string; priority?: string | null; due?: string; tags?: string[]; adminToken?: string }) {
  try {
    const uuid = String(input.uuid || "").trim();
    if (!uuid) return { success: false, message: "missing uuid" };
    if (!/^[a-f0-9-]{10,}/i.test(uuid)) return { success: false, message: "invalid uuid" };
    // Lock after first edit: second+ edits require adminToken
    const editCount = getEditCount(uuid);
    if (editCount >= 1) {
      const expected = getAdminToken();
      if (!expected) {
        return { success: false, message: "admin lock: second edit requires admin token (set ADMIN_EDIT_TOKEN or ~/.task/admin.token)" };
      }
      if ((input.adminToken || "").trim() !== expected) {
        return { success: false, message: "admin token invalid - second edit locked" };
      }
    }
    const parts: string[] = [];
    const esc = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
    // description is special: task <uuid> modify <desc> — but modify expects replacements, we use rc to avoid confirmation
    // For description, we use: task <uuid> modify <newDesc>
    // For other fields, add as args
    let descPart = "";
    if (input.description !== undefined) {
      const d = String(input.description).trim();
      if (!d) return { success: false, message: "description cannot be empty" };
      descPart = ` ${esc(d)}`;
    }
    if (input.project !== undefined) {
      const p = String(input.project).trim();
      if (p) parts.push(`project:${esc(p)}`);
      else parts.push(`project:`); // clear
    }
    if (input.priority !== undefined) {
      if (input.priority === null) parts.push(`priority:`);
      else if (["H", "M", "L"].includes(String(input.priority))) parts.push(`priority:${input.priority}`);
      else return { success: false, message: "invalid priority" };
    }
    if (input.due !== undefined) {
      const d = String(input.due).trim();
      if (d) parts.push(`due:${esc(d)}`);
      else parts.push(`due:`);
    }
    if (input.tags !== undefined) {
      // For simplicity, tags replacement: we pass tags as +tag -tag handling is complex, so just add/replace via modify
      // This version expects caller to send full desired tags list; we clear not handled — we just add tags
      // Better: if tags provided, we use `modify` with tags; task will keep old tags unless we explicitly remove.
      // For now, handle by setting tags via `modify` with +tag for each, and we don't clear old ones unless user wants full replace.
      // Keep simple: add tags
      for (const t of input.tags) {
        const clean = t.replace(/[^a-zA-Z0-9_-]/g, "");
        if (clean) parts.push(`+${clean}`);
      }
    }
    const modifyArgs = descPart + (parts.length ? ` ${parts.join(" ")}` : "");
    if (!modifyArgs.trim()) return { success: false, message: "nothing to update" };
    const cmd = `${uuid} modify${modifyArgs} rc.confirmation=off`;
    const out = execTask(cmd, 15000);
    console.log(`[tw.tasks.update] ${uuid}:`, out.slice(0, 200));
    incEditCount(uuid);
    invalidateCache();
    return { success: true, message: out.trim().slice(0, 300) };
  } catch (e: any) {
    const msg = String(e?.message || e).slice(0, 500);
    console.error("[tw.tasks.update] failed:", msg);
    return { success: false, message: msg };
  }
}



// --- Open Ports ---

let portsCache: { timestamp: number; data: Array<{ port: number; protocol: string; process: string; state: string; address?: string }> } | null = null;
const PORTS_CACHE_TTL_MS = 10000; // 10s cache

export async function handleGetOpenPorts(): Promise<{ ports: Array<{ port: number; protocol: string; process: string; state: string; address?: string }> }> {
  const now = Date.now();
  if (portsCache && now - portsCache.timestamp < PORTS_CACHE_TTL_MS) return { ports: portsCache.data };
  try {
    // Try ss first (modern Linux), fall back to netstat
    let output = "";
    try {
      output = execSync("ss -tunap 2>/dev/null", { encoding: "utf-8", timeout: 5000 });
    } catch {
      try {
        output = execSync("netstat -tunap 2>/dev/null", { encoding: "utf-8", timeout: 5000 });
      } catch {
        return { ports: [] };
      }
    }

    const lines = output.split("\n").filter((l) => l.trim());
    const ports: Array<{ port: number; protocol: string; process: string; state: string; address?: string }> = [];
    const seen = new Set<string>();

    for (const line of lines.slice(1)) { // skip header
      const parts = line.split(/\s+/);
      if (parts.length < 5) continue;

      const proto = parts[0]?.toLowerCase() || "tcp";
      const state = parts[1] || "LISTEN";
      const localAddr = parts[4] || "";

      // Parse address:port — handle both *:22 and 0.0.0.0:22 and [::]:22
      const portMatch = localAddr.match(/:(\d+)$/);
      if (!portMatch) continue;
      const port = parseInt(portMatch[1], 10);
      if (port === 0) continue;

      const addr = localAddr.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");

      // Extract process name from users column
      let process = "";
      // Match: users:(("Process Name",pid=123,fd=N)) — handle spaces in name
      const usersPart = line.match(/users:\(\("([^"]+)"?,pid=(\d+)/);
      if (usersPart) {
        process = usersPart[1];
      } else {
        // Fallback: match just the quoted name
        const usersSimple = line.match(/users:\(\("([^"]+)"/);
        if (usersSimple) process = usersSimple[1];
        else {
          // Try pid/program-name pattern
          const pidMatch = line.match(/pid=(\d+),name=([^\s,)]+)/);
          if (pidMatch) process = pidMatch[2];
        }
      }

      const key = `${proto}:${port}`;
      if (seen.has(key)) continue;
      seen.add(key);

      ports.push({
        port,
        protocol: proto,
        process: process || "unknown",
        state,
        address: addr && addr !== "*" && addr !== "0.0.0.0" && addr !== "::" ? addr : undefined,
      });
    }

    // Sort by port number
    ports.sort((a, b) => a.port - b.port);
    portsCache = { timestamp: now, data: ports };
    return { ports };
  } catch (e: any) {
    console.error("[tw.dashboard.ports] failed:", e?.message || e);
    return { ports: [] };
  }
}


// --- Network Stats ---

let netCache: { timestamp: number; data: any } | null = null;
const NET_CACHE_TTL_MS = 5000;

export async function handleGetNetworkStats(): Promise<any> {
  const now = Date.now();
  if (netCache && now - netCache.timestamp < NET_CACHE_TTL_MS) return netCache.data;

  try {
    // Parse /proc/net/dev for interface stats
    const devRaw = fs.readFileSync("/proc/net/dev", "utf-8");
    const interfaces: Array<{ name: string; rxBytes: number; txBytes: number; rxPackets: number; txPackets: number; rxErrors: number; txErrors: number }> = [];
    for (const line of devRaw.split("\n").slice(2)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx < 0) continue;
      const name = trimmed.slice(0, colonIdx).trim();
      if (name === "lo") continue;
      const fields = trimmed.slice(colonIdx + 1).trim().split(/\s+/).map(Number);
      if (fields.length < 10) continue;
      interfaces.push({
        name,
        rxBytes: fields[0] || 0,
        txBytes: fields[8] || 0,
        rxPackets: fields[1] || 0,
        txPackets: fields[9] || 0,
        rxErrors: fields[2] || 0,
        txErrors: fields[10] || 0,
      });
    }

    // Parse ss -tunap for connection summary + top ports
    let ssOutput = "";
    try {
      ssOutput = execSync("ss -tunap 2>/dev/null", { encoding: "utf-8", timeout: 5000 });
    } catch {}

    const connections = { tcpEstablished: 0, tcpListen: 0, tcpTimeWait: 0, tcpCloseWait: 0, udp: 0, total: 0 };
    const portCount = new Map<number, { count: number; process: string }>();

    for (const line of ssOutput.split("\n").slice(1)) {
      if (!line.trim()) continue;
      const parts = line.split(/\s+/);
      const netid = parts[0] || "";
      const state = parts[1] || "";

      if (netid === "tcp") {
        connections.total++;
        if (state === "ESTAB") connections.tcpEstablished++;
        else if (state === "LISTEN") connections.tcpListen++;
        else if (state === "TIME-WAIT") connections.tcpTimeWait++;
        else if (state === "CLOSE-WAIT") connections.tcpCloseWait++;
      } else if (netid === "udp") {
        connections.total++;
        connections.udp++;
      }

      const localAddr = parts[4] || "";
      const portMatch = localAddr.match(/:(\d+)$/);
      if (portMatch) {
        const port = parseInt(portMatch[1], 10);
        if (port > 0) {
          const existing = portCount.get(port);
          let proc = "";
          const usersMatch = line.match(/users:\(\("([^"]+)"?,pid=(\d+)/);
          if (usersMatch) proc = usersMatch[1];
          if (existing) {
            existing.count++;
            if (!existing.process && proc) existing.process = proc;
          } else {
            portCount.set(port, { count: 1, process: proc });
          }
        }
      }
    }

    const topPorts = [...portCount.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 5)
      .map(([port, info]) => ({ port, count: info.count, process: info.process || "unknown" }));

    const result = { interfaces, connections, topPorts };
    netCache = { timestamp: now, data: result };
    return result;
  } catch (e: any) {
    console.error("[tw.dashboard.network] failed:", e?.message || e);
    return { interfaces: [], connections: { tcpEstablished: 0, tcpListen: 0, tcpTimeWait: 0, tcpCloseWait: 0, udp: 0, total: 0 }, topPorts: [] };
  }
}

// -------- Measure (per-project activity + AB compare) --------
let measureCache: { timestamp: number; data: any } | null = null;
const MEASURE_CACHE_TTL_MS = 5000;

function parseTwDate(s?: string): number | null {
  if (!s) return null;
  try {
    // Taskwarrior: 20260903T090000Z → ISO
    if (/^\d{8}T\d{6}Z$/.test(s)) {
      const iso = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`;
      const ms = Date.parse(iso);
      return Number.isFinite(ms) ? ms : null;
    }
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? ms : null;
  } catch { return null; }
}

/**
 * Completed timestamps bucketed into the last `days` local days.
 * Index 0 is the oldest day, index `days - 1` is today. Future timestamps
 * clamp to today; anything older falls off. Pure — deterministic under test.
 */
export function bucketCompletedByDay(msValues: number[], nowMs: number, days = 7): number[] {
  const buckets = new Array(days).fill(0);
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 86400000;
  for (const ms of msValues) {
    if (!Number.isFinite(ms) || ms <= 0) continue;
    let idx = Math.floor((ms - startOfToday) / dayMs) + (days - 1);
    if (idx < 0) continue;
    if (idx >= days) idx = days - 1;
    buckets[idx]++;
  }
  return buckets;
}

export function handleGetMeasure(): any {
  const now = Date.now();
  if (measureCache && now - measureCache.timestamp < MEASURE_CACHE_TTL_MS) return measureCache.data;
  try {
    const all = getCachedAll();
    // Local day boundary: the operator reads dates in local time (see worktree
    // naive-bumblebee). Other todayStr sites (stats, filters) intentionally untouched.
    const today = new Date();
    const p2 = (v: number) => String(v).padStart(2, "0");
    const todayStr = `${today.getFullYear()}${p2(today.getMonth() + 1)}${p2(today.getDate())}`;
    const weekAgoMs = now - 7 * 86400000;

    const per = new Map<string, {
      total: number; pending: number; waiting: number; completed: number; deleted: number;
      overdue: number; dueToday: number; urgSum: number; urgN: number;
      leadSum: number; leadN: number; completed7d: number; annotationCount: number; lastActivity: string;
    }>();
    const get = (p: string) => {
      let e = per.get(p);
      if (!e) {
        e = { total: 0, pending: 0, waiting: 0, completed: 0, deleted: 0, overdue: 0, dueToday: 0, urgSum: 0, urgN: 0, leadSum: 0, leadN: 0, completed7d: 0, annotationCount: 0, lastActivity: "" };
        per.set(p, e);
      }
      return e;
    };

    const completedList: Array<{ uuid: string; project: string; description: string; modified?: string; leadDays?: number; ms: number }> = [];
    const annotList: Array<{ uuid: string; project: string; description: string; entry: string; text: string; ms: number }> = [];

    for (const t of all) {
      const proj = String(t.project || "— no project");
      const e = get(proj);
      e.total++;
      const st = String(t.status || "pending");
      if (st === "pending") e.pending++;
      else if (st === "waiting") e.waiting++;
      else if (st === "completed") e.completed++;
      else if (st === "deleted") e.deleted++;

      if (st === "pending" && t.due) {
        const dueDate = String(t.due).slice(0, 8);
        if (dueDate < todayStr) e.overdue++;
        else if (dueDate === todayStr) e.dueToday++;
      }
      if (st === "pending" && typeof t.urgency === "number") { e.urgSum += t.urgency; e.urgN++; }

      const modMs = parseTwDate(t.modified ? String(t.modified) : undefined);
      if (modMs && (!e.lastActivity || String(t.modified) > e.lastActivity)) e.lastActivity = String(t.modified);

      if (Array.isArray(t.annotations)) {
        e.annotationCount += t.annotations.length;
        for (const a of t.annotations) {
          const aMs = parseTwDate(a.entry ? String(a.entry) : undefined) || 0;
          annotList.push({ uuid: String(t.uuid || ""), project: proj, description: String(t.description || ""), entry: String(a.entry || ""), text: String(a.description || ""), ms: aMs });
        }
      }

      if (st === "completed") {
        const entryMs = parseTwDate(t.entry ? String(t.entry) : undefined);
        let leadDays: number | undefined;
        if (entryMs && modMs) {
          const d = (modMs - entryMs) / 86400000;
          if (d >= 0 && d < 3650) { e.leadSum += d; e.leadN++; leadDays = Math.round(d * 10) / 10; }
        }
        if (modMs && modMs >= weekAgoMs) e.completed7d++;
        completedList.push({ uuid: String(t.uuid || ""), project: proj, description: String(t.description || ""), modified: t.modified ? String(t.modified) : undefined, leadDays, ms: modMs || 0 });
      }
    }

    const projects = Array.from(per.entries()).map(([project, e]) => ({
      project,
      total: e.total,
      pending: e.pending,
      waiting: e.waiting,
      completed: e.completed,
      deleted: e.deleted,
      completionPct: e.total > 0 ? Math.round(((e.completed / e.total) * 1000)) / 10 : 0,
      overdue: e.overdue,
      dueToday: e.dueToday,
      avgUrgency: e.urgN > 0 ? Math.round((e.urgSum / e.urgN) * 10) / 10 : 0,
      avgLeadDays: e.leadN > 0 ? Math.round((e.leadSum / e.leadN) * 10) / 10 : 0,
      completed7d: e.completed7d,
      annotationCount: e.annotationCount,
      lastActivity: e.lastActivity || undefined,
    })).sort((a, b) => b.total - a.total);

    completedList.sort((a, b) => b.ms - a.ms);
    annotList.sort((a, b) => b.ms - a.ms);
    const recentCompleted = completedList.slice(0, 15).map(({ ms, ...r }) => r);
    const recentAnnotations = annotList.slice(0, 15).map(({ ms, ...r }) => r);

    const result = {
      projects,
      recentCompleted,
      recentAnnotations,
      completedByDay: bucketCompletedByDay(completedList.map((c) => c.ms), now),
    };
    measureCache = { timestamp: now, data: result };
    return result;
  } catch (err: any) {
    console.error("[tw.dashboard.measure] failed:", err?.message || err);
    // No completedByDay here: absent means "no sparkline", and the card hides.
    return { projects: [], recentCompleted: [], recentAnnotations: [] };
  }
}

// -------- System Health --------
let healthCache: { timestamp: number; data: any } | null = null;
const HEALTH_CACHE_TTL_MS = 5000;

// WireGuard: interface name + up/down. `wg show` (full) needs privileges this
// process lacks, but `wg show interfaces` and `ip link` work, so read state there.
function readWireGuard(): { interface: string; up: boolean } {
  try {
    const names = execSync("wg show interfaces 2>/dev/null", { encoding: "utf-8", timeout: 2000 })
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (names.length === 0) return { interface: "", up: false };

    const name = names[0];
    const link = execSync(`ip -br link show ${name} 2>/dev/null`, { encoding: "utf-8", timeout: 2000 }).trim();
    // WireGuard links report state "UNKNOWN" when up, e.g.
    // "wg8  UNKNOWN  <POINTOPOINT,NOARP,UP,LOWER_UP>" — so read the flags, not state.
    const state = (link.split(/\s+/)[1] || "").toUpperCase();
    const flags = link.split(/\s+/)[2] || "";
    const up = state === "UP" || (flags.startsWith("<") && /(^|,)UP(,|>)/.test(flags));
    return { interface: name, up };
  } catch {
    return { interface: "", up: false };
  }
}

// Max temperature across hwmon sensors, in °C.
//
// Two deliberate exclusions:
// - iwlwifi: a WiFi chip reading hotter than the CPU would outrank real
//   CPU/NVMe load and mislead the readout.
// - /sys/class/thermal/thermal_zone*: these are the same physical CPU/NVMe
//   already covered by hwmon, but sampled independently. Observed spiking to
//   64C while coretemp held 46C, which made the indicator flicker and would
//   false-alarm the amber/red thresholds. hwmon alone is steady.
// Peak temperature per sensor group, in °C: CPU package and disk (NVMe).
//
// Excluded sensors:
// - iwlwifi: reads ~47C on this machine and would outrank the CPU, so it is
//   never the "CPU" figure and is not a disk sensor either.
// - /sys/class/thermal/thermal_zone*: duplicate the same physical parts that
//   hwmon already covers, but sample independently. Observed spiking to 64C
//   while coretemp held 46C, which flickered the readout.
function readTempsC(): { cpu: number; disk: number } {
  const cpuDirs: string[] = [];
  const diskDirs: string[] = [];
  try {
    for (const hwmon of fs.readdirSync("/sys/class/hwmon")) {
      let name = "";
      try { name = fs.readFileSync(`/sys/class/hwmon/${hwmon}/name`, "utf-8").trim(); } catch {}
      const lower = name.toLowerCase();
      if (lower.startsWith("iwlwifi")) continue;
      if (lower.startsWith("coretemp") || lower.startsWith("k10temp") || lower.startsWith("zenpower")) {
        cpuDirs.push(`/sys/class/hwmon/${hwmon}`);
      } else if (lower.startsWith("nvme") || lower.startsWith("drivetemp")) {
        diskDirs.push(`/sys/class/hwmon/${hwmon}`);
      }
    }
  } catch {}

  // CPU reads the *package* sensor (label "Package id 0"), not the max across
  // cores. Taking the core max reported a hotter, jumpier number than any
  // standard tool shows, because one core under load outruns the package
  // average. Falls back to the core max only if no package sensor exists.
  const packageTemp = (dirs: string[]): number => {
    for (const dir of dirs) {
      let entries: string[] = [];
      try { entries = fs.readdirSync(dir); } catch { continue; }
      for (const f of entries.filter((n) => /^temp\d+_input$/.test(n))) {
        const labelFile = path.join(dir, f.replace("_input", "_label"));
        let label = "";
        try { label = fs.readFileSync(labelFile, "utf-8").trim().toLowerCase(); } catch {}
        if (!label.startsWith("package")) continue;
        const c = readMilliC(path.join(dir, f));
        if (c > 0) return c;
      }
    }
    return 0;
  };

  const peak = (dirs: string[]): number => {
    let maxC = 0;
    for (const dir of dirs) {
      let entries: string[] = [];
      try { entries = fs.readdirSync(dir).filter((f) => /^temp\d+_input$/.test(f)); } catch { continue; }
      for (const f of entries) {
        const c = readMilliC(path.join(dir, f));
        if (c > maxC) maxC = c;
      }
    }
    return maxC;
  };

  // Disk reads the NVMe "Composite" sensor (label "Composite"), which is the
  // drive's official reported temperature. "Sensor 1"/"Sensor 2" are internal
  // zones that run cooler, so maxing across them understated the drive. With
  // two drives installed the hotter composite is shown.
  const compositeTemp = (dirs: string[]): number => {
    let best = 0;
    for (const dir of dirs) {
      let entries: string[] = [];
      try { entries = fs.readdirSync(dir); } catch { continue; }
      for (const f of entries.filter((n) => /^temp\d+_input$/.test(n))) {
        let label = "";
        try { label = fs.readFileSync(path.join(dir, f.replace("_input", "_label")), "utf-8").trim().toLowerCase(); } catch {}
        if (label !== "composite") continue;
        const c = readMilliC(path.join(dir, f));
        if (c > best) best = c;
      }
    }
    return best;
  };

  const cpu = packageTemp(cpuDirs) || peak(cpuDirs);
  const disk = compositeTemp(diskDirs) || peak(diskDirs);
  return { cpu, disk };
}

function readMilliC(file: string): number {
  try {
    const raw = parseInt(fs.readFileSync(file, "utf-8").trim(), 10);
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    const c = raw / 1000;
    return c < 150 ? c : 0; // ignore nonsense / unpopulated sensors
  } catch { return 0; }
}

export function handleGetSystemHealth(): any {
  const now = Date.now();
  if (healthCache && now - healthCache.timestamp < HEALTH_CACHE_TTL_MS) return healthCache.data;

  try {
    const cpus = os.cpus();
    const cpuCount = cpus.length;
    // Simple CPU usage from load average
    const load1 = os.loadavg()[0];
    const cpu = Math.min(100, Math.round((load1 / cpuCount) * 100));

    const memTotal = os.totalmem();
    const memFree = os.freemem();
    const memUsed = memTotal - memFree;
    const memPercent = Math.round((memUsed / memTotal) * 100);

    const loadAvg = os.loadavg();
    const uptime = os.uptime();

    // Disk usage from `df /`
    let diskUsed = 0, diskTotal = 0, diskPercent = 0;
    try {
      const df = execSync("df / --output=size,used,pcent 2>/dev/null | tail -1", { encoding: "utf-8", timeout: 3000 });
      const parts = df.trim().split(/\s+/);
      if (parts.length >= 3) {
        diskTotal = parseInt(parts[0]) * 1024; // KB to bytes
        diskUsed = parseInt(parts[1]) * 1024;
        diskPercent = parseInt(parts[2]);
      }
    } catch {}

    // All connected disks (not just /): physical + network mounts, no pseudo-fs.
    // Best-effort: a parse failure yields [] and the card keeps its old rows.
    let disks: Array<{ source: string; mount: string; total: number; used: number; percent: number }> = [];
    try {
      const out = execSync("df -x tmpfs -x devtmpfs -x overlay -x squashfs -x efivarfs --output=source,size,used,pcent,target 2>/dev/null | tail -n +2", { encoding: "utf-8", timeout: 3000 });
      for (const line of out.split("\n")) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 5) continue;
        const [source, size, used, pcent, ...mountParts] = parts;
        const percent = parseInt(pcent);
        if (!Number.isFinite(parseInt(size)) || !Number.isFinite(percent)) continue;
        disks.push({ source, mount: mountParts.join(" "), total: parseInt(size) * 1024, used: parseInt(used) * 1024, percent });
        if (disks.length >= 8) break;
      }
    } catch {}

    const wg = readWireGuard();
    const temps = readTempsC();

    // The 4TB external, by filesystem label: present in /dev while the cable
    // is in, regardless of mount state. df only sees mounted disks, so the
    // label is what distinguishes "unplugged" from "plugged, not mounted".
    let bigDiskPresent = false;
    try {
      bigDiskPresent = fs.existsSync("/dev/disk/by-label/2BFD-AF42");
    } catch {}

    const result = { cpu, memUsed, memTotal, memPercent, load1: loadAvg[0], load5: loadAvg[1], load15: loadAvg[2], uptime, diskUsed, diskTotal, diskPercent, disks, bigDiskPresent, wgInterface: wg.interface, wgUp: wg.up, tempCpuC: temps.cpu, tempDiskC: temps.disk };
    healthCache = { timestamp: now, data: result };
    return result;
  } catch (e: any) {
    console.error("[tw.dashboard.health] failed:", e?.message || e);
    return { cpu: 0, memUsed: 0, memTotal: 0, memPercent: 0, load1: 0, load5: 0, load15: 0, uptime: 0, diskUsed: 0, diskTotal: 0, diskPercent: 0, wgInterface: "", wgUp: false, tempCpuC: 0, tempDiskC: 0 };
  }
}
