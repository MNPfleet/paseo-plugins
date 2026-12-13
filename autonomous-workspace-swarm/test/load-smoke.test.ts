import { mkdtemp, rm } from "node:fs/promises";
import { readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { SwarmEngine } from "../server/engine";
import { ManualClock } from "../server/clock";
import { DEFAULT_SETTINGS } from "../shared/protocol";

const dirs: string[] = [];
afterAll(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function fdCount(): number {
  try {
    return readdirSync("/proc/self/fd").length;
  } catch {
    return -1;
  }
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[index]! * 100) / 100;
}

describe("load smoke (50 concurrent calls)", () => {
  it("stays bounded and correct under 50 concurrent mixed calls", async () => {
    const dataRoot = await mkdtemp(path.join(os.tmpdir(), "swarm-load-"));
    dirs.push(dataRoot);
    const engine = await SwarmEngine.create({
      dataRoot,
      clock: new ManualClock(),
      installationId: "load-test",
      settings: { ...DEFAULT_SETTINGS, rateLimitPerMinute: 100_000, maxMailBacklog: 10_000, leaseTtlMs: 60_000 },
    });
    const meta = await engine.createSwarm({ name: "load", createdBy: "smoke" });
    const agents = Array.from({ length: 10 }, (_, i) => `agent-${i}`);
    for (let i = 0; i < agents.length; i += 1) {
      await engine.join({ swarmId: meta.id, seat: `seat-${i}`, agentId: agents[i]! });
    }
    for (let i = 0; i < 20; i += 1) {
      await engine.createTask({ swarmId: meta.id, agentId: agents[0]!, title: `task ${i}` });
    }

    const fdsBefore = fdCount();
    const rssBefore = process.memoryUsage().rss;
    const latencies: number[] = [];
    const mailIds = new Set<string>();
    const errors: string[] = [];
    let backpressure = 0;

    const call = async (index: number): Promise<void> => {
      const started = performance.now();
      const agentId = agents[index % agents.length]!;
      try {
        const mail = await engine.sendMail({
          swarmId: meta.id,
          agentId,
          to: { kind: "seat", seat: index % 2 === 0 ? "ellis" : `seat-${(index + 3) % 10}` },
          kind: "report",
          body: `load message ${index}`,
        });
        mailIds.add(mail.id);
        engine.readMail({ swarmId: meta.id, agentId });
        await engine.ackMail({ swarmId: meta.id, agentId, ids: [mail.id] });
        await engine.heartbeat({ swarmId: meta.id, agentId });
        if (index % 4 === 0) await engine.claimTask({ swarmId: meta.id, agentId });
      } catch (error) {
        if ((error as { code?: string }).code === "E_BACKPRESSURE") {
          // The per-seat in-flight cap refusing a 3rd task is the designed
          // bounded outcome, not a failure.
          backpressure += 1;
        } else {
          errors.push(error instanceof Error ? `${error.name}: ${(error as { code?: string }).code ?? error.message}` : String(error));
        }
      } finally {
        latencies.push(performance.now() - started);
      }
    };

    await Promise.all(Array.from({ length: 50 }, (_, index) => call(index)));

    const fdsAfter = fdCount();
    const rssDeltaMb = Math.round(((process.memoryUsage().rss - rssBefore) / 1024 / 1024) * 100) / 100;
    const summary = {
      calls: 50,
      errors: errors.length,
      errorSamples: [...new Set(errors)].slice(0, 5),
      expectedBackpressure: backpressure,
      uniqueMailIds: mailIds.size,
      latencyMs: { p50: percentile(latencies, 50), p95: percentile(latencies, 95), p99: percentile(latencies, 99), max: Math.round(Math.max(...latencies) * 100) / 100 },
      fdDelta: fdsAfter - fdsBefore,
      rssDeltaMb,
      backlog: engine.getSwarm(meta.id).mailbox.backlog,
    };
    // The summary is deliberately printed so EVIDENCE.md can quote it verbatim.
    console.log("LOAD_SMOKE " + JSON.stringify(summary));

    expect(errors).toEqual([]);
    expect(mailIds.size).toBe(50);
    expect(summary.fdDelta).toBeLessThan(32);
    expect(summary.rssDeltaMb).toBeLessThan(128);
    expect(summary.latencyMs.p95).toBeLessThan(2_000);
    await engine.close();
  }, 120_000);
});
