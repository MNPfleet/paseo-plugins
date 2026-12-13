// Dashboard: stats + rich filter + compound dashboard RPC.
// Pure move from server/tw.server.ts — no behaviour change.
import { getCachedAll, loadAll, mapTask } from "./tw.server.ts";

// -------- RPC: getStats --------
export function handleGetStats(_input: Record<string, never>) {
  try {
    const all = loadAll();
    let pending = 0, waiting = 0, completed = 0;
    const byProject = new Map<string, number>();
    const byPriority = { H: 0, M: 0, L: 0, none: 0 };
    let overdue = 0, dueToday = 0;
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10).replace(/-/g, "");
    for (const t of all) {
      if (t.status === "pending") pending++;
      else if (t.status === "waiting") waiting++;
      else if (t.status === "completed") completed++;
      const proj = t.project || "—";
      byProject.set(proj, (byProject.get(proj) || 0) + 1);
      const p = t.priority as string | undefined;
      if (p === "H") byPriority.H++;
      else if (p === "M") byPriority.M++;
      else if (p === "L") byPriority.L++;
      else byPriority.none++;
      if (t.due && t.status === "pending") {
        const due: string = String(t.due);
        // Taskwarrior due format: 20260903T090000Z — compare date part
        const dueDate = due.slice(0, 8);
        if (dueDate < todayStr) overdue++;
        else if (dueDate === todayStr) dueToday++;
      }
    }
    const byProjectArr = Array.from(byProject.entries())
      .map(([project, count]) => ({ project, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20);
    return {
      pending,
      waiting,
      completed,
      total: all.length,
      byProject: byProjectArr,
      byPriority,
      overdue,
      dueToday,
    };
  } catch (e: any) {
    console.error("[tw.stats] failed", e?.message);
    return { pending: 0, waiting: 0, completed: 0, total: 0, byProject: [], byPriority: { H: 0, M: 0, L: 0, none: 0 }, overdue: 0, dueToday: 0 };
  }
}

// -------- Dashboard filter (rich) --------
function applyDashboardFilter(all: any[], filter?: { status?: string; dueToday?: string; project?: string; priority?: string; tags?: string[]; search?: string; limit?: number }): any[] {
  let filtered = all;
  const status = filter?.status || "pending";
  if (status === "pending") filtered = filtered.filter((t: any) => t.status === "pending");
  else if (status === "waiting") filtered = filtered.filter((t: any) => t.status === "waiting");
  else if (status === "completed") filtered = filtered.filter((t: any) => t.status === "completed");
  // "all" keeps everything

  if (filter?.dueToday) {
    const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    let weekLater = "";
    if (filter.dueToday === "week") weekLater = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10).replace(/-/g, "");
    filtered = filtered.filter((t: any) => {
      if (t.status !== "pending" || !t.due) return false;
      const dueDate = String(t.due).slice(0, 8);
      if (filter.dueToday === "overdue") return dueDate < todayStr;
      if (filter.dueToday === "today") return dueDate === todayStr;
      if (filter.dueToday === "week") return dueDate <= weekLater;
      return true;
    });
  }

  if (filter?.tags && filter.tags.length) {
    const set = new Set(filter.tags.map((x: string) => x.toLowerCase()));
    filtered = filtered.filter((t: any) => Array.isArray(t.tags) && t.tags.some((tag: string) => set.has(String(tag).toLowerCase())));
  }

  if (filter?.search) {
    const q = filter.search.toLowerCase();
    filtered = filtered.filter((t: any) =>
      String(t.description || "").toLowerCase().includes(q) ||
      String(t.project || "").toLowerCase().includes(q) ||
      (Array.isArray(t.tags) && t.tags.some((tag: string) => String(tag).toLowerCase().includes(q))) ||
      String(t.uuid || "").toLowerCase().includes(q)
    );
  }

  if (filter?.project) filtered = filtered.filter((t: any) => String(t.project || "") === filter.project);
  if (filter?.priority) filtered = filtered.filter((t: any) => String(t.priority || "") === filter.priority);

  return filtered;
}

// -------- Dashboard stats (single O(n) pass) --------
function computeDashboardStats(all: any[]): {
  pending: number; waiting: number; completed: number; total: number;
  overdue: number; dueToday: number; todayCompleted: number;
  byProject: { project: string; count: number }[];
  projectSummary: { project: string; total: number; completed: number; pending: number }[];
  byPriority: { H: number; M: number; L: number; none: number };
  upcoming: { uuid: string; description: string; due?: string; urgency?: number }[];
} {
  let pending = 0, waiting = 0, completed = 0, todayCompleted = 0, overdue = 0, dueToday = 0;
  const byProject = new Map<string, number>();
  const projectTotals = new Map<string, { total: number; completed: number; pending: number }>();
  const byPriority = { H: 0, M: 0, L: 0, none: 0 };
  const upcoming: any[] = [];

  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10).replace(/-/g, "");
  const weekLater = new Date(now.getTime() + 7 * 86400000).toISOString().slice(0, 10).replace(/-/g, "");

  for (const t of all) {
    if (t.status === "pending") pending++;
    else if (t.status === "waiting") waiting++;
    else if (t.status === "completed") {
      completed++;
      const mod = String(t.modified || "").slice(0, 8).replace(/-/g, "");
      if (mod && mod === todayStr) todayCompleted++;
    }

    const proj = t.project || "—";
    byProject.set(proj, (byProject.get(proj) || 0) + 1);

    // Per-project totals + completed
    const ps = projectTotals.get(proj) || { total: 0, completed: 0, pending: 0 };
    ps.total++;
    if (t.status === "completed") ps.completed++;
    else if (t.status === "pending") ps.pending++;
    projectTotals.set(proj, ps);

    const p = t.priority as string | undefined;
    if (p === "H") byPriority.H++;
    else if (p === "M") byPriority.M++;
    else if (p === "L") byPriority.L++;
    else byPriority.none++;

    if (t.status === "pending" && t.due) {
      const dueDate = String(t.due).slice(0, 8);
      if (dueDate < todayStr) overdue++;
      else if (dueDate === todayStr) dueToday++;
      if (dueDate <= weekLater) {
        upcoming.push({
          uuid: String(t.uuid || ""),
          description: String(t.description || ""),
          due: String(t.due),
          urgency: typeof t.urgency === "number" ? t.urgency : undefined,
        });
      }
    }
  }

  const byProjectArr = Array.from(byProject.entries())
    .map(([project, count]) => ({ project, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const projectSummaryArr = Array.from(projectTotals.entries())
    .map(([project, s]) => ({ project, total: s.total, completed: s.completed, pending: s.pending }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  upcoming.sort((a, b) => (b.urgency || 0) - (a.urgency || 0));

  return {
    pending, waiting, completed, total: all.length, overdue, dueToday, todayCompleted,
    byProject: byProjectArr, projectSummary: projectSummaryArr, byPriority,
    upcoming: upcoming.slice(0, 5),
  };
}

// -------- RPC: getDashboard --------
export function handleGetDashboard(input: { filter?: { status?: string; dueToday?: string; project?: string; priority?: string; tags?: string[]; search?: string; limit?: number } }) {
  try {
    const all = getCachedAll();
    const filtered = applyDashboardFilter(all, input.filter);
    filtered.sort((a: any, b: any) => (b.urgency || 0) - (a.urgency || 0));
    const limit = input.filter?.limit && input.filter.limit > 0 ? input.filter.limit : 200;
    const tasks = filtered.slice(0, limit).map(mapTask);

    const stats = computeDashboardStats(all);

    const projects = new Set<string>();
    const tags = new Set<string>();
    for (const t of all) {
      if (t.project) projects.add(String(t.project));
      if (Array.isArray(t.tags)) for (const tag of t.tags) tags.add(String(tag));
    }

    return {
      tasks,
      stats,
      filterMeta: {
        projects: Array.from(projects).sort((a, b) => a.localeCompare(b)),
        tags: Array.from(tags).sort(),
      },
    };
  } catch (e: any) {
    console.error("[tw.dashboard.get] failed:", e?.message || e);
    return {
      tasks: [],
      stats: { pending: 0, waiting: 0, completed: 0, total: 0, overdue: 0, dueToday: 0, todayCompleted: 0, byProject: [], projectSummary: [], byPriority: { H: 0, M: 0, L: 0, none: 0 }, upcoming: [] },
      filterMeta: { projects: [], tags: [] },
    };
  }
}
