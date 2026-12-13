// index.server.ts — Server contribution for tunnel-command-center.
// Read-only by default: health checks probe via shell (wg show, ip link, curl,
// getent) and never call paseo-wg RPC. Rotation handlers are DEAD CODE unless
// the single-owner marker exists (see shared/rotation.ts).
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  healthCheckRpc,
  healthHistoryRpc,
  healthStatusRpc,
  rotateDryRunRpc,
  rotateConfirmRpc,
  rotateStatusRpc,
  rollbackRpc,
  scheduleSetupRpc,
  tunnelSettingsSchema,
  type TunnelSettings,
} from "./shared/rpc.js";
import {
  runHealthCheck,
  getHealthHistory,
  getHealthSnapshot,
} from "./shared/health.js";
import {
  rotateDryRun,
  rotateConfirm,
  rotateStatus,
  rollback,
} from "./shared/rotation.js";
import {
  checkDualWriter,
} from "./shared/safety.js";
import { STATE_DIR } from "./shared/state.js";

const SETTINGS_ID = "tunnel-command-center";

// Load host-scoped settings. In a real deployment these come from
// server.registerSettings; here we read from a settings file if present,
// falling back to schema defaults.
let settings: TunnelSettings = {
  integrationEnabled: false,
  circuitBreakerThreshold: 3,
  healthCheckIntervalMinutes: 10,
  rotationCooldownSeconds: 480,
  autoRollback: true,
  pageInsteadOfRotate: true,
  externalCallTimeoutMs: 15000,
  maxConcurrentCalls: 10,
};

function loadSettings(): void {
  const settingsFile = `${STATE_DIR}/tunnel-command-center-settings.json`;
  try {
    const raw = require("fs").readFileSync(settingsFile, "utf8");
    const parsed = JSON.parse(raw);
    settings = { ...settings, ...parsed };
  } catch {
    // defaults
  }
}

export default function contribute(server: PluginServerContext) {
  loadSettings();

  // Register host-scoped settings so an operator can enable integration.
  server.registerSettings({
    id: SETTINGS_ID,
    version: 1,
    scope: "host",
    schema: tunnelSettingsSchema,
  });

  // Reload settings when they change.
  const settingsFile = `${STATE_DIR}/tunnel-command-center-settings.json`;
  const fs = require("fs");
  fs.watchFile(settingsFile, { interval: 5000 }, () => {
    try {
      const raw = fs.readFileSync(settingsFile, "utf8");
      settings = { ...settings, ...JSON.parse(raw) };
    } catch {
      // keep previous
    }
  });

  // ------------------------------------------------------------------
  // Health check (read-only shell path; no paseo-wg RPC)
  // ------------------------------------------------------------------
  server.handle(
    healthCheckRpc,
    ((async (input: any, _context: any) => {
      const result = runHealthCheck({
        full: input.full,
        timeoutMs: settings.externalCallTimeoutMs,
      });
      return result;
    }) as any),
  );

  server.handle(
    healthHistoryRpc,
    ((async (input: any) => {
      const entries = getHistory(input.limit);
      return { entries, count: entries.length };
    }) as any),
  );

  server.handle(
    healthStatusRpc,
    ((async () => {
      const snap = getHealthSnapshot();
      return {
        activeTunnel: snap.activeTunnel ?? null,
        exitIp: snap.exitIp ?? null,
        routesOk: true,
        statusOk: snap.activeTunnel !== null,
        cooldownRemainingS: snap.cooldownRemainingS,
        circuitBreaker: snap.breaker,
        lastCheckTs: snap.timestamp,
        lastCheckStatus: snap.activeTunnel ? "HEALTHY" : "UNKNOWN",
      };
    }) as any),
  );

  // ------------------------------------------------------------------
  // Rotation coordinator (DEAD CODE unless single-owner marker present)
  // ------------------------------------------------------------------
  server.handle(
    rotateDryRunRpc,
    ((async () => {
      // Gate: refuse if paseo-wg and Lane A both enabled.
      const dual = checkDualWriter();
      if (dual.bothEnabled) {
        return {
          ok: false,
          output: "",
          plan: "",
          currentTunnel: null,
          targetTunnel: "",
          cooldownRemainingS: 0,
          flockHeld: false,
          timestamp: new Date().toISOString(),
          gated: false,
          dualWriter: {
            paseoWgEnabled: dual.paseoWgEnabled,
            laneAEnabled: dual.laneAEnabled,
            bothEnabled: true,
          },
        };
      }
      return rotateDryRun(settings.integrationEnabled);
    }) as any),
  );

  server.handle(
    rotateConfirmRpc,
    ((async (input: any) => {
      const dual = checkDualWriter();
      if (dual.bothEnabled) {
        return {
          ok: false,
          output: "",
          rotatedTo: null,
          previousTunnel: null,
          rollbackSnapshot: null,
          postRotationHealth: null,
          rolledBack: false,
          timestamp: new Date().toISOString(),
          gated: false,
          dualWriter: {
            paseoWgEnabled: dual.paseoWgEnabled,
            laneAEnabled: dual.laneAEnabled,
            bothEnabled: true,
          },
        };
      }
      return rotateConfirm({
        confirm: input.confirm,
        integrationEnabled: settings.integrationEnabled,
        autoRollback: settings.autoRollback,
      });
    }) as any),
  );

  server.handle(
    rotateStatusRpc,
    ((async () => {
      const status = rotateStatus();
      return {
        lastRotated: status.lastRotated,
        cooldownRemainingS: status.cooldownRemainingS,
        deadProfiles: status.deadProfiles,
        lockPath: status.lockPath,
        lockHeld: status.lockHeld,
        nextProfile: status.nextProfile,
        timestamp: status.timestamp,
        dualWriter: status.dualWriter,
      };
    }) as any),
  );

  server.handle(
    rollbackRpc,
    ((async () => {
      const result = rollback();
      return {
        ok: result.ok,
        output: result.output,
        revertedTo: result.revertedTo,
        snapshotPath: result.snapshotPath,
        timestamp: result.timestamp,
      };
    }) as any),
  );

  // ------------------------------------------------------------------
  // Schedule setup (informational; schedule creation is a host operation)
  // ------------------------------------------------------------------
  server.handle(
    scheduleSetupRpc,
    ((async (input: any) => {
      const cron = `*/${input.intervalMinutes} * * * *`;
      return {
        ok: true,
        scheduleId: null,
        cron,
        message:
          "Schedule-driven health checks are configured via paseo schedule " +
          "create targeting this plugin's health-check surface. Cron: " +
          cron +
          ". Set integrationEnabled=true to allow rotation actions.",
      };
    }) as any),
  );

  console.log(
    "Plugin ready: tunnel-command-center server (health check, rotation " +
    "coordinator [dead code until single-owner marker], rollback, settings)",
  );
  return () => {
    fs.unwatchFile(settingsFile);
  };
}

function getHistory(limit: number) {
  const entries = getHealthHistory(limit);
  return entries.map((e) => ({
    ts: e.ts,
    activeTunnel: e.activeTunnel,
    exitIp: e.exitIp,
    exitIpV6: e.exitIpV6,
    routesOk: e.routesOk,
    statusOk: e.statusOk,
    tunnelFunctional: e.tunnelFunctional,
    cooldownRemainingS: e.cooldownRemainingS,
    notes: e.notes,
  }));
}
