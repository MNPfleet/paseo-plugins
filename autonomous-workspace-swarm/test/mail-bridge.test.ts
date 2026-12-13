import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PaseoMailBridge } from "../server/mail-bridge";
import { SwarmMailbox } from "../server/mailbox";
import { SeatRegistry } from "../server/seats";
import { ManualClock } from "../server/clock";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "swarm-bridge-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const SWARM = "00000000-0000-4000-8000-000000000060";

describe("PaseoMailBridge", () => {
  it("ingests mail for a seated agent once, without modifying the mail store", async () => {
    const root = await tmp();
    const mailDir = path.join(root, "mail");
    await mkdir(mailDir, { recursive: true });
    const clock = new ManualClock();
    const mailbox = new SwarmMailbox({ dir: root, swarmId: SWARM, clock, maxBacklog: 100, maxMessageBytes: 65536, rateLimitPerMinute: 1000 });
    await mailbox.open();
    const seats = new SeatRegistry({ dir: root, swarmId: SWARM, clock, installationId: "inst", maxSeats: 4 });
    await seats.open();
    await seats.claim({ seat: "ellis", agentId: "agent-ellis", ttlMs: 60_000 });

    const mailFile = path.join(mailDir, "m_1.json");
    const raw = JSON.stringify({
      id: "m_1",
      from: { agentId: "agent-builder", name: "builder", title: "Builder" },
      to: { agentId: "agent-ellis", address: "ellis" },
      subject: "status",
      body: "build finished",
      createdAt: "2026-12-08T00:00:00.000Z",
    });
    await writeFile(mailFile, raw);

    const bridge = new PaseoMailBridge({ dir: mailDir, mailbox, seats, swarmId: SWARM, clock });
    expect(await bridge.poll()).toEqual({ ingested: 1, skipped: 0 });
    expect(await bridge.poll()).toEqual({ ingested: 0, skipped: 0 }); // idempotent
    const inbox = mailbox.listFor({ kind: "agent", agentId: "agent-ellis" }, { limit: 10 });
    expect(inbox).toHaveLength(1);
    expect(inbox[0]!.body).toBe("build finished");
    expect(inbox[0]!.kind).toBe("paseo-mail");
    expect(await readFile(mailFile, "utf8")).toBe(raw); // read-only
  });

  it("skips mail for agents that hold no seat", async () => {
    const root = await tmp();
    const mailDir = path.join(root, "mail");
    await mkdir(mailDir, { recursive: true });
    const clock = new ManualClock();
    const mailbox = new SwarmMailbox({ dir: root, swarmId: SWARM, clock, maxBacklog: 100, maxMessageBytes: 65536, rateLimitPerMinute: 1000 });
    await mailbox.open();
    const seats = new SeatRegistry({ dir: root, swarmId: SWARM, clock, installationId: "inst", maxSeats: 4 });
    await seats.open();
    await writeFile(path.join(mailDir, "m_2.json"), JSON.stringify({ id: "m_2", to: { agentId: "stranger" }, body: "hi" }));
    const bridge = new PaseoMailBridge({ dir: mailDir, mailbox, seats, swarmId: SWARM, clock });
    expect(await bridge.poll()).toEqual({ ingested: 0, skipped: 1 });
  });
});
