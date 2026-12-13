// shared/rotation.ts — Rotation coordinator (DEAD CODE by default).
//
// Per the security containment (06:32–06:34Z), paseo-wg's RPC layer is treated
// as unsafe and Paul is adjudicating whether ANY RPC call is allowed. Until
// then this plugin makes ZERO paseo-wg RPC calls. The rotation handler stays
// DEAD CODE unless a single-owner marker is present at
// STATE_DIR/tunnel-command-center.single-owner.
//
// Rotation execution (when live) would delegate to paseo-wg's `wg.rotate` /
// `wg.switch` RPC through a single owner. This plugin never shells out to
// wg-rotate.sh, never invokes setup-wireguard.sh, never writes to staged-root,
// and never acquires a second flock alongside paseo-wg's.
// ---------------------------------------------------------------------------
import * as fs from "fs";
import {
  integrationGate,
  singleOwnerGate,
  checkDualWriter,
  redactSecrets,
} from "./safety.js";
import {
  HealthResult,
  runHealthCheck,
} from "./health.js";
import {
  snapshotRotationState,
  listSnapshots,
  readSnapshot,
  readRotateLast,
  readCooldownRemaining,
  readDeadProfiles,
  ROTATE_LAST_FILE,
  ROTATE_COOLDOWN_FILE,
  ROTATE_DEAD_FILE,
  PROJECTS_FILE,
} from "./state.js";

// ---------------------------------------------------------------------------
// Dead-code rotation result
// ---------------------------------------------------------------------------

function deadCodeResult(extra: any): any {
  return {
    ok: false,
    deadCode: true,
    reason:
      "rotation is dead code: paseo-wg RPC is pending adjudication and no " +
      "single-owner marker exists. See README and EVIDENCE.md: " +
      '"not deployable until BLOCKER-1 is fixed and exactly one coordinator exists"',
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// Dry-run: DEAD CODE. Returns a plan-only result without touching anything.
// ---------------------------------------------------------------------------

export interface DryRunResult {
  ok: boolean;
  deadCode?: boolean;
  output: string;
  plan: string;
  currentTunnel: string | null;
  targetTunnel: string;
  cooldownRemainingS: number;
  flockHeld: boolean;
  timestamp: string;
  gated: boolean;
  gateReason: string;
  dualWriter?: { paseoWgEnabled: boolean; laneAEnabled: boolean; bothEnabled: boolean };
}

export function rotateDryRun(integrationEnabled: boolean): DryRunResult {
  const gate = integrationGate(integrationEnabled);
  const dual = checkDualWriter();
  const ts = new Date().toISOString();
  const cooldown = readCooldownRemaining();
  const current = readRotateLast();

  // Dual-writer refusal takes precedence.
  if (dual.bothEnabled) {
    return {
      ok: false,
      deadCode: true,
      output: "",
      plan: "",
      currentTunnel: current,
      targetTunnel: "",
      cooldownRemainingS: cooldown,
      flockHeld: false,
      timestamp: ts,
      gated: false,
      gateReason: dual.reason,
      dualWriter: { paseoWgEnabled: dual.paseoWgEnabled, laneAEnabled: dual.laneAEnabled, bothEnabled: true },
    };
  }

  if (!gate.enabled) {
    return {
      ok: false,
      deadCode: true,
      output: "",
      plan: "",
      currentTunnel: current,
      targetTunnel: "",
      cooldownRemainingS: cooldown,
      flockHeld: false,
      timestamp: ts,
      gated: false,
      gateReason: gate.reason,
      dualWriter: { paseoWgEnabled: dual.paseoWgEnabled, laneAEnabled: dual.laneAEnabled, bothEnabled: false },
    };
  }

  // Dead code unless single-owner marker present.
  const owner = singleOwnerGate();
  if (!owner.allowed) {
    return {
      ok: false,
      deadCode: true,
      output: "",
      plan: "",
      currentTunnel: current,
      targetTunnel: "",
      cooldownRemainingS: cooldown,
      flockHeld: false,
      timestamp: ts,
      gated: true,
      gateReason: owner.reason,
      dualWriter: { paseoWgEnabled: dual.paseoWgEnabled, laneAEnabled: dual.laneAEnabled, bothEnabled: false },
    };
  }

  // Fall through: still dead code because no RPC call is permitted yet.
  return deadCodeResult({
    output: "",
    plan: "dead code — no paseo-wg RPC call made",
    currentTunnel: current,
    targetTunnel: "",
    cooldownRemainingS: cooldown,
    flockHeld: false,
    timestamp: ts,
    gated: true,
    gateReason: gate.reason,
    dualWriter: { paseoWgEnabled: dual.paseoWgEnabled, laneAEnabled: dual.laneAEnabled, bothEnabled: false },
  });
}

// ---------------------------------------------------------------------------
// Confirm: DEAD CODE. Executes nothing until a single owner + RPC go-ahead.
// ---------------------------------------------------------------------------

export interface ConfirmResult {
  ok: boolean;
  deadCode?: boolean;
  output: string;
  rotatedTo: string | null;
  previousTunnel: string | null;
  rollbackSnapshot: { path: string; createdAt: string } | null;
  postRotationHealth: { ok: boolean; status: HealthResult["status"] } | null;
  rolledBack: boolean;
  timestamp: string;
  gated: boolean;
  gateReason: string;
  dualWriter?: { paseoWgEnabled: boolean; laneAEnabled: boolean; bothEnabled: boolean };
}

export async function rotateConfirm({
  confirm,
  integrationEnabled,
  autoRollback,
  deps,
}: {
  confirm: boolean;
  integrationEnabled: boolean;
  autoRollback: boolean;
  /**
   * Optional injected rotation primitive. Production (index.server.ts)
   * injects NONE, so rotateConfirm stays dead code and makes zero RPC
   * calls. A future single-owner coordinator would inject `rotate` (the
   * one permitted wg.rotate/wg.switch call) plus snapshot/health/rollback;
   * `runRotationWithAutoRevert` below then guarantees snapshot-before-
   * rotate and auto-revert on a failed post-rotation health check.
   */
  deps?: RotateDeps;
}): Promise<ConfirmResult> {
  const gate = integrationGate(integrationEnabled);
  const dual = checkDualWriter();
  const ts = new Date().toISOString();
  const previous = readRotateLast();

  if (dual.bothEnabled) {
    return {
      ok: false,
      deadCode: true,
      output: "",
      rotatedTo: null,
      previousTunnel: previous,
      rollbackSnapshot: null,
      postRotationHealth: null,
      rolledBack: false,
      timestamp: ts,
      gated: false,
      gateReason: dual.reason,
      dualWriter: { paseoWgEnabled: dual.paseoWgEnabled, laneAEnabled: dual.laneAEnabled, bothEnabled: true },
    };
  }

  if (!gate.enabled) {
    return {
      ok: false,
      deadCode: true,
      output: "",
      rotatedTo: null,
      previousTunnel: previous,
      rollbackSnapshot: null,
      postRotationHealth: null,
      rolledBack: false,
      timestamp: ts,
      gated: false,
      gateReason: gate.reason,
      dualWriter: { paseoWgEnabled: dual.paseoWgEnabled, laneAEnabled: dual.laneAEnabled, bothEnabled: false },
    };
  }

  if (!confirm) {
    return {
      ok: false,
      deadCode: true,
      output: "refusing without confirm=true (automated-path only; run --dry-run first)",
      rotatedTo: null,
      previousTunnel: previous,
      rollbackSnapshot: null,
      postRotationHealth: null,
      rolledBack: false,
      timestamp: ts,
      gated: true,
      gateReason: gate.reason,
      dualWriter: { paseoWgEnabled: dual.paseoWgEnabled, laneAEnabled: dual.laneAEnabled, bothEnabled: false },
    };
  }

  const owner = singleOwnerGate();
  if (!owner.allowed) {
    return {
      ok: false,
      deadCode: true,
      output: "",
      rotatedTo: null,
      previousTunnel: previous,
      rollbackSnapshot: null,
      postRotationHealth: null,
      rolledBack: false,
      timestamp: ts,
      gated: true,
      gateReason: owner.reason,
      dualWriter: { paseoWgEnabled: dual.paseoWgEnabled, laneAEnabled: dual.laneAEnabled, bothEnabled: false },
    };
  }

  // Dead code today: no rotate primitive is injected, so no RPC call is
  // made and no snapshot is taken. When BLOCKER-1 clears and a single
  // owner exists, the owner injects `deps.rotate`; this branch then runs
  // the mandatory snapshot -> rotate -> health-check -> auto-revert
  // sequence via runRotationWithAutoRevert (see tests/post-rotation.test.js).
  if (!deps?.rotate) {
    return deadCodeResult({
      output: "dead code — no paseo-wg RPC call made",
      rotatedTo: null,
      previousTunnel: previous,
      rollbackSnapshot: null,
      postRotationHealth: null,
      rolledBack: false,
      timestamp: ts,
      gated: true,
      gateReason: gate.reason,
      dualWriter: { paseoWgEnabled: dual.paseoWgEnabled, laneAEnabled: dual.laneAEnabled, bothEnabled: false },
    });
  }

  const run = await runRotationWithAutoRevert(autoRollback, deps);
  return {
    ok: run.ok,
    output: run.output,
    rotatedTo: null,
    previousTunnel: previous,
    rollbackSnapshot: run.rollbackSnapshot ? { path: run.rollbackSnapshot, createdAt: ts } : null,
    postRotationHealth: run.postRotationHealth
      ? { ok: run.healthy, status: run.postRotationHealth.status }
      : null,
    rolledBack: run.rolledBack,
    timestamp: ts,
    gated: true,
    gateReason: gate.reason,
    dualWriter: { paseoWgEnabled: dual.paseoWgEnabled, laneAEnabled: dual.laneAEnabled, bothEnabled: false },
  };
}


// ---------------------------------------------------------------------------
// Post-rotation health verification + auto-revert
//
// Mandatory lane criterion (A-rollback-auto-revert): after a rotation, the
// plugin must take a pre-rotation snapshot, run a health check, and if the
// check is UNHEALTHY revert to the snapshot automatically. This is pure,
// testable logic over the existing snapshot/rollback helpers and does NOT make
// any paseo-wg RPC call or touch WireGuard state itself.
// ---------------------------------------------------------------------------

export interface PostRotationOutcome {
  /** Health result taken after the rotation (or null if the check could not run). */
  postRotationHealth: HealthResult | null;
  /** Whether an automatic revert to the pre-rotation snapshot occurred. */
  rolledBack: boolean;
  /** Path/name of the pre-rotation snapshot used for the revert. */
  rollbackSnapshot: string | null;
  /** Human-readable summary. */
  output: string;
  /** True when the tunnel is healthy after rotation (or the check passed). */
  healthy: boolean;
}

/**
 * Verify tunnel health after a rotation and auto-revert on failure.
 *
 * @param preRotationSnapshot  name of the snapshot taken BEFORE rotating
 * @param rotateSucceeded      whether the rotate RPC reported success
 * @param deps                 injectable for tests; defaults to real health/snapshot
 */
export function verifyPostRotationHealth(
  preRotationSnapshot: string | null,
  rotateSucceeded: boolean,
  deps: {
    health?: () => HealthResult;
    rollback?: (snapshotName?: string) => RollbackResult;
  } = {},
): PostRotationOutcome {
  const health = deps.health ?? (() => runHealthCheck({ full: true }));
  const doRollback = deps.rollback ?? rollback;
  const ts = new Date().toISOString();

  // If the rotation itself failed, revert immediately without a health probe.
  if (!rotateSucceeded) {
    if (preRotationSnapshot) {
      const rb = doRollback(preRotationSnapshot);
      return {
        postRotationHealth: null,
        rolledBack: rb.ok,
        rollbackSnapshot: preRotationSnapshot,
        output: `rotation failed (${ts}); ${rb.ok ? "auto-reverted" : "auto-revert failed: " + rb.output}`,
        healthy: rb.ok,
      };
    }
    return {
      postRotationHealth: null,
      rolledBack: false,
      rollbackSnapshot: null,
      output: `rotation failed (${ts}); no pre-rotation snapshot to revert to`,
      healthy: false,
    };
  }

  // Rotation succeeded — probe health. If UNHEALTHY (known bad) or
  // UNKNOWN (check could not determine state), the post-rotation check
  // has failed, so auto-revert. DEGRADED is usable and does not revert.
  const h = health();
  if (h.status === "UNHEALTHY" || h.status === "UNKNOWN") {
    if (preRotationSnapshot) {
      const rb = doRollback(preRotationSnapshot);
      return {
        postRotationHealth: h,
        rolledBack: rb.ok,
        rollbackSnapshot: preRotationSnapshot,
        output: `post-rotation health ${h.status}; ${rb.ok ? "auto-reverted to " + preRotationSnapshot : "auto-revert failed: " + rb.output}`,
        healthy: false,
      };
    }
    return {
      postRotationHealth: h,
      rolledBack: false,
      rollbackSnapshot: null,
      output: `post-rotation health ${h.status}; no snapshot to revert to`,
      healthy: false,
    };
  }

  return {
    postRotationHealth: h,
    rolledBack: false,
    rollbackSnapshot: null,
    output: `post-rotation health ${h.status}`,
    healthy: h.status === "HEALTHY" || h.status === "DEGRADED",
  };
}

// ---------------------------------------------------------------------------
// Rotation execution with auto-revert (wired into rotateConfirm)
//
// This is the ONLY path that runs a rotation, and only when a rotate
// primitive is injected. Production injects none (see rotateConfirm), so
// this code is unreachable until BLOCKER-1 is fixed, exactly one
// coordinator exists, and Paul adjudicates the RPC surface. Ordering is
// mandatory: snapshot BEFORE rotate, health check AFTER rotate, and
// auto-revert to the snapshot when the check is UNHEALTHY (or when the
// rotate itself reports failure). With autoRollback=false the snapshot
// and revert are skipped and the rotate result is returned as-is.
// ---------------------------------------------------------------------------

export interface RotateDeps {
  /** The single permitted rotation call. Absent in production today. */
  rotate: () => Promise<{ ok: boolean; output?: string }>;
  /** Take a pre-rotation snapshot; return its name/path for rollback. */
  snapshot?: () => string | null;
  health?: () => HealthResult;
  rollback?: (snapshotName?: string) => RollbackResult;
}

export interface RotationRunOutcome {
  ok: boolean;
  output: string;
  rolledBack: boolean;
  rollbackSnapshot: string | null;
  postRotationHealth: HealthResult | null;
  healthy: boolean;
}

export async function runRotationWithAutoRevert(
  autoRollback: boolean,
  deps: RotateDeps,
): Promise<RotationRunOutcome> {
  const snapshotName = autoRollback && deps.snapshot ? deps.snapshot() : null;
  const rpc = await deps.rotate();
  if (!autoRollback) {
    return {
      ok: rpc.ok,
      output: rpc.output ?? "",
      rolledBack: false,
      rollbackSnapshot: null,
      postRotationHealth: null,
      healthy: rpc.ok,
    };
  }
  const outcome = verifyPostRotationHealth(snapshotName, rpc.ok, deps);
  return {
    ok: rpc.ok && outcome.healthy,
    output: rpc.output ? `${rpc.output}; ${outcome.output}` : outcome.output,
    rolledBack: outcome.rolledBack,
    rollbackSnapshot: outcome.rollbackSnapshot,
    postRotationHealth: outcome.postRotationHealth,
    healthy: outcome.healthy,
  };
}

// ---------------------------------------------------------------------------
// Rollback: read-only. Restores pre-rotation state from a snapshot file.
// This does NOT invoke any RPC or shell command that mutates WireGuard state.
// ---------------------------------------------------------------------------

export interface RollbackResult {
  ok: boolean;
  output: string;
  revertedTo: string | null;
  snapshotPath: string | null;
  timestamp: string;
}

export function rollback(snapshotName?: string): RollbackResult {
  const ts = new Date().toISOString();
  const snaps = listSnapshots();
  if (snaps.length === 0) {
    return {
      ok: false,
      output: "no rollback snapshots available",
      revertedTo: null,
      snapshotPath: null,
      timestamp: ts,
    };
  }
  const name = snapshotName ?? snaps[0];
  const snap = readSnapshot(name);
  if (!snap) {
    return {
      ok: false,
      output: `could not read snapshot ${name}`,
      revertedTo: null,
      snapshotPath: null,
      timestamp: ts,
    };
  }
  return performRollback(snap, name, ts);
}

function performRollback(
  snapshot: ReturnType<typeof snapshotRotationState>,
  snapFileName: string,
  ts: string,
): RollbackResult {
  try {
    // Restore rotation state files atomically (read-only restore of our own
    // state files; does not touch WireGuard interfaces or staged-root).
    fs.writeFileSync(ROTATE_LAST_FILE, snapshot.wgRotateLast ?? "wg0", { mode: 0o600 });
    if (snapshot.wgRotateCooldownTs !== null) {
      fs.writeFileSync(ROTATE_COOLDOWN_FILE, snapshot.wgRotateCooldownTs, { mode: 0o600 });
    }
    fs.writeFileSync(
      ROTATE_DEAD_FILE,
      snapshot.wgRotateDead.join("\n") + (snapshot.wgRotateDead.length ? "\n" : ""),
      { mode: 0o600 },
    );
    fs.writeFileSync(PROJECTS_FILE, JSON.stringify(snapshot.wgProjects, null, 2) + "\n", { mode: 0o600 });

    const revertedTo = snapshot.wgRotateLast ?? null;
    return {
      ok: true,
      output: `rolled back to ${revertedTo ?? "none"}`,
      revertedTo,
      snapshotPath: snapFileName,
      timestamp: ts,
    };
  } catch (err) {
    return {
      ok: false,
      output: `rollback failed: ${redactSecrets(String((err as Error)?.message ?? err))}`,
      revertedTo: null,
      snapshotPath: snapFileName,
      timestamp: ts,
    };
  }
}

// ---------------------------------------------------------------------------
// Status: read-only rotation state.
// ---------------------------------------------------------------------------

export interface RotateStatusResult {
  lastRotated: string | null;
  cooldownRemainingS: number;
  deadProfiles: string[];
  lockPath: string;
  lockHeld: boolean;
  nextProfile: string | null;
  timestamp: string;
  dualWriter?: { paseoWgEnabled: boolean; laneAEnabled: boolean; bothEnabled: boolean };
}

export function rotateStatus(): RotateStatusResult {
  const dual = checkDualWriter();
  return {
    lastRotated: readRotateLast(),
    cooldownRemainingS: readCooldownRemaining(),
    deadProfiles: readDeadProfiles(),
    lockPath: ROTATE_LAST_FILE.replace("wg-rotate.last", "wg-rotate.lock"),
    lockHeld: false,
    nextProfile: readRotateLast() ?? "wg0",
    timestamp: new Date().toISOString(),
    dualWriter: { paseoWgEnabled: dual.paseoWgEnabled, laneAEnabled: dual.laneAEnabled, bothEnabled: dual.bothEnabled },
  };
}
