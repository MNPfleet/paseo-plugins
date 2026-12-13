// shared/rpc.ts — RPC contracts for the tunnel-command-center plugin.
// All contracts are defined with zod schemas so both server handlers and
// client callers are type-checked. Method names follow the `tunnel.*` namespace.
import { z } from "zod";
import { defineRpc } from "@getpaseo/plugin";

// ---------------------------------------------------------------------------
// Tunnel health check
// ---------------------------------------------------------------------------

export const healthCheckRpc = defineRpc({
  name: "tunnel.health.check",
  input: z.object({
    /** When true, performs a full check including relay DNS resolution and
     *  public-IP fetch. When false (default), returns cached status quickly. */
    full: z.boolean().optional().default(false),
  }),
  output: z.object({
    ok: z.boolean(),
    status: z.enum(["HEALTHY", "UNHEALTHY", "DEGRADED", "UNKNOWN"]),
    activeTunnel: z.string().nullable(),
    exitIp: z.string().nullable(),
    exitIpV6: z.string().nullable().optional(),
    routesOk: z.boolean(),
    statusOk: z.boolean(),
    tunnelFunctional: z.boolean().optional(),
    cooldownRemainingS: z.number().int().nonnegative(),
    consecutiveFailures: z.number().int().nonnegative(),
    circuitBreaker: z.object({
      tripped: z.boolean(),
      threshold: z.number().int().nonnegative(),
      consecutiveFailures: z.number().int().nonnegative(),
      pageInsteadOfRotate: z.boolean(),
    }),
    recommendation: z.enum(["none", "dry-run", "confirm", "page", "manual-review"]).optional(),
    notes: z.string(),
    timestamp: z.string(),
    latencyMs: z.number().int().nonnegative(),
  }),
});

export const healthHistoryRpc = defineRpc({
  name: "tunnel.health.history",
  input: z.object({
    limit: z.number().int().positive().optional().default(50),
  }),
  output: z.object({
    entries: z.array(
      z.object({
        ts: z.string(),
        activeTunnel: z.string(),
        exitIp: z.string(),
        exitIpV6: z.string().optional(),
        routesOk: z.boolean(),
        statusOk: z.boolean(),
        tunnelFunctional: z.boolean().optional(),
        cooldownRemainingS: z.number().int().nonnegative().optional(),
        notes: z.string(),
      })
    ),
    count: z.number().int().nonnegative(),
  }),
});

export const healthStatusRpc = defineRpc({
  name: "tunnel.health.status",
  input: z.object({}),
  output: z.object({
    activeTunnel: z.string().nullable(),
    exitIp: z.string().nullable(),
    routesOk: z.boolean(),
    statusOk: z.boolean(),
    cooldownRemainingS: z.number().int().nonnegative(),
    circuitBreaker: z.object({
      tripped: z.boolean(),
      threshold: z.number().int().nonnegative(),
      consecutiveFailures: z.number().int().nonnegative(),
      pageInsteadOfRotate: z.boolean(),
    }),
    lastCheckTs: z.string().nullable(),
    lastCheckStatus: z.enum(["HEALTHY", "UNHEALTHY", "DEGRADED", "UNKNOWN"]).nullable(),
  }),
});

// ---------------------------------------------------------------------------
// Rotation coordinator
// ---------------------------------------------------------------------------

export const rotateDryRunRpc = defineRpc({
  name: "tunnel.rotate.dry-run",
  input: z.object({}),
  output: z.object({
    ok: z.boolean(),
    output: z.string(),
    plan: z.string(),
    currentTunnel: z.string().nullable(),
    targetTunnel: z.string(),
    cooldownRemainingS: z.number().int().nonnegative(),
    flockHeld: z.boolean().optional(),
    timestamp: z.string(),
  }),
});

export const rotateConfirmRpc = defineRpc({
  name: "tunnel.rotate.confirm",
  input: z.object({
    /** Safety gate: only proceed when true. Automated-path only; never set
     *  by a human operator directly. */
    confirm: z.boolean().default(false),
  }),
  output: z.object({
    ok: z.boolean(),
    output: z.string(),
    rotatedTo: z.string().nullable(),
    previousTunnel: z.string().nullable(),
    rollbackSnapshot: z.object({
      path: z.string(),
      createdAt: z.string(),
    }).optional(),
    postRotationHealth: z.object({
      ok: z.boolean(),
      status: z.enum(["HEALTHY", "UNHEALTHY", "DEGRADED", "UNKNOWN"]),
    }).optional(),
    rolledBack: z.boolean().optional(),
    timestamp: z.string(),
  }),
});

export const rotateStatusRpc = defineRpc({
  name: "tunnel.rotate.status",
  input: z.object({}),
  output: z.object({
    lastRotated: z.string().nullable(),
    cooldownRemainingS: z.number().int().nonnegative(),
    deadProfiles: z.array(z.string()),
    lockPath: z.string(),
    lockHeld: z.boolean(),
    nextProfile: z.string().nullable(),
    timestamp: z.string(),
  }),
});

export const rollbackRpc = defineRpc({
  name: "tunnel.rollback",
  input: z.object({}),
  output: z.object({
    ok: z.boolean(),
    output: z.string(),
    revertedTo: z.string().nullable(),
    snapshotPath: z.string().nullable(),
    timestamp: z.string(),
  }),
});

// ---------------------------------------------------------------------------
// Schedule setup
// ---------------------------------------------------------------------------

export const scheduleSetupRpc = defineRpc({
  name: "tunnel.schedule.setup",
  input: z.object({
    enabled: z.boolean().default(true),
    intervalMinutes: z.number().int().positive().min(1).max(1440).default(10),
  }),
  output: z.object({
    ok: z.boolean(),
    scheduleId: z.string().nullable(),
    cron: z.string(),
    message: z.string(),
  }),
});

// ---------------------------------------------------------------------------
// Settings schema (host-scoped, registered via registerSettings)
// ---------------------------------------------------------------------------

export const tunnelSettingsSchema = z.object({
  /** Integration gate: when false (default), the plugin ships inert. Rotation
   *  actions are disabled until an operator explicitly enables integration.
   *  Health checks remain read-only. */
  integrationEnabled: z.boolean().default(false),
  /** Circuit breaker: stop health checks after N consecutive failures. */
  circuitBreakerThreshold: z.number().int().min(1).max(20).default(3),
  /** Health check interval in minutes (used by the schedule). */
  healthCheckIntervalMinutes: z.number().int().min(1).max(1440).default(10),
  /** Rotation cooldown in seconds (mirrors wg-rotate.sh COOLDOWN_SECONDS). */
  rotationCooldownSeconds: z.number().int().min(0).max(86400).default(480),
  /** When true, auto-revert rotation if post-rotation health fails. */
  autoRollback: z.boolean().default(true),
  /** When true, page instead of rotating when circuit breaker is tripped. */
  pageInsteadOfRotate: z.boolean().default(true),
  /** Timeout in ms for external calls (curl, wg-rotate.sh, ip, wg). */
  externalCallTimeoutMs: z.number().int().min(1000).max(60000).default(15000),
  /** Max concurrent health check / rotation calls. */
  maxConcurrentCalls: z.number().int().min(1).max(100).default(10),
});

export type TunnelSettings = z.infer<typeof tunnelSettingsSchema>;
