// shared/health.ts — Tunnel health check logic. Read-only with respect to
// WireGuard state; only appends to the health history JSONL. No secrets in
// logs (exit IPs are public egress addresses, not keys).
import * as child_process from "child_process";
import * as fs from "fs";
import * as path from "path";
import {
  redactSecrets,
  readCircuitBreaker,
  recordFailure,
  recordSuccess,
  circuitBreakerVerdict,
} from "./safety.js";
import {
  HEALTH_FILE,
  readHealthHistory,
  readRotateLast,
  readCooldownRemaining,
  readDeadProfiles,
  readLastIp,
} from "./state.js";

// ---------------------------------------------------------------------------
// External probe targets
// ---------------------------------------------------------------------------

// Live relay DNS (resolved at check time, not hard-coded to a stale IP).
const RELAY_DNS_NAME = "relay.paseo.sh";

// ---------------------------------------------------------------------------
// Health result type
// ---------------------------------------------------------------------------

export interface HealthResult {
  ok: boolean;
  status: "HEALTHY" | "UNHEALTHY" | "DEGRADED" | "UNKNOWN";
  activeTunnel: string | null;
  exitIp: string | null;
  exitIpV6: string | null;
  routesOk: boolean;
  statusOk: boolean;
  tunnelFunctional: boolean;
  cooldownRemainingS: number;
  consecutiveFailures: number;
  circuitBreaker: {
    tripped: boolean;
    threshold: number;
    consecutiveFailures: number;
    pageInsteadOfRotate: boolean;
  };
  recommendation: "none" | "dry-run" | "confirm" | "page" | "manual-review";
  notes: string;
  timestamp: string;
  latencyMs: number;
}

// ---------------------------------------------------------------------------
// Small shell probes (each with a hard timeout, output redacted)
// ---------------------------------------------------------------------------

function run(cmd: string, args: string[], timeoutMs: number): { ok: boolean; stdout: string; stderr: string; timedOut: boolean; durationMs: number } {
  const start = Date.now();
  try {
    const result = child_process.spawnSync(cmd, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: timeoutMs,
      killSignal: "SIGTERM",
    });
    const timedOut = result.signal !== null || result.status === null || ((result.error as { code?: string })?.code === "ETIMEDOUT");
    return {
      ok: result.status === 0,
      stdout: (result.stdout ?? "").trim(),
      stderr: (result.stderr ?? "").trim(),
      timedOut,
      durationMs: Date.now() - start,
    };
  } catch (err) {
    const e = err as Error;
    return {
      ok: false,
      stdout: "",
      stderr: String(e?.message ?? e),
      timedOut: false,
      durationMs: Date.now() - start,
    };
  }
}

function activeInterface(): string | null {
  const profiles = [
    "wg0", "wg1", "wg2", "wg3", "wg4", "wg5", "wg6", "wg7",
    "wg8", "wg9", "wg10", "wg11", "wg12", "wg13",
  ];
  const r = run("wg", ["show", "interfaces"], 5000);
  if (!r.ok) return null;
  const ifaces = r.stdout.split(/\s+/).filter(Boolean);
  for (const p of profiles) {
    if (ifaces.includes(p)) return p;
  }
  // Fallback: check ip link
  for (const p of profiles) {
    const lr = run("ip", ["link", "show", p], 3000);
    if (lr.ok) return p;
  }
  return null;
}

function publicIpV4(timeoutMs: number): { ip: string | null; ok: boolean } {
  for (const url of ["https://ifconfig.me", "https://api.ipify.org"]) {
    const r = run("curl", ["-s", "-4", "--max-time", String(Math.max(1, timeoutMs / 1000)), url], timeoutMs);
    if (r.ok && /^\d+\.\d+\.\d+\.\d+$/.test(r.stdout)) {
      return { ip: r.stdout, ok: true };
    }
  }
  return { ip: null, ok: false };
}

function publicIpV6(timeoutMs: number): { ip: string | null; ok: boolean } {
  const r = run("curl", ["-s", "-6", "--max-time", String(Math.max(1, timeoutMs / 1000)), "https://ifconfig.me"], timeoutMs);
  if (r.ok && /^[0-9a-fA-F:]+$/.test(r.stdout) && r.stdout.includes(":")) {
    return { ip: r.stdout, ok: true };
  }
  return { ip: null, ok: false };
}

function relayExclusionOk(timeoutMs: number): { ok: boolean; note: string } {
  // Resolve the live relay DNS at check time (avoids stale hard-coded IP).
  const resolve = run("getent", ["hosts", RELAY_DNS_NAME], timeoutMs);
  let relayIpv4: string | null = null;
  if (resolve.ok) {
    const m = resolve.stdout.match(/^(\d+\.\d+\.\d+\.\d+)\s/);
    if (m) relayIpv4 = m[1];
  }
  const checks: string[] = [];
  let allOk = true;
  if (relayIpv4) {
    const route = run("ip", ["route", "get", relayIpv4], timeoutMs);
    checks.push(`ip route get ${relayIpv4} -> ${route.ok ? route.stdout.split("\n")[0] : "lookup failed"}`);
    // Must NOT go via a wg interface
    if (route.ok && /\bdev\s+(wg\d+)\b/.test(route.stdout)) {
      allOk = false;
      checks.push("RELAY VIA WG — exclusion broken");
    } else {
      checks.push("relay excluded from tunnel");
    }
  } else {
    checks.push(`could not resolve ${RELAY_DNS_NAME}`);
    allOk = false;
  }
  return { ok: allOk, note: checks.join("; ") };
}

// ---------------------------------------------------------------------------
// Main health check
// ---------------------------------------------------------------------------

export function runHealthCheck({
  full = false,
  timeoutMs = 15000,
}: { full?: boolean; timeoutMs?: number } = {}): HealthResult {
  const start = Date.now();
  const ts = new Date().toISOString();
  const breaker = readCircuitBreaker();
  const active = activeInterface();
  const cooldown = readCooldownRemaining();

  let exitIp: string | null = null;
  let exitIpV6: string | null = null;
  let routesOk = false;
  let statusOk = false;
  let tunnelFunctional = false;
  const notes: string[] = [];

  // Tunnel up check
  if (!active) {
    notes.push("no WireGuard interface up");
    statusOk = false;
  } else {
    notes.push(`interface ${active} up`);
    statusOk = true;
    tunnelFunctional = true;
  }

  if (full) {
    const v4 = publicIpV4(timeoutMs);
    if (v4.ok) { exitIp = v4.ip; notes.push(`exit v4 ${v4.ip}`); }
    else { notes.push("public IPv4 fetch failed"); statusOk = false; }

    const v6 = publicIpV6(timeoutMs);
    if (v6.ok) { exitIpV6 = v6.ip; notes.push(`exit v6 ${v6.ip}`); }

    const relay = relayExclusionOk(timeoutMs);
    routesOk = relay.ok;
    notes.push(relay.note);
    if (!relay.ok) statusOk = false;
  } else {
    // Cached/quick mode: use last-known exit IP, routesOk from last health row
    const lastIp = readLastIp();
    if (lastIp) { exitIp = lastIp; notes.push(`cached exitIp ${lastIp}`); }
    const history = readHealthHistory(1);
    if (history.length > 0) {
      routesOk = history[0].routesOk;
      notes.push(`prior routesOk=${routesOk}`);
    }
  }

  // Determine status
  let status: HealthResult["status"] = "UNKNOWN";
  if (!statusOk) status = "UNHEALTHY";
  else if (!tunnelFunctional) status = "DEGRADED";
  else if (!routesOk) status = "DEGRADED";
  else status = "HEALTHY";

  // Circuit breaker handling: only trip on actual health-check failure
  let recommendation: HealthResult["recommendation"] = "none";
  let nextBreaker = breaker;
  if (status === "UNHEALTHY") {
    nextBreaker = recordFailure(breaker, breaker.threshold, breaker.pageInsteadOfRotate);
    const verdict = circuitBreakerVerdict(nextBreaker);
    if (!verdict.rotate) {
      recommendation = "page";
      notes.push(verdict.reason);
    } else {
      recommendation = "manual-review";
    }
  } else {
    nextBreaker = recordSuccess(breaker);
    if (status === "HEALTHY") recommendation = "none";
    else if (status === "DEGRADED") recommendation = "manual-review";
  }

  const ok = status === "HEALTHY";

  // Append to health history (JSONL, append-only). Redact any stray secrets.
  try {
    const record = {
      ts,
      activeTunnel: active ?? "",
      cooldownRemainingS: cooldown,
      exitIp: exitIp ?? "",
      routesOk,
      statusOk,
      notes: notes.join("; "),
      ...(exitIpV6 ? { exitIpV6 } : {}),
      ...(tunnelFunctional !== undefined ? { tunnelFunctional } : {}),
    };
    fs.mkdirSync(path.dirname(HEALTH_FILE), { recursive: true });
    let existing = "";
    try { existing = fs.readFileSync(HEALTH_FILE, "utf8"); } catch {}
    const line = redactSecrets(JSON.stringify(record)) + "\n";
    fs.writeFileSync(HEALTH_FILE, existing + line, { mode: 0o600 });
  } catch {
    // best-effort; never fail a health check because we couldn't write history
  }

  return {
    ok,
    status,
    activeTunnel: active,
    exitIp,
    exitIpV6,
    routesOk,
    statusOk,
    tunnelFunctional,
    cooldownRemainingS: cooldown,
    consecutiveFailures: nextBreaker.consecutiveFailures,
    circuitBreaker: {
      tripped: nextBreaker.tripped,
      threshold: nextBreaker.threshold,
      consecutiveFailures: nextBreaker.consecutiveFailures,
      pageInsteadOfRotate: nextBreaker.pageInsteadOfRotate,
    },
    recommendation,
    notes: notes.join("; "),
    timestamp: ts,
    latencyMs: Date.now() - start,
  };
}

export function getHealthHistory(limit = 50) {
  return readHealthHistory(limit);
}

export function getHealthSnapshot() {
  return {
    activeTunnel: activeInterface(),
    exitIp: readLastIp(),
    cooldownRemainingS: readCooldownRemaining(),
    deadProfiles: readDeadProfiles(),
    lastRotate: readRotateLast(),
    breaker: readCircuitBreaker(),
    timestamp: new Date().toISOString(),
  };
}
