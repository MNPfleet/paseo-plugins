import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SwarmEngine } from "../server/engine";
import { ManualClock } from "../server/clock";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "swarm-engine-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function engine(dataRoot: string, clock = new ManualClock()): Promise<SwarmEngine> {
  return SwarmEngine.create({ dataRoot, settings: { leaseTtlMs: 30_000, stopGraceMs: 100 }, clock, installationId: "inst-test" });
}

describe("SwarmEngine", () => {
  it("creates a swarm, joins seats and carries mail end to end", async () => {
    const dataRoot = await tmp();
    const swarm = await engine(dataRoot);
    const meta = await swarm.createSwarm({ name: "main", createdBy: "test" });
    await swarm.join({ swarmId: meta.id, seat: "ellis", agentId: "agent-ellis" });
    await swarm.join({ swarmId: meta.id, seat: "builder", agentId: "agent-builder" });
    const mail = await swarm.sendMail({
      swarmId: meta.id,
      agentId: "agent-builder",
      to: { kind: "seat", seat: "ellis" },
      kind: "report",
      body: "build finished",
    });
    const inbox = swarm.readMail({ swarmId: meta.id, agentId: "agent-ellis" });
    expect(inbox.map((item) => item.id)).toContain(mail.id);
    expect(await swarm.ackMail({ swarmId: meta.id, agentId: "agent-ellis", ids: [mail.id] })).toBe(1);
    expect(swarm.readMail({ swarmId: meta.id, agentId: "agent-ellis" })).toHaveLength(0);
    await swarm.close();
  });

  it("refuses one agent holding two seats", async () => {
    const dataRoot = await tmp();
    const swarm = await engine(dataRoot);
    const meta = await swarm.createSwarm({ name: "main", createdBy: "test" });
    await swarm.join({ swarmId: meta.id, seat: "ellis", agentId: "agent-1" });
    await expect(swarm.join({ swarmId: meta.id, seat: "builder", agentId: "agent-1" })).rejects.toMatchObject({ code: "E_CONFLICT" });
    await swarm.close();
  });

  it("claims and completes a task", async () => {
    const dataRoot = await tmp();
    const swarm = await engine(dataRoot);
    const meta = await swarm.createSwarm({ name: "main", createdBy: "test" });
    await swarm.join({ swarmId: meta.id, seat: "builder", agentId: "agent-builder" });
    await swarm.createTask({ swarmId: meta.id, agentId: "agent-builder", title: "ship it" });
    const claimed = await swarm.claimTask({ swarmId: meta.id, agentId: "agent-builder" });
    expect(claimed?.title).toBe("ship it");
    const done = await swarm.completeTask({ swarmId: meta.id, taskId: claimed!.id, claimNonce: claimed!.claimNonce!, result: "shipped" });
    expect(done.status).toBe("done");
    expect(swarm.metricsSnapshot().tasksCompleted).toBe(1);
    await swarm.close();
  });

  it("recovers queued mail and seats after a restart", async () => {
    const dataRoot = await tmp();
    const first = await engine(dataRoot);
    const meta = await first.createSwarm({ name: "main", createdBy: "test" });
    await first.join({ swarmId: meta.id, seat: "ellis", agentId: "agent-ellis" });
    await first.join({ swarmId: meta.id, seat: "builder", agentId: "agent-builder" });
    await first.sendMail({ swarmId: meta.id, agentId: "agent-builder", to: { kind: "seat", seat: "ellis" }, kind: "report", body: "survives restart" });
    await first.close();

    const second = await engine(dataRoot);
    const inbox = second.readMail({ swarmId: meta.id, agentId: "agent-ellis" });
    expect(inbox[0]?.body).toBe("survives restart");
    expect(second.getSwarm(meta.id).seats.get("ellis")?.agentId).toBe("agent-ellis");
    expect(second.recoveryTime).not.toBeNull();
    await second.close();
  });

  it("stops a seat's background task and releases its lease", async () => {
    const dataRoot = await tmp();
    const swarm = await engine(dataRoot);
    const meta = await swarm.createSwarm({ name: "main", createdBy: "test" });
    await swarm.join({ swarmId: meta.id, seat: "builder", agentId: "agent-builder" });
    const task = swarm.stops.register({ swarmId: meta.id, seat: "builder", agentId: "agent-builder" });
    task.signal.addEventListener("abort", () => task.done());
    const result = await swarm.stop({ swarmId: meta.id, agentId: "agent-builder", reason: "user stop" });
    expect(result.report.stoppedCleanly).toBe(1);
    expect(result.seatsReleased).toBe(1);
    expect(swarm.getSwarm(meta.id).seats.get("builder")?.status).toBe("vacant");
    await swarm.close();
  });

  it("elects a leader on tick and rotates terms only when the lease changes", async () => {
    const dataRoot = await tmp();
    const swarm = await engine(dataRoot);
    const meta = await swarm.createSwarm({ name: "main", createdBy: "test" });
    await swarm.tick();
    await swarm.tick();
    const leader = await swarm.getSwarm(meta.id).leader.current();
    expect(leader?.term).toBe(1);
    expect(swarm.metricsSnapshot().leaseAcquisitions).toBe(1);
    await swarm.close();
  });
});
