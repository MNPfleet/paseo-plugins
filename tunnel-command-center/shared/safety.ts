// shared/safety.ts — Circuit breaker, rate limiting, backpressure, timeouts,
// and the integration gate for the tunnel-command-center plugin.
//
// Security guardrails (CTO expert 06:32Z + Security seat 06:32–06:34Z):
//   * DEFAULT TO ZERO paseo-wg RPC CALLS. paseo-wg's RPC layer is treated as
//     unsafe (PostUp injection in wg.add-profile, shell interpolation in
//     wg.deploy-host, path traversal + private-key return in
//     wg.remove-profile/wg.profile-config). No RPC call is made until Paul
//     adjudicates whether any RPC call is allowed.
//   * Rotation handler stays DEAD CODE unless a single-owner marker is present.
//   * Activation flag `integrationEnabled` defaults to false (inert/disabled).
//   * Gate check must diff `paseo plugin ls` and refuse rotation if
//     paseo-wg and Lane A (tunnel-command-center) are both enabled.
//   * WG profile names come from a server-side enum; caller-supplied profile
//     strings or config paths are never accepted.
//   * Zero root operations: no setup-wireguard.sh, no wg-quick, no systemctl,
//     no staged-root writes, no shelling out to wg-rotate.sh.
//   * No second flock alongside paseo-wg's (locking without ownership/lease
//     is restart-unsafe). This plugin never acquires wg-rotate.lock.
//   * Secrets (keys, tokens) are never logged; only paths and status codes.
import * as child_process from "child_process";
import * as fs from "fs";
import * as path from "path";

export const STATE_DIR = "/home/x/.paseo/state";
export const PASEO_WG_PLUGIN_ID = "paseo-wg";
/** Successor coordinator plugin observed on the live host (2026-12-12).
 *  Treat it as the same legacy writer for dual-writer purposes: if it is
 *  enabled, Lane A rotation must still refuse. */
export const PASEO_WG_UNIFIED_PLUGIN_ID = "paseo-wg-unified";
export const LEGACY_WRITER_PLUGIN_IDS: readonly string[] = [
  PASEO_WG_PLUGIN_ID,
  PASEO_WG_UNIFIED_PLUGIN_ID,
];
export const LANE_A_PLUGIN_ID = "tunnel-command-center";

// Single-owner marker: rotation is only live when this file exists.
// Paul is adjudicating the RPC question; until then this is absent and
// rotation is dead code.
export const SINGLE_OWNER_MARKER = path.join(STATE_DIR, "tunnel-command-center.single-owner");

// ---------------------------------------------------------------------------
// Server-side enum of fixed WG profiles (never caller-supplied).
// ---------------------------------------------------------------------------

export const WG_PROFILES = [
  "wg0", "wg1", "wg2", "wg3", "wg4", "wg5", "wg6", "wg7",
  "wg8", "wg9", "wg10", "wg11", "wg12", "wg13",
] as const;

export type WgProfile = (typeof WG_PROFILES)[number];

export function isWgProfile(value: unknown): value is WgProfile {
  return typeof value === "string" && WG_PROFILES.includes(value as WgProfile);
}

// ---------------------------------------------------------------------------
// Integration gate (default OFF = inert)
// ---------------------------------------------------------------------------

export interface IntegrationGate {
  enabled: boolean;
  reason: string;
}

export function integrationGate(integrationEnabled: boolean): IntegrationGate {
  if (!integrationEnabled) {
    return {
      enabled: false,
      reason:
        "tunnel-command-center integration is disabled. Set integrationEnabled=true in plugin settings to enable rotation actions. Health checks remain read-only.",
    };
  }
  return { enabled: true, reason: "integration enabled" };
}

// ---------------------------------------------------------------------------
// Single-owner marker check
// ---------------------------------------------------------------------------

export function singleOwnerMarkerPresent(): boolean {
  try {
    return fs.existsSync(SINGLE_OWNER_MARKER);
  } catch {
    return false;
  }
}

export function singleOwnerGate(): { allowed: boolean; reason: string } {
  if (!singleOwnerMarkerPresent()) {
    return {
      allowed: false,
      reason:
        "rotation is dead code: no single-owner marker at " +
        SINGLE_OWNER_MARKER +
        ". Create it only after exactly one coordinator is designated.",
    };
  }
  return { allowed: true, reason: "single-owner marker present" };
}

// ---------------------------------------------------------------------------
// Gate: diff `paseo plugin ls` — refuse if paseo-wg and Lane A are both enabled.
// ---------------------------------------------------------------------------

export interface DualWriterCheck {
  ok: boolean;
  paseoWgEnabled: boolean;
  laneAEnabled: boolean;
  bothEnabled: boolean;
  reason: string;
}

export function checkDualWriter(): DualWriterCheck {
  let raw = "";
  try {
    raw = child_process.execSync("paseo plugin ls --json", {
      encoding: "utf8",
      timeout: 15000,
      maxBuffer: 10 * 1024 * 1024,
    }) as unknown as string;
  } catch (err) {
    return {
      ok: false,
      paseoWgEnabled: false,
      laneAEnabled: false,
      bothEnabled: false,
      reason: `could not run paseo plugin ls: ${redactSecrets(String((err as Error)?.message ?? err))}`,
    };
  }

  let plugins: Array<{ id: string; enabled?: boolean; status?: string }> = [];
  try {
    plugins = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      paseoWgEnabled: false,
      laneAEnabled: false,
      bothEnabled: false,
      reason: "paseo plugin ls output unparseable",
    };
  }

  return parseDualWriter(plugins);
}

/**
 * Pure dual-writer decision over a parsed `paseo plugin ls --json` list.
 * Exported for tests so the unified-writer case is covered without a
 * live daemon. `paseoWgEnabled` reports ANY legacy writer plugin
 * (paseo-wg or paseo-wg-unified) being enabled.
 */
export function parseDualWriter(
  plugins: Array<{ id: string; enabled?: boolean; status?: string }>,
): DualWriterCheck {
  const isOn = (p: { enabled?: boolean; status?: string } | undefined) =>
    !!p && (p.enabled === true || p.status === "running");
  const legacyWriters = LEGACY_WRITER_PLUGIN_IDS
    .map((id) => plugins.find((p) => p.id === id))
    .filter((p): p is { id: string; enabled?: boolean; status?: string } => isOn(p));
  const paseoWgEnabled = legacyWriters.length > 0;
  const laneAEnabled = isOn(plugins.find((p) => p.id === LANE_A_PLUGIN_ID));
  const bothEnabled = paseoWgEnabled && laneAEnabled;

  return {
    ok: true,
    paseoWgEnabled,
    laneAEnabled,
    bothEnabled,
    reason: bothEnabled
      ? `dual writer: ${legacyWriters
          .map((p) => p.id)
          .join(", ")} and tunnel-command-center are both enabled — rotation refused`
      : "no dual writer conflict",
  };
}

// ---------------------------------------------------------------------------
// Circuit breaker
// ---------------------------------------------------------------------------

export interface CircuitBreakerState {
  tripped: boolean;
  threshold: number;
  consecutiveFailures: number;
  pageInsteadOfRotate: boolean;
  lastFailureTs: string | null;
}

export const CIRCUIT_BREAKER_FILE = path.join(STATE_DIR, "tunnel-command-center-circuit-breaker.json");

export function readCircuitBreaker(): CircuitBreakerState {
  const defaults: CircuitBreakerState = {
    tripped: false,
    threshold: 3,
    consecutiveFailures: 0,
    pageInsteadOfRotate: true,
    lastFailureTs: null,
  };
  try {
    const raw = fs.readFileSync(CIRCUIT_BREAKER_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return {
      tripped: !!parsed.tripped,
      threshold: Number.isInteger(parsed.threshold) && parsed.threshold > 0 ? parsed.threshold : defaults.threshold,
      consecutiveFailures: Number.isInteger(parsed.consecutiveFailures) && parsed.consecutiveFailures >= 0 ? parsed.consecutiveFailures : defaults.consecutiveFailures,
      pageInsteadOfRotate: parsed.pageInsteadOfRotate !== false,
      lastFailureTs: parsed.lastFailureTs || null,
    };
  } catch {
    return defaults;
  }
}

export function writeCircuitBreaker(state: CircuitBreakerState): void {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const tmp = path.join(STATE_DIR, `.circuit-breaker.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, CIRCUIT_BREAKER_FILE);
  try { fs.chmodSync(CIRCUIT_BREAKER_FILE, 0o600); } catch {}
}

export function recordFailure(
  state: CircuitBreakerState,
  threshold: number,
  pageInsteadOfRotate: boolean,
): CircuitBreakerState {
  const next = {
    ...state,
    consecutiveFailures: state.consecutiveFailures + 1,
    lastFailureTs: new Date().toISOString(),
    pageInsteadOfRotate,
  };
  if (next.consecutiveFailures >= threshold) {
    next.tripped = true;
  }
  writeCircuitBreaker(next);
  return next;
}

export function recordSuccess(state: CircuitBreakerState): CircuitBreakerState {
  const next = { ...state, consecutiveFailures: 0, tripped: false };
  writeCircuitBreaker(next);
  return next;
}

export function circuitBreakerVerdict(
  state: CircuitBreakerState,
): { rotate: boolean; page: boolean; reason: string } {
  if (state.tripped) {
    if (state.pageInsteadOfRotate) {
      return {
        rotate: false,
        page: true,
        reason: `circuit breaker tripped after ${state.consecutiveFailures} consecutive failures (threshold ${state.threshold}); paging instead of rotating`,
      };
    }
    return {
      rotate: false,
      page: false,
      reason: `circuit breaker tripped after ${state.consecutiveFailures} consecutive failures; rotation suppressed`,
    };
  }
  return {
    rotate: true,
    page: false,
    reason: `circuit breaker armed (${state.consecutiveFailures}/${state.threshold} failures)`,
  };
}

// ---------------------------------------------------------------------------
// Rate limiting / backpressure (in-memory, per daemon process)
// ---------------------------------------------------------------------------

let inFlightCalls = 0;

export interface BackpressureResult {
  allowed: boolean;
  inFlight: number;
  maxConcurrent: number;
  retryAfterMs?: number;
}

export function checkBackpressure(maxConcurrent: number): BackpressureResult {
  if (inFlightCalls >= maxConcurrent) {
    return {
      allowed: false,
      inFlight: inFlightCalls,
      maxConcurrent,
      retryAfterMs: 500,
    };
  }
  inFlightCalls += 1;
  return { allowed: true, inFlight: inFlightCalls, maxConcurrent };
}

export function releaseCall(): void {
  if (inFlightCalls > 0) inFlightCalls -= 1;
}

export function getInFlightCalls(): number {
  return inFlightCalls;
}

// ---------------------------------------------------------------------------
// Redaction helper: strip anything that looks like a secret/key from logs.
// ---------------------------------------------------------------------------

const SECRET_PATTERNS = [
  /PrivateKey\s*=\s*\S+/g,
  /PresharedKey\s*=\s*\S+/g,
  /[A-Za-z0-9+\/]{43}=/g, // base64-ish WireGuard keys
  /password\s*=\s*\S+/gi,
  /token\s*=\s*\S+/gi,
  /secret\s*=\s*\S+/gi,
];

export function redactSecrets(text: string): string {
  let out = text;
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, "[REDACTED]");
  }
  return out;
}
