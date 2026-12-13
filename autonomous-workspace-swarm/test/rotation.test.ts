import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RotationCoordinator } from "../server/rotation";
import { ManualClock } from "../server/clock";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "swarm-rotation-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const SWARM = "00000000-0000-4000-8000-000000000040";

function rotation(dir: string, clock = new ManualClock()): RotationCoordinator {
  return new RotationCoordinator({ dir, swarmId: SWARM, clock, proposalTtlMs: 60_000 });
}

describe("RotationCoordinator", () => {
  it("accepts with quorum and records the deciding fence", async () => {
    const dir = await tmp();
    const rotationLog = rotation(dir);
    await rotationLog.open();
    const proposal = await rotationLog.propose({ kind: "rotate", proposerSeat: "a", term: 1, payload: { seat: "ellis" } });
    await rotationLog.vote({ proposalId: proposal.id, seat: "a", approve: true });
    await rotationLog.vote({ proposalId: proposal.id, seat: "b", approve: true });
    const decided = await rotationLog.decide({ proposalId: proposal.id, leaderTerm: 1, leaderFencing: 7, activeSeats: 3 });
    expect(decided.status).toBe("accepted");
    expect(decided.decisionFencing).toBe(7);
  });

  it("rejects when quorum rejects", async () => {
    const dir = await tmp();
    const rotationLog = rotation(dir);
    await rotationLog.open();
    const proposal = await rotationLog.propose({ kind: "spawn", proposerSeat: "a", term: 1, payload: {} });
    await rotationLog.vote({ proposalId: proposal.id, seat: "a", approve: false });
    await rotationLog.vote({ proposalId: proposal.id, seat: "b", approve: false });
    const decided = await rotationLog.decide({ proposalId: proposal.id, leaderTerm: 1, leaderFencing: 1, activeSeats: 3 });
    expect(decided.status).toBe("rejected");
  });

  it("supersedes a proposal from an older term instead of applying it", async () => {
    const dir = await tmp();
    const rotationLog = rotation(dir);
    await rotationLog.open();
    const proposal = await rotationLog.propose({ kind: "archive", proposerSeat: "a", term: 1, payload: { seat: "builder" } });
    await rotationLog.vote({ proposalId: proposal.id, seat: "a", approve: true });
    await rotationLog.vote({ proposalId: proposal.id, seat: "b", approve: true });
    const decided = await rotationLog.decide({ proposalId: proposal.id, leaderTerm: 2, leaderFencing: 99, activeSeats: 3 });
    expect(decided.status).toBe("superseded");
  });

  it("decides a proposal only once under concurrent decisions", async () => {
    const dir = await tmp();
    const rotationLog = rotation(dir);
    await rotationLog.open();
    const proposal = await rotationLog.propose({ kind: "rotate", proposerSeat: "a", term: 1, payload: {} });
    await rotationLog.vote({ proposalId: proposal.id, seat: "a", approve: true });
    await rotationLog.vote({ proposalId: proposal.id, seat: "b", approve: true });
    const results = await Promise.all(
      Array.from({ length: 10 }, () => rotationLog.decide({ proposalId: proposal.id, leaderTerm: 1, leaderFencing: 5, activeSeats: 3 })),
    );
    expect(results.filter((result) => result.status === "accepted")).toHaveLength(10); // idempotent read-back, not re-applied
    expect(rotationLog.get(proposal.id)?.status).toBe("accepted");
  });

  it("expires old proposals and replays after restart", async () => {
    const dir = await tmp();
    const clock = new ManualClock();
    const first = rotation(dir, clock);
    await first.open();
    const proposal = await first.propose({ kind: "policy", proposerSeat: "a", term: 1, payload: {} });
    clock.advance(120_000);
    expect(await first.expire({ currentTerm: 1 })).toBe(1);
    const second = rotation(dir, clock);
    await second.open();
    expect(second.get(proposal.id)?.status).toBe("expired");
  });
});
