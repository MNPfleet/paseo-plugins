import { describe, expect, it } from "vitest";
import { TaskRegistry } from "../server/stop";

const SWARM = "00000000-0000-4000-8000-000000000050";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("TaskRegistry stop protocol", () => {
  it("stops a cooperative task cleanly", async () => {
    const registry = new TaskRegistry({ stopGraceMs: 500 });
    const task = registry.register({ swarmId: SWARM, seat: "builder", agentId: "a1" });
    const finished = new Promise<void>((resolve) => {
      task.signal.addEventListener("abort", () => {
        task.done();
        resolve();
      });
    });
    const report = await registry.stop({ scope: "self", target: { swarmId: SWARM, agentId: "a1" }, reason: "user pressed stop" });
    await finished;
    expect(report.aborted).toBe(1);
    expect(report.stoppedCleanly).toBe(1);
    expect(report.fallbackUsed).toBe(0);
    expect(registry.size).toBe(0);
  });

  it("runs the fallback when a task ignores the abort", async () => {
    let fallbackRan = false;
    const registry = new TaskRegistry({ stopGraceMs: 30, fallbackTimeoutMs: 500 });
    registry.register({
      swarmId: SWARM,
      seat: "rogue",
      agentId: "a2",
      fallback: async () => {
        fallbackRan = true;
      },
    });
    const report = await registry.stop({ scope: "swarm", target: { swarmId: SWARM }, reason: "stop" });
    expect(fallbackRan).toBe(true);
    expect(report.fallbackUsed).toBe(1);
    expect(report.orphaned).toBe(0);
  });

  it("marks a task orphaned when even the fallback fails", async () => {
    const orphaned: string[] = [];
    const registry = new TaskRegistry({ stopGraceMs: 20, fallbackTimeoutMs: 50, onOrphan: (task) => orphaned.push(task.id) });
    registry.register({ swarmId: SWARM, seat: "rogue", fallback: async () => wait(200) });
    const report = await registry.stop({ scope: "all", reason: "plugin shutdown" });
    expect(report.orphaned).toBe(1);
    expect(orphaned).toHaveLength(1);
  });

  it("ignores tasks outside the stop scope", async () => {
    const registry = new TaskRegistry({ stopGraceMs: 50 });
    const other = registry.register({ swarmId: "00000000-0000-4000-8000-000000000099" });
    const report = await registry.stop({ scope: "swarm", target: { swarmId: SWARM }, reason: "stop" });
    expect(report.aborted).toBe(0);
    expect(other.signal.aborted).toBe(false);
    other.done();
  });

  it("settles many stuck tasks in parallel, not one by one", async () => {
    const registry = new TaskRegistry({ stopGraceMs: 20, fallbackTimeoutMs: 1_000 });
    for (let i = 0; i < 5; i += 1) {
      registry.register({ swarmId: SWARM, fallback: async () => wait(100) });
    }
    const started = Date.now();
    const report = await registry.stop({ scope: "all", reason: "stop" });
    const elapsed = Date.now() - started;
    expect(report.fallbackUsed).toBe(5);
    // Sequential settlement would take >= 500 ms; parallel stays near 100 ms.
    expect(elapsed).toBeLessThan(400);
  });
});
