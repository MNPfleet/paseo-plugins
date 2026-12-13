// tests/live-cli-smoke.ts — OPT-IN live-CLI smoke (NOT part of `npm test`).
//
// Exercises the production FleetService with the REAL PaseoCli adapter
// (server/cli.ts RealPaseoCli, spawned `paseo` executable) against the
// local daemon, using a throwaway temp dataDir for the seat registry:
//   - health(probeCli=true): real `paseo --version` probe + version gate
//   - scanAgents("local") x50 concurrently: real `paseo ls --json`
// No seats are registered, no mail is sent, no agent is created or
// archived. Everything here is read-only against the daemon.
//
// Run explicitly: npm run test:live
// (Requires a reachable local Paseo daemon; skipped by default test runs
// so unit/load evidence stays deterministic.)
import assert from "node:assert/strict";
import os from "node:os";

import { arfSettingsSchema } from "../shared/settings";
import { FleetService, type SettingsReader } from "../server/service";
import { makeTempDir, removeDir } from "./helpers/temp";

const CONCURRENCY = 50;

async function main(): Promise<void> {
  const dataDir = await makeTempDir();
  const values = arfSettingsSchema.parse({
    dataDir,
    cliTimeoutMs: 15_000,
    waitTimeoutMs: 1_000,
    ackTimeoutMs: 500,
    pollMs: 50,
    ratePerSecond: 100,
  });
  const reader: SettingsReader = {
    read: async () => ({ status: "ready", revision: "1", values }),
  };
  // No cliFactory override: FleetService builds the real RealPaseoCli
  // from settings (paseoCliPath default "paseo").
  const service = new FleetService(reader, { homeDir: os.homedir() });

  try {
    const startedAt = Date.now();
    const health = await service.health(true);
    const healthMs = Date.now() - startedAt;
    assert.equal(health.status, "ok", "live health must be ok");
    assert.equal(health.registryReadable, true, "temp registry must initialise cleanly");
    assert.equal(health.versionError, null, "live CLI probe must not error");
    assert.ok(health.version !== null, "live CLI probe must return runtime info");
    assert.ok(
      (health.version!.cliVersion ?? "").length > 0,
      "real CLI version must be reported",
    );

    const scanStartedAt = Date.now();
    const scans = await Promise.all(
      Array.from({ length: CONCURRENCY }, () => service.scanAgents("local")),
    );
    const scanMs = Date.now() - scanStartedAt;
    assert.equal(scans.length, CONCURRENCY);
    for (const scan of scans) {
      assert.equal(scan.host, "local");
      assert.deepEqual(scan.registeredAgentIds, [], "temp registry starts with no seats");
      assert.ok(Array.isArray(scan.agents), "live agent list must parse");
    }

    console.log(
      JSON.stringify({
        ok: true,
        mode: "live-cli (RealPaseoCli, read-only)",
        cliVersion: health.version!.cliVersion,
        daemonVersion: health.version!.daemonVersion,
        runtimeMode: health.version!.mode,
        healthMs,
        scans: CONCURRENCY,
        scanMs,
        agentsSeen: scans[0]!.agents.length,
      }),
    );
  } finally {
    await service.dispose();
    await removeDir(dataDir);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
