import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "@getpaseo/client";
import { DEFAULT_SETTINGS, type SwarmSettings } from "../shared/protocol";
import { swarmCreateRpc, swarmEventsSubscription, swarmListRpc, swarmMailListRpc, swarmMetricsRpc, swarmStatusRpc, swarmStopRpc } from "../shared/contracts";
import { swarmSettingsDefinition } from "../shared/settings";
import { SwarmEngine } from "./engine";
import { SeatSpawner } from "./spawner";
import { createPaseoPort, type PaseoPort } from "./paseo-port";
import { OwnershipLedger } from "./ledger";
import { IntervalDriver, DaemonScheduler } from "./scheduler";
import { PaseoMailBridge } from "./mail-bridge";
import { swarmTools } from "./tools";
import { agentsLedgerDir, pluginDataRoot } from "./paths";
import { systemClock } from "./clock";

interface Ready {
  engine: SwarmEngine;
  settings: SwarmSettings;
  tools: ReturnType<typeof swarmTools>;
  spawner(): SeatSpawner;
  pollBridges(): Promise<void>;
  ticker: IntervalDriver;
}

/**
 * Everything the plugin contributes, built synchronously (Paseo requires
 * registrations during contribute) with async initialisation behind `ready()`.
 */
export interface SwarmRuntime {
  ready(): Promise<Ready>;
  dispose(): Promise<void>;
}

export function startSwarmRuntime(server: PluginServerContext): SwarmRuntime {
  const settingsHandle = server.registerSettings(swarmSettingsDefinition);
  const dataRoot = pluginDataRoot();
  const ledger = new OwnershipLedger(agentsLedgerDir(dataRoot));

  let port: PaseoPort | null = null;
  let spawner: SeatSpawner | null = null;
  let initPromise: Promise<Ready> | null = null;
  const turnTasks = new Map<string, { done: () => void }>();

  const attach = (api: PaseoApi): void => {
    if (port) return;
    port = createPaseoPort(api);
  };

  const init = async (): Promise<Ready> => {
    const state = await settingsHandle.read();
    const settings: SwarmSettings = state.status === "ready" ? { ...DEFAULT_SETTINGS, ...state.values } : DEFAULT_SETTINGS;
    const engine = await SwarmEngine.create({ dataRoot, settings });
    const tools = swarmTools(engine);
    const bridges = new Map<string, PaseoMailBridge>();
    const pollBridges = async (): Promise<void> => {
      if (!settings.paseoMailDataDir) return;
      for (const meta of engine.listSwarms()) {
        const swarm = engine.getSwarm(meta.id);
        let bridge = bridges.get(meta.id);
        if (!bridge) {
          bridge = new PaseoMailBridge({ dir: settings.paseoMailDataDir, mailbox: swarm.mailbox, seats: swarm.seats, swarmId: meta.id, clock: systemClock });
          bridges.set(meta.id, bridge);
        }
        await bridge.poll().catch(() => undefined);
      }
    };
    const makeSpawner = (): SeatSpawner => {
      if (!spawner) {
        if (!port) throw new Error("Paseo API not attached yet");
        spawner = new SeatSpawner({ engine, paseo: port, ledger, settings, installationId: engine.installation, clock: systemClock });
      }
      return spawner;
    };
    const daemonScheduler = settings.schedulerEnabled ? new DaemonScheduler({ executable: settings.paseoBin }) : null;
    const ticker = new IntervalDriver({
      intervalMs: Math.max(2_000, Math.min(settings.rotationIntervalMs, settings.heartbeatMs)),
      run: async () => {
        await engine.tick();
        // Execute accepted spawn proposals idempotently (adoption makes replay safe).
        for (const proposal of engine.acceptedUnapplied("spawn")) {
          if (!port) break; // no daemon API attached yet; retry next beat
          const seat = typeof proposal.payload.seat === "string" ? proposal.payload.seat : null;
          if (seat) {
            await makeSpawner()
              .ensureSeat({ swarmId: proposal.swarmId, seat })
              .catch((error) => engine.countError((error as { code?: string })?.code ?? "E_INTERNAL"));
          }
          engine.markApplied(proposal.id);
        }
        // Accepted policy proposals may ask for a daemon schedule. Idempotent
        // across restarts by deterministic schedule name.
        if (daemonScheduler) {
          for (const proposal of engine.acceptedUnapplied("policy")) {
            const prompt = typeof proposal.payload.schedulePrompt === "string" ? proposal.payload.schedulePrompt : null;
            if (!prompt) {
              engine.markApplied(proposal.id);
              continue;
            }
            try {
              const name = `swarm-${proposal.id}`.slice(0, 100);
              const existing = await daemonScheduler.list();
              if (!existing.some((schedule) => schedule.name === name)) {
                await daemonScheduler.create({
                  prompt,
                  every: typeof proposal.payload.every === "string" ? proposal.payload.every : "1h",
                  name,
                  provider: settings.defaultProvider || undefined,
                });
              }
              engine.markApplied(proposal.id);
            } catch (error) {
              engine.countError((error as { code?: string })?.code ?? "E_INTERNAL");
            }
          }
        }
        await pollBridges();
      },
      onError: (error) => engine.countError((error as { code?: string })?.code ?? "E_INTERNAL"),
    });
    ticker.start();
    return {
      engine,
      settings,
      tools,
      spawner: makeSpawner,
      pollBridges,
      ticker,
    };
  };

  const ready = (): Promise<Ready> => (initPromise ??= init());

  // ------------------------------------------------------------- lifecycle hooks
  server.addHook("agent.create.before", async ({ request }) => {
    try {
      await ready();
      const note = [
        "Swarm coordination is available on this daemon.",
        "Use the swarm_* tools to join a seat, exchange durable ordered mail, and claim tasks.",
        "Never archive another agent's seat; never put secrets in mail (use file paths).",
        "When the user presses Stop, end your turn immediately.",
      ].join(" ");
      const systemPrompt = request.config.systemPrompt ? `${request.config.systemPrompt}\n\n${note}` : note;
      return { ...request, config: { ...request.config, systemPrompt } };
    } catch {
      return; // a hook failure must never block agent creation
    }
  });

  server.addHook("agent.open.before", async ({ request }, context) => {
    if (request.purpose === "history") return;
    attach(context.paseo);
    const { tools } = await ready();
    const existing = new Set(request.tools.map((tool) => tool.name));
    return { ...request, tools: [...request.tools, ...tools.filter((tool) => !existing.has(tool.name))] };
  });

  server.addHook("agent.turn.before", async ({ agent }, context) => {
    attach(context.paseo);
    const { engine } = await ready();
    const swarm = engine.swarmOfAgent(agent.id);
    if (!swarm) return;
    const seat = swarm.seats.findByAgent(agent.id);
    const task = engine.stops.register({
      swarmId: swarm.id,
      seat: seat?.seat ?? null,
      agentId: agent.id,
      kind: "turn",
      fallback: async () => {
        if (!seat) return;
        await ready()
          .then((state) => state.spawner())
          .then((value) => value.interruptAndFallback({ swarmId: swarm.id, seat: seat.seat, agentId: agent.id }));
      },
    });
    turnTasks.set(agent.id, { done: task.done });
  });

  server.addHook("agent.turn.after", async ({ agent }) => {
    turnTasks.get(agent.id)?.done();
    turnTasks.delete(agent.id);
  });

  const releaseSeat = async (agentId: string, status: "stopped") => {
    const { engine } = await ready();
    const swarm = engine.swarmOfAgent(agentId);
    const seat = swarm?.seats.findByAgent(agentId);
    if (swarm && seat) await swarm.seats.release({ seat: seat.seat, agentId, status });
  };
  server.addHook("agent.archive.after", async ({ agent }) => {
    await releaseSeat(agent.id, "stopped").catch(() => undefined);
  });
  server.addHook("agent.close.after", async ({ agent }) => {
    await releaseSeat(agent.id, "stopped").catch(() => undefined);
  });

  // ---------------------------------------------------------------------- RPCs
  server.handle(swarmListRpc, async () => {
    const { engine } = await ready();
    const swarms = [];
    for (const meta of engine.listSwarms()) {
      const status = await engine.status(meta.id);
      swarms.push({ id: meta.id, name: meta.name, createdAt: meta.createdAt, seats: status.seats.length, backlog: status.backlog });
    }
    return { swarms };
  });

  server.handle(swarmCreateRpc, async ({ name }) => {
    const { engine } = await ready();
    const meta = await engine.createSwarm({ name, createdBy: "dashboard" });
    return { id: meta.id, name: meta.name, createdAt: meta.createdAt };
  });

  server.handle(swarmStatusRpc, async ({ swarmId }) => {
    const { engine } = await ready();
    const status = await engine.status(swarmId);
    return { swarmId, ...status };
  });

  server.handle(swarmMailListRpc, async ({ swarmId, limit }) => {
    const { engine } = await ready();
    return { mails: engine.mailFor(swarmId, limit) };
  });

  server.handle(swarmMetricsRpc, async () => {
    const { engine } = await ready();
    return { metrics: engine.metricsSnapshot() };
  });

  server.handle(swarmStopRpc, async ({ swarmId, reason }) => {
    const { engine } = await ready();
    const result = await engine.stop({ swarmId, reason });
    return { stopped: result.report.aborted, seatsReleased: result.seatsReleased };
  });

  server.handle(swarmEventsSubscription, async (input, context) => {
    const { engine } = await ready();
    const last = new Map<string, string>();
    while (!context.signal.aborted) {
      try {
        const metrics = engine.metricsSnapshot();
        await context.push({ type: "metrics", metrics });
        if (input.swarmId) {
          const status = await engine.status(input.swarmId);
          const leaderKey = JSON.stringify(status.leader);
          if (last.get("leader") !== leaderKey) {
            last.set("leader", leaderKey);
            await context.push({ type: "leader", swarmId: input.swarmId, leader: status.leader });
          }
          for (const seat of status.seats.slice(0, 20)) {
            const key = JSON.stringify(seat);
            if (last.get(`seat:${seat.seat}`) === key) continue;
            last.set(`seat:${seat.seat}`, key);
            await context.push({ type: "seat", swarmId: input.swarmId, seat });
          }
        }
      } catch {
        // A transient read error must not kill the subscription.
      }
      await sleepUntilAborted(2_000, context.signal);
    }
  });

  const unsubscribeSettings = settingsHandle.subscribe(() => {
    // Settings are applied at plugin start; a reload applies them. Logging here
    // keeps the change visible without silently reconfiguring live limits.
  });

  return {
    ready,
    async dispose() {
      unsubscribeSettings();
      const state = await initPromise?.catch(() => null);
      if (state) {
        await state.ticker.stop();
        await state.engine.close();
      }
    },
  };
}

function sleepUntilAborted(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
