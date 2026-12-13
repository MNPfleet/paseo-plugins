# v0.4.0-dev Architecture Proposal: Productivity Metrics & Dynamic Filters

## Executive Summary

**Recommendation:** Extend server contracts with a compound `getDashboard` RPC, add rich filter params, and cache `task export` results.

**Rationale:** Server-side filtering + compound calls reduce shell spawns from ~10/min to ~1/12s (poll), improve mobile efficiency, and align with TaskChampion sync semantics.

---

## Current State

| File | Line | Issue |
|------|------|-------|
| `client/main.tsx` | 453-467 | Dual polling: listTasks every 12s, stats every 15s |
| `client/main.tsx` | 553-567 | In-memory filters: projectFilter, priorityFilter, search |
| `tw.server.ts` | 33-45 | `loadAll()` spawns `task export` on every RPC call |
| `contracts.shared.ts` | 30-36 | Limited filter: only `pending|waiting|all`, search, project, priority |
| `contracts.shared.ts` | 92-101 | Stats has `overdue`, `dueToday`, `byProject`, `byPriority` — can be extended |

---

## Proposed Architecture

### 1. Contract Extensions (`shared/contracts.shared.ts`)

#### 1.1 New `FilterParams` schema

```ts
export const FilterParams = z.object({
  // Status buckets
  status: z.enum(["pending", "waiting", "completed", "all", "active"]).optional(),
  // Due date ranges — client passes ISO date string for comparison
  due: z.object({
    from: z.string().date().optional(),   // tasks due on or after
    to: z.string().date().optional(),     // tasks due on or before
    today: z.string().enum(["overdue", "today", "week", "month"]).optional(),
  }).optional(),
  // Urgency buckets
  urgency: z.object({
    min: z.number().min(-1).optional(),   // -1 = no urgency
    max: z.number().optional(),
  }).optional(),
  // Tags — "any" matches any tag, empty = all
  tags: z.union([z.array(z.string()), z.boolean()]).optional(),
  // Composite search — OR logic
  search: z.string().optional(),
  // Priority
  priority: z.enum(["H", "M", "L"]).optional(),
  // Project
  project: z.string().optional(),
  limit: z.number().min(1).max(500).optional(),
  offset: z.number().min(0).optional(),
});
```

#### 1.2 Extend `listTasks` input

```ts
export const listTasks = defineRpc({
  name: "tw.dashboard.tasks.list",
  input: FilterParams,   // <-- extend from simple to rich params
  output: z.object({ tasks: z.array(taskSchema), total: z.number() }),
});
```

#### 1.3 New `DashboardStats` schema

```ts
export const DashboardStats = z.object({
  total: z.number(),
  count: z.object({
    pending: z.number(),
    waiting: z.number(),
    completed: z.number(),
    overdue: z.number(),
    dueToday: z.number(),
    todayCompleted: z.number(),
  }),
  byProject: z.array(z.object({ project: z.string(), count: z.number() })),
  byPriority: z.object({ H: z.number(), M: z.number(), L: z.number(), none: z.number() }),
  byStatus: z.object({ pending: z.number(), waiting: z.number(), completed: z.number() }),
  byUrgencyBucket: z.object({
    critical: z.number(),  // urgency >= 5
    high: z.number(),     // urgency 3-4
    medium: z.number(),   // urgency 1-2
    low: z.number(),      // urgency 0 or -1 (none)
  }),
  avgUrgency: z.number(),
  upcoming: z.array(z.object({
    uuid: z.string(),
    description: z.string(),
    due: z.string(),
    urgency: z.number(),
  })).max(5),
});
```

#### 1.4 New compound `getDashboard` RPC

```ts
export const getDashboard = defineRpc({
  name: "tw.dashboard.get",
  input: z.object({
    filter: FilterParams.optional(),
    // Fetch only first page of stats summary (for header)
    statsQuick: z.boolean().optional(),
  }),
  output: z.object({
    tasks: z.array(taskSchema),
    stats: DashboardStats,
    filterMeta: z.object({
      projects: z.array(z.string()),
      tags: z.array(z.string()),
      urgencyRange: z.object({ min: z.number(), max: z.number() }),
    }),
  }),
});
```

---

### 2. Server Handler (`server/tw.server.ts`)

#### 2.1 Add memo cache

```ts
// Cache task export for 5 seconds to coalesce rapid calls
let cache: { timestamp: number; data: any[] } | null = null;
const CACHE_TTL_MS = 5000;

function getCachedAll(): any[] {
  const now = Date.now();
  if (cache && now - cache.timestamp < CACHE_TTL_MS) return cache.data;
  cache = { timestamp: now, data: loadAll() };
  return cache.data;
}

// Invalidate on task mutation
export function invalidateCache() { cache = null; }
```

#### 2.2 Extend `applyFilters`

```ts
function applyFilters(all: any[], input: z.infer<typeof FilterParams>): any[] {
  let filtered = all;
  
  // Status buckets
  if (input.status && input.status !== "all") {
    if (input.status === "active") {
      // pending + (has active tag OR urgency > 0)
      filtered = filtered.filter(t => 
        t.status === "pending" && 
        ((t.tags || []).some((tag: string) => ACTIVE_TAGS.has(tag.toLowerCase())) || t.urgency > 0)
      );
    } else {
      filtered = filtered.filter(t => String(t.status || "pending") === input.status);
    }
  }
  
  // Due ranges
  if (input.due?.today) {
    const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    if (input.due.today === "overdue") {
      filtered = filtered.filter(t => t.status === "pending" && t.due && String(t.due).slice(0, 8) < todayStr);
    } else if (input.due.today === "today") {
      filtered = filtered.filter(t => t.status === "pending" && t.due && String(t.due).slice(0, 8) === todayStr);
    } else if (input.due.today === "week") {
      const weekLater = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10).replace(/-/g, "");
      filtered = filtered.filter(t => t.status === "pending" && t.due && String(t.due).slice(0, 8) <= weekLater);
    }
  }
  
  // Urgency buckets
  if (input.urgency) {
    filtered = filtered.filter(t => {
      const u = t.urgency ?? -1;
      return u >= (input.urgency!.min ?? -1) && u <= (input.urgency!.max ?? 99);
    });
  }
  
  // Tags (any match)
  if (input.tags && Array.isArray(input.tags) && input.tags.length) {
    const set = new Set(input.tags.map(t => t.toLowerCase()));
    filtered = filtered.filter(t => (t.tags || []).some((tag: string) => set.has(tag.toLowerCase())));
  }
  
  // Text search (composite: desc OR project OR tag OR uuid)
  if (input.search?.trim()) {
    const q = input.search.toLowerCase();
    filtered = filtered.filter(t =>
      String(t.description || "").toLowerCase().includes(q) ||
      String(t.project || "").toLowerCase().includes(q) ||
      (t.tags || []).some((tag: string) => String(tag).toLowerCase().includes(q)) ||
      String(t.uuid || "").toLowerCase().includes(q)
    );
  }
  
  // Project, priority (as before)
  if (input.project) filtered = filtered.filter(t => String(t.project || "") === input.project);
  if (input.priority) filtered = filtered.filter(t => String(t.priority || "") === input.priority);
  
  return filtered;
}
```

#### 2.3 New `handleGetDashboard`

```ts
export function handleGetDashboard(input: z.infer<typeof getDashboard>["__config"]["input"]) {
  try {
    const all = getCachedAll();
    const tasks = applyFilters(all, input.filter || {});
    const sorted = [...tasks].sort((a, b) => (b.urgency || 0) - (a.urgency || 0));
    const limit = input.filter?.limit ?? 200;
    const offset = input.filter?.offset ?? 0;
    const paginated = sorted.slice(offset, offset + limit);
    
    // Stats from fresh export (or use cached)
    const stats = computeStats(all, input.filter);
    
    // Filter metadata
    const projects = new Set<string>();
    const tags = new Set<string>();
    let minU = 99, maxU = -1;
    for (const t of all) {
      if (t.project) projects.add(t.project);
      (t.tags || []).forEach(tag => tags.add(tag));
      const u = t.urgency ?? -1;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
    }
    
    return {
      tasks: paginated.map(mapTask),
      stats,
      filterMeta: {
        projects: Array.from(projects).sort((a,b) => a.localeCompare(b)),
        tags: Array.from(tags).sort(),
        urgencyRange: { min: minU, max: maxU },
      },
    };
  } catch (e: any) {
    console.error("[tw.dashboard] failed:", e?.message || e);
    return { tasks: [], stats: getEmptyStats(), filterMeta: { projects: [], tags: [], urgencyRange: { min: 0, max: 0 } } };
  }
}
```

#### 2.4 Update `computeStats` (extract from `handleGetStats`)

```ts
function computeStats(all: any[], filter?: z.infer<typeof FilterParams>) {
  const base = applyFilters(all, filter || {});
  let pending = 0, waiting = 0, completed = 0, todayCompleted = 0;
  const byProject = new Map<string, number>();
  const byPriority = { H: 0, M: 0, L: 0, none: 0 };
  const byStatus = { pending: 0, waiting: 0, completed: 0 };
  const byUrgencyBucket = { critical: 0, high: 0, medium: 0, low: 0 };
  let overdue = 0, dueToday = 0, sumUrgency = 0, count = 0;
  const upcoming: any[] = [];
  
  const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10).replace(/-/g, "");
  
  for (const t of base) {
    if (t.status === "pending") pending++;
    else if (t.status === "waiting") waiting++;
    else if (t.status === "completed") {
      completed++;
      if (String(t.modified || "").slice(0, 8).replace(/-/g, "") === todayStr) todayCompleted++;
    }
    
    const proj = t.project || "—";
    byProject.set(proj, (byProject.get(proj) || 0) + 1);
    
    const p = t.priority;
    if (p === "H") byPriority.H++;
    else if (p === "M") byPriority.M++;
    else if (p === "L") byPriority.L++;
    else byPriority.none++;
    
    byStatus[t.status || "pending"] = (byStatus[t.status || "pending"] || 0) + 1;
    
    const u = t.urgency ?? -1;
    sumUrgency += u;
    count++;
    if (u >= 5) byUrgencyBucket.critical++;
    else if (u >= 3) byUrgencyBucket.high++;
    else if (u > 0) byUrgencyBucket.medium++;
    else byUrgencyBucket.low++;
    
    // Due calculations
    if (t.status === "pending" && t.due) {
      const dueDate = String(t.due).slice(0, 8);
      if (dueDate < todayStr) overdue++;
      else if (dueDate === todayStr) dueToday++;
      
      // Upcoming (due within 7 days)
      if (dueDate < tomorrow || dueDate === todayStr) {
        upcoming.push({ ...t, urgency: u });
      }
    }
  }
  
  const topProjects = Array.from(byProject.entries())
    .map(([project, count]) => ({ project, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
  
  return {
    total: base.length,
    count: { pending, waiting, completed, overdue, dueToday, todayCompleted },
    byProject: topProjects,
    byPriority,
    byStatus,
    byUrgencyBucket,
    avgUrgency: count ? Math.round((sumUrgency / count) * 10) / 10 : 0,
    upcoming: upcoming.sort((a, b) => (b.urgency || 0) - (a.urgency || 0)).slice(0, 5).map(t => ({
      uuid: t.uuid, description: t.description, due: t.due, urgency: t.urgency
    })),
  };
}
```

---

### 3. Client State Plan (`client/main.tsx`)

#### 3.1 Replace dual polling with single `getDashboard` call

```ts
// Import new RPC
import { getDashboard, type FilterParams } from "../shared/contracts.shared";

const callDashboard = useRpc(getDashboard);

// Debounced filter state
const [filters, setFilters] = useState<FilterParams>({});
const [search, setSearch] = useState("");
const [projectFilter, setProjectFilter] = useState<string | null>(null);
const [priorityFilter, setPriorityFilter] = useState<"H" | "M" | "L" | null>(null);

// Memoize combined filters
const activeFilters = useMemo<FilterParams>(() => ({
  ...filters,
  search: search.trim() || undefined,
  project: projectFilter || undefined,
  priority: priorityFilter || undefined,
}), [filters, search, projectFilter, priorityFilter]);

// Single dashboard fetch with manual polling (replaces listTasks + getStats)
const [dashboardData, setDashboardData] = useState<{ tasks: Task[]; stats: any; filterMeta: any } | null>(null);
const [dashError, setDashError] = useState<string | null>(null);
const [dashLoading, setDashLoading] = useState(false);

const fetchDashboard = useCallback(async () => {
  setDashLoading(true);
  try {
    const res = await callDashboard({ filter: activeFilters });
    setDashboardData(res);
    setDashError(null);
  } catch (e: any) {
    setDashError(String(e?.message || e));
  } finally {
    setDashLoading(false);
  }
}, [callDashboard, JSON.stringify(activeFilters)]);

// Single 12s poll replaces dual 12s + 15s polling
useEffect(() => { fetchDashboard(); }, [fetchDashboard]);
useEffect(() => {
  const id = setInterval(fetchDashboard, 12000);
  return () => clearInterval(id);
}, [fetchDashboard]);

const tasks = dashboardData?.tasks ?? [];
const stats = dashboardData?.stats ?? null;
const filterMeta = dashboardData?.filterMeta ?? null;
```

#### 3.2 Mobile-optimized polling

```ts
// Single polling effect
useEffect(() => {
  const controller = new AbortController();
  // Fetch with deduplication handled server-side
  callDashboard({ filter: activeFilters, statsQuick: false }).then(setData).catch(setError);
  return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [JSON.stringify(activeFilters)]);
```

#### 3.3 Filter UI enhancements

```ts
// Urgency bucket filter chips
const URGENCY_LABELS = [
  { key: "critical", label: "Critical (5+)" },
  { key: "high", label: "High (3-4)" },
  { key: "medium", label: "Med (1-2)" },
  { key: "low", label: "Low (0/-)" },
] as const;

// Due range quick buttons
const DUE_TABS = [
  { key: "overdue", label: "Overdue", value: "overdue" as const },
  { key: "today", label: "Today", value: "today" as const },
  { key: "week", label: "This Week", value: "week" as const },
] as const;
```

#### 3.4 Stats header rendering

```tsx
// Stats header (compact mode)
<Text style={{ fontSize: 12 }}>
  {stats ? 
    `${stats.count.pending} open · ${stats.count.overdue} overdue · ⧗ ${stats.avgUrgency}` : 
    `${total} tasks`
  }
</Text>
```

---

## Performance Analysis

| Metric | Current | Proposed |
|--------|---------|----------|
| Shell spawns/min | ~10 (dual poll) | ~1 (single poll) |
| JSON over wire | ~30KB/task × 200 = 6MB every 12s | Same per poll, but single call |
| Client CPU (filtering) | O(n) per render on 200 items | O(n) only on filter change |
| Stats compute | O(n) × 2 calls (tasks + stats) | O(n) once in compound call |
| Mobile battery | Higher (double shell) | Lower (single shell + caching) |

**Cache benefit:** 5s TTL means 2-3 rapid polls (e.g., manual refresh + auto) hit cache, saving 2-3 shell spawns.

---

## Migration Path

### v0.4.0-dev (this proposal)
1. Add `getDashboard` RPC (backward compatible)
2. Update `listTasks` filter params
3. Extend `getStats` output

### v0.5.0
1. Deprecate separate `listTasks`/`getStats` polling
2. Client switches to `getDashboard`
3. Remove in-memory `visibleTasks` filtering (server does it)

### v0.6.0 (TaskChampion sync integration)
1. Pass `FilterParams` directly to TaskChampion query DSL
2. Add `syncStatus` field to stats (behind/remote)

---

## Open Questions

1. **Cache TTL:** 5s balances responsiveness vs shell load. Could make configurable via env var.
2. **Pagination:** `limit`/`offset` support ready but not exposed in UI. Add if task count grows >500.
3. **Tag mode:** Currently `tags: string[]` is "any match". Could add `tagsMode: "all" | "any"` for AND/OR logic.

---

## Files to Modify

1. `shared/contracts.shared.ts` — add `FilterParams`, extend `listTasks`, add `getDashboard`, extend `DashboardStats`
2. `server/tw.server.ts` — add cache, extend `applyFilters`, new `handleGetDashboard`, refactored `computeStats`
3. `server/index.server.ts` — register `getDashboard`, `invalidateCache` on mutations
4. `client/main.tsx` — migrate to `getDashboard`, add filter UI for due/urgency/tags, unify polling