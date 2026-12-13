import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LeaseLock } from "../server/files";
import { LeaderElection } from "../server/leases";
import { ManualClock } from "../server/clock";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "swarm-lease-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("LeaseLock", () => {
  it("gives exactly one winner among 20 concurrent acquisitions", async () => {
    const dir = await tmp();
    const lock = new LeaseLock(path.join(dir, "leader.lock"));
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => lock.tryAcquire({ holder: `agent-${i}`, ttlMs: 30_000 })));
    const winners = results.filter((lease) => lease !== null);
    expect(winners).toHaveLength(1);
    expect(winners[0]!.owner.fencingToken).toBe(1);
  });

  it("fences a stale holder after takeover", async () => {
    const dir = await tmp();
    const clock = new ManualClock();
    const lock = new LeaseLock(path.join(dir, "leader.lock"), clock);
    const first = await lock.tryAcquire({ holder: "a", ttlMs: 5_000 });
    expect(first).not.toBeNull();
    clock.advance(6_000);
    const second = await lock.tryAcquire({ holder: "b", ttlMs: 5_000 });
    expect(second).not.toBeNull();
    expect(second!.owner.fencingToken).toBeGreaterThan(first!.owner.fencingToken);
    expect(await first!.renew(5_000)).toBe(false);
    expect(await first!.isHeld()).toBe(false);
    expect(await second!.isHeld()).toBe(true);
    expect(await second!.renew(5_000)).toBe(true);
  });

  it("does not hand the lock to a waiter while the holder renews", async () => {
    const dir = await tmp();
    const clock = new ManualClock();
    const lock = new LeaseLock(path.join(dir, "leader.lock"), clock);
    const lease = await lock.tryAcquire({ holder: "a", ttlMs: 10_000 });
    for (let i = 0; i < 10; i += 1) {
      clock.advance(1_000);
      expect(await lease!.renew(10_000)).toBe(true);
      expect(await lock.tryAcquire({ holder: "b", ttlMs: 10_000 })).toBeNull();
    }
  });
});

describe("LeaderElection", () => {
  it("elects one leader and increments the term on each election", async () => {
    const dir = await tmp();
    const clock = new ManualClock();
    const a = new LeaderElection({ dir, swarmId: "00000000-0000-4000-8000-000000000001", clock, installationId: "inst-a" });
    const b = new LeaderElection({ dir, swarmId: "00000000-0000-4000-8000-000000000001", clock, installationId: "inst-b" });
    const first = await a.acquire({ seat: "coordinator", agentId: null, ttlMs: 10_000 });
    expect(first?.term).toBe(1);
    expect(await b.acquire({ seat: "coordinator", agentId: null, ttlMs: 10_000 })).toBeNull();
    await a.release();
    const second = await b.acquire({ seat: "coordinator", agentId: null, ttlMs: 10_000 });
    expect(second?.term).toBe(2);
    expect(second!.fencingToken).toBeGreaterThan(first!.fencingToken);
  });

  it("refuses a stale leader's write after a newer term", async () => {
    const dir = await tmp();
    const clock = new ManualClock();
    const a = new LeaderElection({ dir, swarmId: "00000000-0000-4000-8000-000000000002", clock, installationId: "inst-a" });
    const old = await a.acquire({ seat: "coordinator", agentId: null, ttlMs: 5_000 });
    expect(old).not.toBeNull();
    await a.release();
    clock.advance(10_000);
    const b = new LeaderElection({ dir, swarmId: "00000000-0000-4000-8000-000000000002", clock, installationId: "inst-b" });
    const newer = await b.acquire({ seat: "coordinator", agentId: null, ttlMs: 10_000 });
    expect(newer?.term).toBe(2);
    await expect(a.assertCurrent(old!.term, old!.fencingToken)).rejects.toMatchObject({ code: "E_LEASE_LOST" });
    await expect(b.assertCurrent(newer!.term, newer!.fencingToken)).resolves.toBeUndefined();
  });
});
