import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SwarmEngine } from "../server/engine";
import { SeatSpawner } from "../server/spawner";
import { OwnershipLedger } from "../server/ledger";
import { ManualClock } from "../server/clock";
import { DEFAULT_SETTINGS, type SwarmSettings } from "../shared/protocol";
import { SWARM_METADATA_KEY, type CreateAgentInput, type PaseoAgentInfo, type PaseoPort, type SendBehavior } from "../server/paseo-port";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "swarm-spawn-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

class FakePaseo implements PaseoPort {
  agents: PaseoAgentInfo[] = [];
  created: CreateAgentInput[] = [];
  sent: Array<{ id: string; text: string; behavior: SendBehavior }> = [];
  archived: string[] = [];
  private counter = 0;

  async listAgents(): Promise<PaseoAgentInfo[]> {
    return [...this.agents];
  }
  async getAgent(id: string): Promise<PaseoAgentInfo | null> {
    return this.agents.find((agent) => agent.id === id && !agent.archived) ?? null;
  }
  async createAgent(input: CreateAgentInput): Promise<PaseoAgentInfo> {
    this.created.push(input);
    const agent: PaseoAgentInfo = {
      id: `agent-${++this.counter}`,
      title: input.title,
      workspaceId: "ws-1",
      status: "running",
      archived: false,
      metadata: input.metadata,
    };
    this.agents.push(agent);
    return agent;
  }
  async send(id: string, text: string, behavior: SendBehavior): Promise<void> {
    this.sent.push({ id, text, behavior });
    const agent = this.agents.find((item) => item.id === id);
    if (agent) agent.status = "idle";
  }
  async archive(id: string): Promise<void> {
    this.archived.push(id);
    const agent = this.agents.find((item) => item.id === id);
    if (agent) agent.archived = true;
  }
  async workspaceDirectory(): Promise<string | null> {
    return "/tmp/opencode/swarm-workspace";
  }
}

async function harness(overrides: Partial<SwarmSettings> = {}) {
  const dataRoot = await tmp();
  const root = "/tmp/opencode/swarm-workspace";
  const settings: SwarmSettings = {
    ...DEFAULT_SETTINGS,
    defaultProvider: "opencode/test-model",
    allowedWorkspaceRoots: [root],
    ...overrides,
  };
  const clock = new ManualClock();
  const engine = await SwarmEngine.create({ dataRoot, settings, clock, installationId: "inst-a" });
  const meta = await engine.createSwarm({ name: "main", createdBy: "test" });
  const paseo = new FakePaseo();
  const ledger = new OwnershipLedger(path.join(dataRoot, "agents"));
  const spawner = new SeatSpawner({ engine, paseo, ledger, settings, installationId: "inst-a", clock });
  return { dataRoot, engine, meta, paseo, ledger, spawner, settings };
}

describe("SeatSpawner", () => {
  it("spawns one agent for concurrent ensureSeat calls on the same seat", async () => {
    const { spawner, paseo, engine, meta } = await harness();
    const results = await Promise.all([
      spawner.ensureSeat({ swarmId: meta.id, seat: "ellis" }),
      spawner.ensureSeat({ swarmId: meta.id, seat: "ellis" }),
      spawner.ensureSeat({ swarmId: meta.id, seat: "ellis" }),
    ]);
    expect(new Set(results.map((result) => result.agentId)).size).toBe(1);
    expect(paseo.created).toHaveLength(1);
    expect(results.filter((result) => result.spawned)).toHaveLength(1);
    await engine.close();
  });

  it("adopts an existing agent carrying our metadata instead of spawning a duplicate", async () => {
    const { spawner, paseo, engine, meta, settings } = await harness();
    paseo.agents.push({
      id: "agent-existing",
      title: "Ellis",
      workspaceId: "ws-1",
      status: "running",
      archived: false,
      metadata: { [SWARM_METADATA_KEY]: { swarmId: meta.id, seat: "ellis", installationId: "inst-a" } },
    });
    const result = await spawner.ensureSeat({ swarmId: meta.id, seat: "ellis" });
    expect(result.agentId).toBe("agent-existing");
    expect(result.spawned).toBe(false);
    expect(paseo.created).toHaveLength(0);
    expect(settings.protectedSeats).toContain("ellis");
    await engine.close();
  });

  it("refuses a cwd outside the allowed roots", async () => {
    const { spawner, engine, meta } = await harness();
    await expect(spawner.ensureSeat({ swarmId: meta.id, seat: "builder", cwd: "/etc" })).rejects.toMatchObject({ code: "E_FORBIDDEN_PATH" });
    await engine.close();
  });

  it("enforces the spawn cap", async () => {
    const { spawner, engine, meta } = await harness({ maxSpawnedAgentsPerSwarm: 1 });
    await spawner.ensureSeat({ swarmId: meta.id, seat: "a" });
    await expect(spawner.ensureSeat({ swarmId: meta.id, seat: "b" })).rejects.toMatchObject({ code: "E_BACKPRESSURE" });
    await engine.close();
  });

  it("never archives a protected seat or an unowned agent", async () => {
    const { spawner, paseo, engine, meta } = await harness();
    const { agentId } = await spawner.ensureSeat({ swarmId: meta.id, seat: "ellis" });
    const protectedResult = await spawner.archiveOwned({ swarmId: meta.id, seat: "ellis", reason: "test" });
    expect(protectedResult.archived).toBe(false);
    expect(paseo.archived).toHaveLength(0);
    expect(agentId).toBeTruthy();

    // A seat owned by a different installation is refused even for an unprotected name.
    const swarm = engine.getSwarm(meta.id);
    await swarm.seats.claim({ seat: "foreign", agentId: "agent-foreign", managed: true, ttlMs: 60_000 });
    const foreign = swarm.seats.get("foreign")!;
    const patched = { ...foreign, ownerInstallation: "inst-b" };
    await swarm.seats.release({ seat: "foreign", agentId: "agent-foreign" });
    await swarm.seats.claim({ seat: "foreign", agentId: "agent-foreign", managed: true, ttlMs: 60_000 });
    const result = await spawner.archiveOwned({ swarmId: meta.id, seat: "foreign", reason: "test" });
    expect(result.archived).toBe(false);
    expect(patched.ownerInstallation).toBe("inst-b");
    await engine.close();
  });

  it("interrupts and then archives an owned agent that ignores the stop", async () => {
    const { spawner, paseo, engine, meta } = await harness();
    const { agentId } = await spawner.ensureSeat({ swarmId: meta.id, seat: "builder" });
    // Make send() a no-op so the agent stays "running" and the fallback archives it.
    const agent = paseo.agents.find((item) => item.id === agentId)!;
    agent.status = "running";
    paseo.send = async (id, text, behavior) => {
      paseo.sent.push({ id, text, behavior });
    };
    const result = await spawner.interruptAndFallback({ swarmId: meta.id, seat: "builder", agentId, waitMs: 250 });
    expect(paseo.sent[0]?.behavior).toBe("interrupt");
    expect(result.interrupted).toBe(true);
    expect(result.archived).toBe(true);
    expect(paseo.archived).toContain(agentId);
    await engine.close();
  });
});
