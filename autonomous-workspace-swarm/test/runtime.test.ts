import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { startSwarmRuntime, type SwarmRuntime } from "../server/runtime";
import { DEFAULT_SETTINGS, type SwarmSettings } from "../shared/protocol";

const dirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];
const originalHome = process.env.PASEO_HOME;

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  if (originalHome === undefined) delete process.env.PASEO_HOME;
  else process.env.PASEO_HOME = originalHome;
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

type Hook = (payload: unknown, context: unknown) => unknown;
type Handler = (input: unknown, context: unknown) => unknown;

/** Minimal stand-in for the daemon's plugin host: records what the plugin registers. */
async function harness(settings: Partial<SwarmSettings> = {}, existingHome?: string) {
  const home = existingHome ?? (await mkdtemp(path.join(os.tmpdir(), "swarm-runtime-")));
  if (!existingHome) dirs.push(home);
  process.env.PASEO_HOME = home;
  const hooks = new Map<string, Hook[]>();
  const handlers = new Map<string, Handler>();
  const values = { ...DEFAULT_SETTINGS, ...settings };
  const server = {
    registerSettings: () => ({
      read: async () => ({ status: "ready", revision: "1", values }),
      subscribe: () => () => {},
    }),
    addHook: (name: string, handler: Hook) => {
      const list = hooks.get(name) ?? [];
      list.push(handler);
      hooks.set(name, list);
      return () => {};
    },
    handle: (contract: { name: string }, handler: Handler) => {
      handlers.set(contract.name, handler);
    },
    notifications: { send: async () => ({ status: "sent", notificationId: "n1" }) },
  } as unknown as PluginServerContext;

  const runtime: SwarmRuntime = startSwarmRuntime(server);
  cleanups.push(() => runtime.dispose());
  const ready = await runtime.ready();
  return { runtime, ready, hooks, handlers, home };
}

describe("swarm runtime wiring", () => {
  it("registers hooks, RPCs and the subscription", async () => {
    const { hooks, handlers } = await harness();
    expect([...hooks.keys()].sort()).toEqual(
      ["agent.archive.after", "agent.close.after", "agent.create.before", "agent.open.before", "agent.turn.after", "agent.turn.before"].sort(),
    );
    expect([...handlers.keys()].sort()).toEqual(
      ["swarm.create", "swarm.events", "swarm.list", "swarm.mail.list", "swarm.metrics", "swarm.status", "swarm.stop"].sort(),
    );
  });

  it("adds the swarm toolset and the coordination note to agents", async () => {
    const { hooks } = await harness();
    const open = hooks.get("agent.open.before")![0]!;
    const result = (await open({ request: { purpose: "interactive", tools: [] } }, { paseo: {} })) as { tools: Array<{ name: string }> };
    expect(result.tools).toHaveLength(14);
    expect(result.tools.map((tool) => tool.name)).toContain("swarm_join");

    const create = hooks.get("agent.create.before")![0]!;
    const created = (await create({ request: { config: { provider: "opencode", cwd: "/tmp" } } }, { paseo: {} })) as { config: { systemPrompt?: string } };
    expect(created.config.systemPrompt).toContain("Swarm coordination");
  });

  it("serves create, list, status, metrics and stop", async () => {
    const { handlers } = await harness();
    const created = (await handlers.get("swarm.create")!({ name: "wired" }, {})) as { id: string; name: string };
    expect(created.name).toBe("wired");
    const list = (await handlers.get("swarm.list")!({}, {})) as { swarms: Array<{ id: string }> };
    expect(list.swarms.map((swarm) => swarm.id)).toContain(created.id);
    const status = (await handlers.get("swarm.status")!({ swarmId: created.id }, {})) as { seats: unknown[]; backlog: number };
    expect(status.seats).toEqual([]);
    expect(status.backlog).toBe(0);
    const metrics = (await handlers.get("swarm.metrics")!({}, {})) as { metrics: { mailSent: number } };
    expect(metrics.metrics.mailSent).toBe(0);
    const stopped = (await handlers.get("swarm.stop")!({ swarmId: created.id, reason: "test" }, {})) as { stopped: number; seatsReleased: number };
    expect(stopped).toEqual({ stopped: 0, seatsReleased: 0 });
  });

  it("streams aggregate events until the subscriber aborts", async () => {
    const { handlers } = await harness();
    const controller = new AbortController();
    const events: Array<{ type: string }> = [];
    const handler = handlers.get("swarm.events")!;
    const running = handler(
      {},
      {
        push: async (event: { type: string }) => {
          events.push(event);
        },
        signal: controller.signal,
      },
    ) as Promise<void>;
    setTimeout(() => controller.abort(), 50);
    await running;
    expect(events.length).toBeGreaterThan(0);
    expect(events[0]!.type).toBe("metrics");
  });

  it("recovers a swarm created by an earlier runtime instance", async () => {
    const first = await harness();
    const created = (await first.handlers.get("swarm.create")!({ name: "persisted" }, {})) as { id: string };
    await first.runtime.dispose();
    cleanups.length = 0;

    const second = await harness({}, first.home);
    const list = (await second.handlers.get("swarm.list")!({}, {})) as { swarms: Array<{ id: string }> };
    expect(list.swarms.map((swarm) => swarm.id)).toContain(created.id);
    const status = (await second.handlers.get("swarm.status")!({ swarmId: created.id }, {})) as { recoveredAt: string | null };
    expect(status.recoveredAt).not.toBeNull();
  });
});
