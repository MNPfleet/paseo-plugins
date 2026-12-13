import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// Health score contract
export const dashboardHealth = defineRpc({
  name: "dashboard.health",
  input: z.object({}),
  output: z.object({
    score: z.number().min(0).max(100),
    status: z.enum(["healthy", "degraded", "down"]),
    components: z.array(z.object({
      name: z.string(),
      status: z.enum(["ok", "degraded", "down"]),
      score: z.number().min(0).max(100),
      details: z.string().optional(),
    })),
  }),
});

// System info contract — enriched for Server tab: loadavg, arch + vpn wireguard
export const dashboardSystemInfo = defineRpc({
  name: "dashboard.system_info",
  input: z.object({}),
  output: z.object({
    hostname: z.string(),
    platform: z.string(),
    arch: z.string().optional(),
    uptime: z.number(),
    loadavg: z.array(z.number()).optional(),
    cpu: z.object({
      cores: z.number(),
      usage: z.number().min(0).max(100),
      loadavg: z.array(z.number()).optional(),
    }),
    memory: z.object({
      total: z.number(),
      used: z.number(),
      free: z.number(),
      usage: z.number().min(0).max(100),
    }),
    disk: z.object({
      total: z.number(),
      used: z.number(),
      free: z.number(),
      usage: z.number().min(0).max(100),
    }),
    vpn: z.object({
      active: z.boolean(),
      interface: z.string().optional(),
      interfaces: z.array(z.string()).optional(),
    }).optional(),
  }),
});

// Services contract - health via curl/healthz, enriched with version/uptime/lastCheck + lastAccess
export const dashboardServices = defineRpc({
  name: "dashboard.services",
  input: z.object({}),
  output: z.array(z.object({
    name: z.string(),
    status: z.enum(["running", "stopped", "error", "failed"]),
    pid: z.number().optional(),
    uptime: z.number().optional(),
    version: z.string().optional(),
    details: z.string().optional(),
    category: z.string().optional(),
    healthUrl: z.string().optional(),
    latencyMs: z.number().optional(),
    lastCheck: z.string().optional(),
    // enriched systemd/port/log fields (server pushes as any-compatible)
    description: z.string().optional(),
    priority: z.number().optional(),
    systemdActive: z.string().optional(),
    restartCount: z.number().optional(),
    memoryMb: z.number().optional(),
    listening: z.string().optional(),
    port: z.number().optional(),
    lastLog: z.string().optional(),
    checkCmd: z.string().optional(),
    httpCode: z.string().optional(),
    lastAccess: z.string().optional(),
    lastAccessRelative: z.string().optional(),
  })),
});

// Detailed systemctl services
export const dashboardSystemServices = defineRpc({
  name: "dashboard.system_services",
  input: z.object({}),
  output: z.array(z.object({
    name: z.string(),
    load: z.string(),
    active: z.string(),
    sub: z.string(),
    description: z.string(),
    category: z.string(),
  })),
});

// Service restart contract
export const dashboardRestartService = defineRpc({
  name: "dashboard.restart_service",
  input: z.object({ name: z.string() }),
  output: z.object({
    success: z.boolean(),
    message: z.string(),
  }),
});

// Container control
export const dashboardContainerAction = defineRpc({
  name: "dashboard.container_action",
  input: z.object({ name: z.string(), action: z.enum(["start","stop","restart"]) }),
  output: z.object({ success: z.boolean(), message: z.string() }),
});

// Containers contract
export const dashboardContainers = defineRpc({
  name: "dashboard.containers",
  input: z.object({}),
  output: z.array(z.object({
    name: z.string(),
    image: z.string(),
    status: z.enum(["running", "stopped", "error"]),
    ports: z.array(z.string()),
    uptime: z.number().optional(),
  })),
});

// GPU contract
export const dashboardGpu = defineRpc({
  name: "dashboard.gpu",
  input: z.object({}),
  output: z.object({
    available: z.boolean(),
    name: z.string().optional(),
    driver: z.string().optional(),
    vram: z.object({
      total: z.number().optional(),
      used: z.number().optional(),
      free: z.number().optional(),
    }).optional(),
    temperature: z.number().optional(),
    utilization: z.number().optional(),
  }),
});

// Ollama contract
export const dashboardOllama = defineRpc({
  name: "dashboard.ollama",
  input: z.object({}),
  output: z.object({
    status: z.enum(["running", "stopped", "unavailable"]),
    models: z.array(z.object({
      name: z.string(),
      size: z.number(),
      modified: z.string(),
    })),
    vramUsed: z.number().optional(),
  }),
});

// Logs contract
export const dashboardLogs = defineRpc({
  name: "dashboard.logs",
  input: z.object({
    source: z.enum(["daemon", "system", "custom"]),
    lines: z.number().min(1).max(1000).default(100),
    filter: z.string().optional(),
  }),
  output: z.array(z.object({
    timestamp: z.string(),
    level: z.enum(["info", "warn", "error", "debug"]),
    message: z.string(),
  })),
});

// Schedules contract
export const dashboardSchedules = defineRpc({
  name: "dashboard.schedules",
  input: z.object({}),
  output: z.array(z.object({
    id: z.string(),
    name: z.string(),
    cron: z.string(),
    timezone: z.string().optional(),
    status: z.string(),
    nextRun: z.string().optional(),
    target: z.string().optional(),
  })),
});

// Workspaces contract
export const dashboardWorkspaces = defineRpc({
  name: "dashboard.workspaces",
  input: z.object({}),
  output: z.array(z.object({
    id: z.string(),
    name: z.string(),
    project: z.string(),
    status: z.string(),
    branch: z.string().optional(),
  })),
});

// Control Center - protocols & hierarchy


export const dashboardAgents = defineRpc({
  name: "dashboard.agents",
  input: z.object({}),
  output: z.array(z.object({
    id: z.string(),
    title: z.string().nullable().optional(),
    provider: z.string(),
    model: z.string().nullable().optional(),
    status: z.string(),
    workspaceId: z.string(),
    cwd: z.string().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
    requiresAttention: z.boolean().optional(),
  })),
});



export const dashboardSpeak = defineRpc({
  name: "dashboard.speak",
  input: z.object({ text: z.string().min(1).max(4000) }),
  output: z.object({ success: z.boolean(), audioBase64: z.string().optional(), mimeType: z.string().optional(), message: z.string().optional() }),
});

export const dashboardAutopilot = defineRpc({
  name: "dashboard.autopilot",
  input: z.object({}),
  output: z.object({
    committed_line: z.number(),
    states: z.record(z.string(), z.number()),
    needHuman: z.number(),
    blockedAlerts: z.number(),
    tasks: z.array(z.object({
      key: z.string(),
      status: z.string(),
      desc: z.string().optional(),
      attempts: z.number().optional(),
      dispatches: z.number().optional(),
      stuck: z.boolean().optional(),
      since: z.number().optional(),
    })),
    journalTail: z.array(z.object({ ts: z.string(), event: z.string(), line: z.number().optional(), task_id: z.string().nullable().optional() })),
    updatedAt: z.string(),
  }),
});

export const dashboardPrograms = defineRpc({
  name: "dashboard.programs",
  input: z.object({}),
  output: z.array(z.object({
    name: z.string(),
    projectId: z.string().optional(),
    path: z.string().optional(),
    total: z.number(),
    pending: z.number(),
    completed: z.number(),
    progress: z.number().min(0).max(100),
    workspaces: z.number(),
    agents: z.object({ total: z.number(), running: z.number() }),
  })),
});


export const dashboardBrief = defineRpc({
  name: "dashboard.brief",
  input: z.object({ name: z.string().optional() }),
  output: z.object({
    morningDigest: z.string(),
    techBrief: z.string(),
    weeklyBrief: z.string(),
    updatedAt: z.string(),
    actionable: z.object({ morning: z.array(z.string()), tech: z.array(z.string()), weekly: z.array(z.string()) }).optional(),
    availableBriefs: z.array(z.object({ id: z.string(), name: z.string(), path: z.string(), modified: z.string().optional(), preview: z.string().optional() })).optional(),
    selectedBrief: z.object({ id: z.string(), name: z.string(), content: z.string(), modified: z.string().optional() }).nullable().optional(),
  }),
});

export const dashboardControlCenter = defineRpc({
  name: "dashboard.control_center",
  input: z.object({}),
  output: z.object({
    hierarchy: z.object({
      globalMain: z.string(),
      ceo: z.string(),
      quality: z.string(),
      coordinators: z.number(),
      workspaces: z.number(),
    }),
    schedules: z.object({ total: z.number(), active: z.number(), completed: z.number() }),
    agents: z.object({ total: z.number(), running: z.number() }),
    protocols: z.array(z.object({ name: z.string(), path: z.string(), description: z.string() })),
  }),
});


// Taskwarrior contracts — inbox-enhanced: blocked toggle + search + entry/modified + count + due + actionable brief
export const dashboardTasks = defineRpc({
  name: "dashboard.tasks",
  input: z.object({ filter: z.enum(["pending","all"]).default("pending"), search: z.string().optional() }),
  output: z.object({ tasks: z.array(z.object({
    id: z.number(),
    uuid: z.string(),
    description: z.string(),
    project: z.string().optional(),
    status: z.string(),
    urgency: z.number().optional(),
    priority: z.string().optional(),
    tags: z.array(z.string()).optional(),
    due: z.string().optional(),
    entry: z.string().optional(),
    modified: z.string().optional(),
  })), count: z.number().optional() }),
});

export const dashboardTaskAdd = defineRpc({
  name: "dashboard.task_add",
  input: z.object({ description: z.string().min(1), project: z.string().optional(), priority: z.enum(["H","M","L"]).optional(), blocked: z.boolean().optional(), due: z.string().optional() }),
  output: z.object({ success: z.boolean(), message: z.string().optional(), uuid: z.string().optional() }),
});

export const dashboardTaskDone = defineRpc({
  name: "dashboard.task_done",
  input: z.object({ uuid: z.string() }),
  output: z.object({ success: z.boolean(), message: z.string().optional() }),
});

// ComfyUI usage - lightweight single-curl + filesystem fallback
export const dashboardComfyuiStats = defineRpc({
  name: "dashboard.comfyui_stats",
  input: z.object({}),
  output: z.object({
    totalRuns: z.number(),
    queueRemaining: z.number(),
    lastRunAt: z.string().nullable(),
    dailyRuns: z.number(),
    status: z.enum(["running","stopped","unavailable"]),
    recentOutputs: z.array(z.object({ name: z.string(), modified: z.string() })).optional(),
  }),
});

// Schedule control
export const dashboardToggleSchedule = defineRpc({
  name: "dashboard.toggle_schedule",
  input: z.object({ id: z.string(), action: z.enum(["pause","resume","run"]) }),
  output: z.object({ success: z.boolean(), message: z.string() }),
});

// VPN namespace status — which wg profile is active in vpnapp, host vs ns IP
export const dashboardVpnStatus = defineRpc({
  name: "dashboard.vpn_status",
  input: z.object({}),
  output: z.object({
    namespace: z.string(),
    activeProfile: z.string().nullable(),
    availableProfiles: z.array(z.string()),
    hostIp: z.string().optional(),
    nsIp: z.string().optional(),
    hostDefault: z.string().optional(),
    nsDefault: z.string().optional(),
    wgHandshake: z.string().optional(),
    wgTransfer: z.object({ rx: z.number(), tx: z.number() }).optional(),
    namespaceExists: z.boolean(),
    vethUp: z.boolean(),
  }),
});

// VPN profile switch
export const dashboardVpnSwitch = defineRpc({
  name: "dashboard.vpn_switch",
  input: z.object({ profile: z.enum(["wg0","wg1","wg2","wg3","wg4","wg5","wg6","wg7","wg8","off"]) }),
  output: z.object({ success: z.boolean(), message: z.string(), activeProfile: z.string().nullable() }),
});

// VPN history — session timeline per scope (namespace split-tunnel + host wg)
const vpnHistorySegment = z.object({
  profile: z.string(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  durationSecs: z.number(),
  endedBy: z.string().nullable(),
  ongoing: z.boolean(),
});

export const dashboardVpnHistory = defineRpc({
  name: "dashboard.vpn_history",
  input: z.object({ hours: z.number().min(1).max(168).default(24) }),
  output: z.object({
    generatedAt: z.string(),
    windowHours: z.number(),
    truncated: z.boolean(),
    namespace: z.array(vpnHistorySegment),
    host: z.array(vpnHistorySegment),
  }),
});

// Worktree & Workspace deep map — live from paseo + git + coordinator registry
export const dashboardWorktreeMap = defineRpc({
  name: "dashboard.worktree_map",
  input: z.object({}),
  output: z.object({
    generatedAt: z.string(),
    summary: z.object({
      projects: z.number(),
      workspaces: z.number(),
      worktrees_active: z.number(),
      worktree_dirs_total: z.number(),
      orphan_dirs: z.number(),
      coordinators: z.number(),
      agents_total: z.number(),
      agents_running: z.number(),
      schedules_total: z.number(),
      schedules_active: z.number(),
    }),
    projects: z.array(z.any()),
    workspaces: z.array(z.any()),
    worktrees: z.array(z.any()),
    orphanDirs: z.array(z.string()),
    allWorktreeDirs: z.array(z.string()),
    coordinatorRegistry: z.any(),
    agentsByCwd: z.record(z.string(), z.number()),
    schedules: z.array(z.any()),
  }),
});
