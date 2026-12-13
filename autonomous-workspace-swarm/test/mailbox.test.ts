import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SwarmMailbox } from "../server/mailbox";
import { ManualClock } from "../server/clock";
import { compareMail } from "../shared/protocol";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "swarm-mail-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const SWARM = "00000000-0000-4000-8000-000000000010";

function mailbox(dir: string, clock = new ManualClock(), overrides: Partial<ConstructorParameters<typeof SwarmMailbox>[0]> = {}): SwarmMailbox {
  return new SwarmMailbox({ dir, swarmId: SWARM, clock, maxBacklog: 1000, maxMessageBytes: 65536, rateLimitPerMinute: 100_000, ...overrides });
}

describe("SwarmMailbox", () => {
  it("keeps 50 concurrent sends unique and totally ordered", async () => {
    const dir = await tmp();
    const box = mailbox(dir);
    await box.open();
    const sends = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        box.send({ from: { seat: `seat-${i % 5}`, agentId: `agent-${i % 5}` }, to: { kind: "seat", seat: "ellis" }, kind: "report", body: `hello ${i}` }),
      ),
    );
    expect(new Set(sends.map((mail) => mail.id)).size).toBe(50);
    const sorted = [...sends].sort(compareMail);
    for (let i = 1; i < sorted.length; i += 1) {
      expect(compareMail(sorted[i - 1]!, sorted[i]!)).toBeLessThan(0);
      expect(sorted[i]!.lamport).toBeGreaterThanOrEqual(sorted[i - 1]!.lamport);
    }
    const inbox = box.listFor({ kind: "seat", seat: "ellis" }, { limit: 100 });
    expect(inbox).toHaveLength(50);
    expect(inbox.map((mail) => mail.id)).toEqual(sorted.map((mail) => mail.id));
  });

  it("assigns strictly increasing per-sender sequence numbers", async () => {
    const dir = await tmp();
    const box = mailbox(dir);
    await box.open();
    const sends = [];
    for (let i = 0; i < 10; i += 1) {
      sends.push(await box.send({ from: { seat: "builder", agentId: "a1" }, to: { kind: "seat", seat: "ellis" }, kind: "report", body: `r${i}` }));
    }
    expect(sends.map((mail) => mail.senderSeq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("deduplicates observed mail by envelope id and external id", async () => {
    const dir = await tmp();
    const box = mailbox(dir);
    await box.open();
    const mail = await box.send({ from: { seat: "a", agentId: "a1" }, to: { kind: "seat", seat: "b" }, kind: "report", body: "x", externalId: "ext-1" });
    expect((await box.observe(mail)).accepted).toBe(false);
    const other = { ...mail, id: "m_other_1_deadbeef", externalId: "ext-1" };
    expect((await box.observe(other)).accepted).toBe(false);
    const fresh = { ...mail, id: "m_fresh_1_deadbeef", externalId: "ext-2" };
    expect((await box.observe(fresh)).accepted).toBe(true);
  });

  it("recovers queued and acked mail after a restart", async () => {
    const dir = await tmp();
    const clock = new ManualClock();
    const first = mailbox(dir, clock);
    await first.open();
    const a = await first.send({ from: { seat: "a", agentId: "a1" }, to: { kind: "seat", seat: "b" }, kind: "report", body: "one" });
    await first.send({ from: { seat: "a", agentId: "a1" }, to: { kind: "seat", seat: "b" }, kind: "report", body: "two" });
    await first.ack({ kind: "seat", seat: "b" }, [a.id]);

    const second = mailbox(dir, clock);
    await second.open();
    const unacked = second.listFor({ kind: "seat", seat: "b" }, { limit: 10 });
    expect(unacked).toHaveLength(1);
    expect(unacked[0]!.body).toBe("two");
    expect(second.lamportClock).toBeGreaterThanOrEqual(2);
    // Ids continue without collision after restart.
    const next = await second.send({ from: { seat: "a", agentId: "a1" }, to: { kind: "seat", seat: "b" }, kind: "report", body: "three" });
    expect(next.senderSeq).toBe(3);
  });

  it("survives a snapshot compaction and still replays", async () => {
    const dir = await tmp();
    const first = mailbox(dir);
    await first.open();
    await first.send({ from: { seat: "a", agentId: "a1" }, to: { kind: "seat", seat: "b" }, kind: "report", body: "before" });
    await first.compact();
    await first.send({ from: { seat: "a", agentId: "a1" }, to: { kind: "seat", seat: "b" }, kind: "report", body: "after" });
    const second = mailbox(dir);
    await second.open();
    expect(second.listFor({ kind: "seat", seat: "b" }, { limit: 10 }).map((mail) => mail.body)).toEqual(["before", "after"]);
  });

  it("applies backpressure when the backlog is full", async () => {
    const dir = await tmp();
    const box = mailbox(dir, new ManualClock(), { maxBacklog: 2 });
    await box.open();
    await box.send({ from: { seat: "a", agentId: "a1" }, to: { kind: "seat", seat: "b" }, kind: "report", body: "1" });
    await box.send({ from: { seat: "a", agentId: "a1" }, to: { kind: "seat", seat: "b" }, kind: "report", body: "2" });
    await expect(box.send({ from: { seat: "a", agentId: "a1" }, to: { kind: "seat", seat: "b" }, kind: "report", body: "3" })).rejects.toMatchObject({
      code: "E_BACKPRESSURE",
    });
  });

  it("rate limits a hot sender", async () => {
    const dir = await tmp();
    const box = mailbox(dir, new ManualClock(), { rateLimitPerMinute: 2 });
    await box.open();
    await box.send({ from: { seat: "a", agentId: "a1" }, to: { kind: "seat", seat: "b" }, kind: "report", body: "1" });
    await box.send({ from: { seat: "a", agentId: "a1" }, to: { kind: "seat", seat: "b" }, kind: "report", body: "2" });
    await expect(box.send({ from: { seat: "a", agentId: "a1" }, to: { kind: "seat", seat: "b" }, kind: "report", body: "3" })).rejects.toMatchObject({
      code: "E_RATE_LIMITED",
    });
  });

  it("rejects oversized bodies and rotation messages without a term", async () => {
    const dir = await tmp();
    const box = mailbox(dir, new ManualClock(), { maxMessageBytes: 32 });
    await box.open();
    await expect(box.send({ from: { seat: "a", agentId: "a1" }, to: { kind: "seat", seat: "b" }, kind: "report", body: "x".repeat(64) })).rejects.toMatchObject({
      code: "E_INVALID_INPUT",
    });
    await expect(box.send({ from: { seat: "a", agentId: "a1" }, to: { kind: "seat", seat: "b" }, kind: "rotation.proposal", body: "rotate" })).rejects.toMatchObject({
      code: "E_INVALID_INPUT",
    });
  });
});
