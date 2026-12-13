import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// Task shape — mirrors `task export` normalized, strict for Zod validation
const taskSchema = z.object({
  id: z.number(),
  uuid: z.string(),
  description: z.string(),
  project: z.string().optional(),
  status: z.string(),
  urgency: z.number().optional(),
  priority: z.string().optional(),
  tags: z.array(z.string()).optional(),
  entry: z.string().optional(),
  due: z.string().optional(),
  modified: z.string().optional(),
  annotations: z
    .array(z.object({ entry: z.string(), description: z.string() }))
    .optional(),
});

export { taskSchema };

export type Task = z.infer<typeof taskSchema>;

// --- Tasks ---
export const listTasks = defineRpc({
  name: "tw.dashboard.tasks.list",
  input: z.object({
    filter: z.enum(["pending", "waiting", "all"]).optional(),
    search: z.string().optional(),
    project: z.string().optional(),
    priority: z.enum(["H", "M", "L"]).optional(),
    limit: z.number().min(1).max(500).optional(),
  }),
  output: z.object({ tasks: z.array(taskSchema) }),
});

export const getBoard = defineRpc({
  name: "tw.dashboard.board.get",
  input: z.object({
    groupBy: z.enum(["project", "priority", "status"]).optional(),
    filter: z.enum(["pending", "all"]).optional(),
  }),
  output: z.object({
    groups: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
        tasks: z.array(taskSchema),
      })
    ),
    total: z.number(),
  }),
});

export const doneTask = defineRpc({
  name: "tw.dashboard.tasks.done",
  input: z.object({ uuid: z.string() }),
  output: z.object({ success: z.boolean(), message: z.string().optional() }),
});

export const addTask = defineRpc({
  name: "tw.dashboard.tasks.add",
  input: z.object({
    description: z.string().min(1),
    project: z.string().optional(),
    priority: z.enum(["H", "M", "L"]).optional(),
    tags: z.array(z.string()).optional(),
    due: z.string().optional(),
  }),
  output: z.object({ success: z.boolean(), message: z.string().optional(), uuid: z.string().optional() }),
});

export const updateTask = defineRpc({
  name: "tw.dashboard.tasks.update",
  input: z.object({
    uuid: z.string(),
    description: z.string().min(1).optional(),
    project: z.string().optional(),
    priority: z.enum(["H", "M", "L"]).nullable().optional(),
    due: z.string().optional(),
    tags: z.array(z.string()).optional(),
    adminToken: z.string().optional(),
  }),
  output: z.object({ success: z.boolean(), message: z.string().optional() }),
});

export const getStats = defineRpc({
  name: "tw.dashboard.stats.get",
  input: z.object({}),
  output: z.object({
    pending: z.number(),
    waiting: z.number(),
    completed: z.number(),
    total: z.number(),
    byProject: z.array(z.object({ project: z.string(), count: z.number() })),
    byPriority: z.object({ H: z.number(), M: z.number(), L: z.number(), none: z.number() }),
    overdue: z.number(),
    dueToday: z.number(),
  }),
});



// --- Dashboard ---

export const FilterParams = z.object({
  status: z.enum(["pending", "waiting", "completed", "all"]).optional(),
  dueToday: z.enum(["overdue", "today", "week"]).optional(),
  project: z.string().optional(),
  priority: z.enum(["H", "M", "L"]).optional(),
  tags: z.array(z.string()).optional(),
  search: z.string().optional(),
  limit: z.number().min(1).max(500).optional(),
});

export type FilterParams = z.infer<typeof FilterParams>;

export const DashboardStats = z.object({
  pending: z.number(),
  waiting: z.number(),
  completed: z.number(),
  total: z.number(),
  overdue: z.number(),
  dueToday: z.number(),
  todayCompleted: z.number(),
  byProject: z.array(z.object({ project: z.string(), count: z.number() })),
  projectSummary: z.array(z.object({ project: z.string(), total: z.number(), completed: z.number(), pending: z.number() })),
  byPriority: z.object({ H: z.number(), M: z.number(), L: z.number(), none: z.number() }),
  upcoming: z
    .array(
      z.object({
        uuid: z.string(),
        description: z.string(),
        due: z.string().optional(),
        urgency: z.number().optional(),
      })
    )
    .max(5),
});

export const getDashboard = defineRpc({
  name: "tw.dashboard.get",
  input: z.object({ filter: FilterParams.optional() }),
  output: z.object({
    tasks: z.array(taskSchema),
    stats: DashboardStats,
    filterMeta: z.object({
      projects: z.array(z.string()),
      tags: z.array(z.string()),
    }),
  }),
});

// --- Open Ports ---

export const getOpenPorts = defineRpc({
  name: "tw.dashboard.ports",
  input: z.object({}),
  output: z.object({
    ports: z.array(z.object({
      port: z.number(),
      protocol: z.string(),
      process: z.string(),
      state: z.string(),
      address: z.string().optional(),
    })),
  }),
});

// --- Network Stats ---

export const getNetworkStats = defineRpc({
  name: "tw.dashboard.network",
  input: z.object({}),
  output: z.object({
    interfaces: z.array(z.object({
      name: z.string(),
      rxBytes: z.number(),
      txBytes: z.number(),
      rxPackets: z.number(),
      txPackets: z.number(),
      rxErrors: z.number(),
      txErrors: z.number(),
    })),
    connections: z.object({
      tcpEstablished: z.number(),
      tcpListen: z.number(),
      tcpTimeWait: z.number(),
      tcpCloseWait: z.number(),
      udp: z.number(),
      total: z.number(),
    }),
    topPorts: z.array(z.object({
      port: z.number(),
      count: z.number(),
      process: z.string(),
    })),
  }),
});

// --- Measure (per-project activity + AB compare) ---

export const getMeasure = defineRpc({
  name: "tw.dashboard.measure",
  input: z.object({}),
  output: z.object({
    projects: z.array(z.object({
      project: z.string(),
      total: z.number(),
      pending: z.number(),
      waiting: z.number(),
      completed: z.number(),
      deleted: z.number(),
      completionPct: z.number(),
      overdue: z.number(),
      dueToday: z.number(),
      avgUrgency: z.number(),
      avgLeadDays: z.number(),
      completed7d: z.number(),
      annotationCount: z.number(),
      lastActivity: z.string().optional(),
    })),
    recentCompleted: z.array(z.object({
      uuid: z.string(),
      project: z.string(),
      description: z.string(),
      modified: z.string().optional(),
      leadDays: z.number().optional(),
    })),
    recentAnnotations: z.array(z.object({
      uuid: z.string(),
      project: z.string(),
      description: z.string(),
      entry: z.string(),
      text: z.string(),
    })),
    // Throughput sparkline: completions per local day, oldest first, today last.
    // Optional so old servers still parse (absent = no sparkline, not zero).
    completedByDay: z.array(z.number()).optional(),
  }),
});

// --- System Health ---

export const getSystemHealth = defineRpc({
  name: "tw.dashboard.health",
  input: z.object({}),
  output: z.object({
    cpu: z.number(),
    memUsed: z.number(),
    memTotal: z.number(),
    memPercent: z.number(),
    load1: z.number(),
    load5: z.number(),
    load15: z.number(),
    uptime: z.number(),
    diskUsed: z.number(),
    diskTotal: z.number(),
    diskPercent: z.number(),
    wgInterface: z.string(),
    wgUp: z.boolean(),
    tempCpuC: z.number(),
    tempDiskC: z.number(),
    // All connected disks. Optional: absent on old servers (card keeps old rows).
    disks: z.array(z.object({
      source: z.string(),
      mount: z.string(),
      total: z.number(),
      used: z.number(),
      percent: z.number(),
    })).optional(),
    // The 4TB external by filesystem label: true while the cable is in, even
    // unmounted. Lets the header tell unplugged apart from not-mounted.
    bigDiskPresent: z.boolean().optional(),
  }),
});

// --- Agent telemetry (fleet usage across workspaces) ---

// Every field below must be declared: zod strips undeclared output fields, which
// produced a plausible-looking but empty dashboard on tw.dashboard.health.

const agentTelemetry = z.object({
  id: z.string(),
  title: z.string(),
  provider: z.string(),
  model: z.string(),
  status: z.string(),
  attention: z.string().nullable(),
  workspaceId: z.string().nullable(),
  workspaceName: z.string(),
  cwd: z.string(),
  inputTokens: z.number(),
  cachedInputTokens: z.number(),
  outputTokens: z.number(),
  totalCostUsd: z.number(),
  contextUsed: z.number(),
  contextMax: z.number(),
  contextPercent: z.number().nullable(),
  department: z.string(),
  hasUsage: z.boolean(),
});

export const getAgents = defineRpc({
  name: "tw.dashboard.agents",
  input: z.object({
    view: z.enum(["all", "protocol"]).default("all"),
    workspaceId: z.string().nullable().default(null),
  }),
  output: z.object({
    agents: z.array(agentTelemetry),
    totals: z.object({
      agents: z.number(),
      inputTokens: z.number(),
      outputTokens: z.number(),
      contextPercent: z.number().nullable(),
    }),
    snapshotAt: z.string(),
    stale: z.boolean(),
    error: z.string().nullable(),
  }),
});
