import { execSync } from "child_process";
import fs from "fs";
import type { Task } from "./contracts.shared";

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
    } catch {
      // ignore
    }
  }
  return "task";
}

const TASK_BIN = findTaskBin();

function execTask(args: string): string {
  // Use shell quoting safe for uuid and simple args
  const cmd = `${TASK_BIN} ${args} 2>&1`;
  return execSync(cmd, { encoding: "utf-8", timeout: 8000 });
}

function loadAll(): any[] {
  const out = execTask("export");
  // task export outputs JSON array; sometimes with trailing newline
  const trimmed = out.trim();
  if (!trimmed) return [];
  // task export may output warnings before JSON — find first '['
  const idx = trimmed.indexOf("[");
  const jsonStr = idx >= 0 ? trimmed.slice(idx) : trimmed;
  return JSON.parse(jsonStr);
}

function mapTask(raw: any): Task {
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
    annotations: Array.isArray(raw.annotations)
      ? raw.annotations.map((a: any) => ({
          entry: String(a.entry || ""),
          description: String(a.description || ""),
        }))
      : undefined,
  };
}

export function handleListTasks(input: { filter?: string }) {
  try {
    const all = loadAll();
    const filter = input?.filter || "pending";
    let filtered = all;
    if (filter === "pending") {
      filtered = all.filter((t: any) => t.status === "pending");
    }
    // sort by urgency desc, then entry desc
    filtered.sort((a: any, b: any) => (b.urgency || 0) - (a.urgency || 0));
    return { tasks: filtered.map(mapTask) };
  } catch (e: any) {
    console.error("[tasks.list] failed:", e?.message || e);
    // Return empty rather than throwing — keeps UI renderable, logs help debug via plugin logs
    return { tasks: [] };
  }
}

export function handleListInbox(_input: Record<string, never>) {
  try {
    const all = loadAll();
    const pending = all.filter((t: any) => t.status === "pending");
    const inbox = pending.filter((t: any) => {
      const tags: string[] = Array.isArray(t.tags) ? t.tags : [];
      const proj: string = t.project || "";
      return (
        tags.includes("inbox") ||
        tags.includes("company-inbox") ||
        proj === "inbox" ||
        proj === "company-inbox"
      );
    });
    inbox.sort((a: any, b: any) => (b.urgency || 0) - (a.urgency || 0));
    return { tasks: inbox.map(mapTask) };
  } catch (e: any) {
    console.error("[inbox.list] failed:", e?.message || e);
    return { tasks: [] };
  }
}

export function handleDoneTask(input: { uuid: string }) {
  try {
    const uuid = String(input.uuid || "").trim();
    if (!uuid) return { success: false, message: "missing uuid" };
    // Basic uuid check — allow Taskwarrior uuid format
    if (!/^[a-f0-9-]{10,}/i.test(uuid)) {
      return { success: false, message: "invalid uuid" };
    }
    // task <uuid> done — use rc.confirmation=off to avoid prompt
    const out = execTask(`${uuid} done rc.confirmation=off`);
    console.log(`[tasks.done] ${uuid}:`, out.slice(0, 200));
    return { success: true, message: out.trim().slice(0, 300) };
  } catch (e: any) {
    const msg = String(e?.message || e).slice(0, 500);
    console.error("[tasks.done] failed:", msg);
    return { success: false, message: msg };
  }
}
