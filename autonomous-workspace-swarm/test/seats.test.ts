import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SeatRegistry } from "../server/seats";
import { ManualClock } from "../server/clock";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "swarm-seats-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const SWARM = "00000000-0000-4000-8000-000000000020";

function registry(dir: string, clock = new ManualClock(), overrides: Partial<ConstructorParameters<typeof SeatRegistry>[0]> = {}): SeatRegistry {
  return new SeatRegistry({ dir, swarmId: SWARM, clock, installationId: "inst-a", maxSeats: 12, ...overrides });
}

describe("SeatRegistry", () => {
  it("lets exactly one of 10 concurrent agents claim a seat", async () => {
    const dir = await tmp();
    const seats = registry(dir);
    await seats.open();
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) => seats.claim({ seat: "ellis", agentId: `agent-${i}`, managed: i === 0, ttlMs: 30_000 })),
    );
    const won = results.filter((result) => result.status === "fulfilled");
    expect(won).toHaveLength(1);
    const record = seats.get("ellis")!;
    expect(record.generation).toBe(1);
    expect(record.status).toBe("active");
  });

  it("is idempotent for the same agent and refuses a different one while live", async () => {
    const dir = await tmp();
    const clock = new ManualClock();
    const seats = registry(dir, clock);
    await seats.open();
    const first = await seats.claim({ seat: "ellis", agentId: "agent-1", ttlMs: 30_000 });
    const again = await seats.claim({ seat: "ellis", agentId: "agent-1", ttlMs: 30_000 });
    expect(again.record.generation).toBe(first.record.generation);
    expect(again.renewed).toBe(true);
    await expect(seats.claim({ seat: "ellis", agentId: "agent-2", ttlMs: 30_000 })).rejects.toMatchObject({ code: "E_SEAT_TAKEN" });
  });

  it("hands an expired seat to a new agent with a new generation", async () => {
    const dir = await tmp();
    const clock = new ManualClock();
    const seats = registry(dir, clock);
    await seats.open();
    await seats.claim({ seat: "builder", agentId: "agent-1", managed: true, ttlMs: 5_000 });
    clock.advance(10_000);
    const next = await seats.claim({ seat: "builder", agentId: "agent-2", managed: false, ttlMs: 5_000 });
    expect(next.record.generation).toBe(2);
    expect(next.record.agentId).toBe("agent-2");
    expect(seats.findByAgent("agent-1")).toBeUndefined();
  });

  it("records the owning installation and only lets it own the agent", async () => {
    const dir = await tmp();
    const seats = registry(dir);
    await seats.open();
    const { record } = await seats.claim({ seat: "ellis", agentId: "agent-1", managed: true, ttlMs: 30_000 });
    expect(record.ownerInstallation).toBe("inst-a");
    expect(seats.ownedBy(record, "inst-a")).toBe(true);
    expect(seats.ownedBy(record, "inst-b")).toBe(false);
  });

  it("enforces the seat cap", async () => {
    const dir = await tmp();
    const seats = registry(dir, new ManualClock(), { maxSeats: 2 });
    await seats.open();
    await seats.claim({ seat: "a", agentId: "agent-a", ttlMs: 5_000 });
    await seats.claim({ seat: "b", agentId: "agent-b", ttlMs: 5_000 });
    await expect(seats.claim({ seat: "c", agentId: "agent-c", ttlMs: 5_000 })).rejects.toMatchObject({ code: "E_BACKPRESSURE" });
  });

  it("recovers seats after a restart", async () => {
    const dir = await tmp();
    const clock = new ManualClock();
    const first = registry(dir, clock);
    await first.open();
    await first.claim({ seat: "ellis", agentId: "agent-1", managed: true, ttlMs: 30_000 });
    const second = registry(dir, clock);
    await second.open();
    expect(second.get("ellis")?.agentId).toBe("agent-1");
    expect(second.active()).toHaveLength(1);
  });

  it("releases only for the holding agent", async () => {
    const dir = await tmp();
    const seats = registry(dir);
    await seats.open();
    await seats.claim({ seat: "ellis", agentId: "agent-1", ttlMs: 30_000 });
    expect(await seats.release({ seat: "ellis", agentId: "agent-2" })).toBeNull();
    expect(await seats.release({ seat: "ellis", agentId: "agent-1" })).not.toBeNull();
    expect(seats.get("ellis")?.status).toBe("vacant");
  });
});
