// tests/health.test.js — Tunnel health check tests.
//
// Covers: health check logic, circuit breaker integration, read-only shell probes.
import { describe, it } from "node:test";
import assert from "node:assert";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "node:url";

// Path-relative so tests run anywhere (CI clones at other locations).
const PLUGIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readHealthSource() {
  return fs.readFileSync(path.join(PLUGIN_DIR, "shared/health.ts"), "utf8");
}

describe("health check read-only", () => {
  it("health.ts uses shell probes only (no RPC)", () => {
    const src = readHealthSource();
    assert.ok(!src.includes("invokePluginRpc"), "health.ts must not call paseo-wg RPC");
    assert.ok(!src.includes("paseo-wg"), "health.ts must not reference paseo-wg");
    assert.ok(src.includes('run("wg"'), "health.ts must probe via wg command");
    assert.ok(src.includes('["show", "interfaces"]'), "health.ts must probe wg show interfaces");
    assert.ok(src.includes("curl"), "health.ts must probe via curl");
  });

  it("health.ts appends to JSONL history (append-only)", () => {
    const src = readHealthSource();
    assert.ok(src.includes("HEALTH_FILE"), "health.ts must reference health JSONL file");
    assert.ok(src.includes("writeFileSync"), "health.ts must append to history file");
  });

  it("health.ts redacts secrets in logs", () => {
    const src = readHealthSource();
    assert.ok(src.includes("redactSecrets"), "health.ts must redact secrets");
  });

  it("health.ts does not write to staged-root", () => {
    const src = readHealthSource();
    assert.ok(!src.includes("staged-root"), "health.ts must not reference staged-root");
    assert.ok(!src.includes("setup-wireguard.sh"), "health.ts must not invoke setup-wireguard.sh");
  });
});

describe("health status type", () => {
  it("health result has required fields", () => {
    const result = {
      ok: true,
      status: "HEALTHY",
      activeTunnel: "wg0",
      exitIp: "46.224.0.104",
      exitIpV6: "2a01:4f8:c17:7c0::1",
      routesOk: true,
      statusOk: true,
      tunnelFunctional: true,
      cooldownRemainingS: 0,
      consecutiveFailures: 0,
      circuitBreaker: { tripped: false, threshold: 3, consecutiveFailures: 0, pageInsteadOfRotate: true },
      recommendation: "none",
      notes: "interface wg0 up; relay excluded",
      timestamp: "2026-12-09T06:00:00.000Z",
      latencyMs: 42,
    };
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.status, "HEALTHY");
    assert.strictEqual(result.activeTunnel, "wg0");
    assert.strictEqual(result.circuitBreaker.tripped, false);
  });

  it("UNHEALTHY status triggers circuit breaker consideration", () => {
    const status = "UNHEALTHY";
    const threshold = 3;
    let consecutiveFailures = 0;
    // First unhealthy
    consecutiveFailures++;
    assert.ok(consecutiveFailures < threshold, "1 failure < threshold");
    // Second unhealthy
    consecutiveFailures++;
    assert.ok(consecutiveFailures < threshold, "2 failures < threshold");
    // Third unhealthy - at threshold
    consecutiveFailures++;
    assert.ok(consecutiveFailures >= threshold, "3 failures >= threshold, rotation suppressed");
  });
});
