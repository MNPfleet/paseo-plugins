import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TaskBoard } from "../server/tasks";
import { ManualClock } from "../server/clock";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "swarm-tasks-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const SWARM = "00000000-0000-4000-8000-000000000030";

function board(dir: string, clock = new ManualClock(), overrides: Partial<ConstructorParameters<typeof TaskBoard>[0]> = {}): TaskBoard {
  return new TaskBoard({ dir, swarmId: SWARM, clock, maxInflightPerSeat: 2, defaultMaxAttempts: 2, ...overrides });
}

describe("TaskBoard", () => {
  it("never gives the same task to two agents", async () => {
    const dir = await tmp();
    const tasks = board(dir);
    await tasks.open();
    for (let i = 0; i < 5; i += 1) await tasks.create({ title: `task ${i}`, createdBy: "coordinator" });
    const claims = await Promise.all(Array.from({ length: 5 }, (_, i) => tasks.claim({ seat: `seat-${i}`, agentId: `agent-${i}`, leaseMs: 30_000 })));
    const ids = claims.filter((task) => task !== null).map((task) => task!.id);
    expect(new Set(ids).size).toBe(5);
  });

  it("caps in-flight tasks per seat", async () => {
    const dir = await tmp();
    const tasks = board(dir);
    await tasks.open();
    for (let i = 0; i < 5; i += 1) await tasks.create({ title: `task ${i}`, createdBy: "coordinator" });
    await tasks.claim({ seat: "hot", agentId: "a", leaseMs: 30_000 });
    await tasks.claim({ seat: "hot", agentId: "a", leaseMs: 30_000 });
    await expect(tasks.claim({ seat: "hot", agentId: "a", leaseMs: 30_000 })).rejects.toMatchObject({ code: "E_BACKPRESSURE" });
  });

  it("completes idempotently per claim nonce", async () => {
    const dir = await tmp();
    const tasks = board(dir);
    await tasks.open();
    await tasks.create({ title: "one", createdBy: "c" });
    const claimed = await tasks.claim({ seat: "s", agentId: "a", leaseMs: 30_000 });
    const done = await tasks.complete({ taskId: claimed!.id, claimNonce: claimed!.claimNonce!, result: "ok" });
    const again = await tasks.complete({ taskId: claimed!.id, claimNonce: claimed!.claimNonce!, result: "ok" });
    expect(again.updatedAt).toBe(done.updatedAt);
    await expect(tasks.complete({ taskId: claimed!.id, claimNonce: "wrong", result: "x" })).rejects.toMatchObject({ code: "E_CONFLICT" });
  });

  it("requeues a retryable failure until attempts run out", async () => {
    const dir = await tmp();
    const tasks = board(dir);
    await tasks.open();
    await tasks.create({ title: "flaky", createdBy: "c" });
    const first = await tasks.claim({ seat: "s", agentId: "a", leaseMs: 30_000 });
    const retried = await tasks.fail({ taskId: first!.id, claimNonce: first!.claimNonce!, error: "boom", retryable: true });
    expect(retried.status).toBe("queued");
    const second = await tasks.claim({ seat: "s", agentId: "a", leaseMs: 30_000 });
    expect(second!.attempts).toBe(2);
    const failed = await tasks.fail({ taskId: second!.id, claimNonce: second!.claimNonce!, error: "boom", retryable: true });
    expect(failed.status).toBe("failed");
  });

  it("requeues an expired claim and fails it after the last attempt", async () => {
    const dir = await tmp();
    const clock = new ManualClock();
    const tasks = board(dir, clock);
    await tasks.open();
    await tasks.create({ title: "leased", createdBy: "c" });
    await tasks.claim({ seat: "s", agentId: "a", leaseMs: 1_000 });
    clock.advance(2_000);
    const touched = await tasks.expireStale();
    expect(touched[0]!.status).toBe("queued");
    const second = await tasks.claim({ seat: "s", agentId: "a", leaseMs: 1_000 });
    clock.advance(2_000);
    await tasks.expireStale();
    expect(tasks.get(second!.id)?.status).toBe("failed");
  });

  it("cancels a seat's tasks on stop and recovers state after restart", async () => {
    const dir = await tmp();
    const clock = new ManualClock();
    const tasks = board(dir, clock);
    await tasks.open();
    await tasks.create({ title: "work", createdBy: "c" });
    await tasks.claim({ seat: "s", agentId: "a", leaseMs: 30_000 });
    expect(await tasks.cancelForSeat("s", "stop requested")).toBe(1);
    const reopened = board(dir, clock);
    await reopened.open();
    expect(reopened.list()[0]!.status).toBe("cancelled");
  });
});
