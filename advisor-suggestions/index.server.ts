import type { PaseoApi } from "@getpaseo/client";
import type {
  PluginHookContext,
  PluginServerContext,
} from "@getpaseo/plugin/server";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import {
  type AdvisorSettings,
  type AdvisorSuggestion,
  advisorSettingsDefinition,
  getLatestAdvisorSuggestions,
  shortAdvisorName,
} from "./shared/advisor";
import { shouldTriggerAdvisor } from "./server/advisor/detect";
import {
  buildAdvisorPrompt,
  condenseTranscript,
} from "./server/advisor/condense";
import {
  latestOutputText,
  permissionQuestionText,
} from "./server/advisor/inspect";
import {
  PrimaryDebounce,
  SeenTurns,
  advisorsForPrimary,
  collectAdvisorIds,
} from "./server/advisor/guard";
import {
  type AdvisorChannel,
  inviteAdvisor,
  resolveCloneProvider,
  runBackgroundClone,
  toSuggestion,
} from "./server/advisor/invite";
import {
  HOOK_BUDGET_MS,
  effectiveBudgets,
  lenientSettings,
} from "./shared/advisor";
import { PendingUpgrades } from "./server/advisor/pending";
import {
  SuggestionStore,
  publishSuggestions,
} from "./server/advisor/publish";
import {
  NotifyRouteRegistry,
  publishNotice,
} from "./server/advisor/notice";
import {
  startNotifyServer,
  type NotifyServerHandle,
} from "./server/advisor/notify-server";
import {
  SWEEP_TIMEOUT_MS,
  isSweepDue,
  resolveSeatTarget,
} from "./server/advisor/sweep";
import {
  SEAT_TITLE,
  PLUGIN_BORN_MARKER,
  advisorBrief,
  advisorSeatStatus,
  buildSeatSystemPrompt,
  buildSweepPrompt,
  createAdvisorSeat,
  parseSeatReply,
} from "./shared/advisor";

const store = new SuggestionStore();
const seen = new SeenTurns();
const debounce = new PrimaryDebounce();
/** Snapshot requests waiting for their advisor to go idle (live upgrade). */
const pendingUpgrades = new PendingUpgrades();
/** Background clone flights outside the hook budget, one per primary. */
const cloneFlights = new Map<string, AbortController>();

/** Daemon-backed channel: live advisor turns via run()+refetch. */
function daemonChannel(paseo: PaseoApi): AdvisorChannel {
  return {
    async getStatus(advisorId: string): Promise<string | null> {
      const handle = paseo.agents.ref(advisorId);
      const snap = await handle.refresh();
      return snap?.agent?.status ?? handle.status ?? null;
    },
    async runAndRead(
      advisorId: string,
      prompt: string,
      timeoutMs: number,
      signal: AbortSignal,
    ): Promise<string | null> {
      if (signal.aborted) return null;
      const handle = paseo.agents.ref(advisorId);
      // run() has no signal param — race it against hook abort so a hung
      // advisor can never wedge the event handler past the hook budget.
      const aborted = new Promise<null>((resolve) => {
        if (signal.aborted) resolve(null);
        else signal.addEventListener("abort", () => resolve(null), { once: true });
      });
      const ran = (async (): Promise<string | null> => {
        await handle.run(prompt, { timeoutMs });
        if (signal.aborted) return null;
        const page = await handle.timeline.refetch({ limit: 50 });
        const items = extractItems(page);
        return latestOutputText(items);
      })();
      return Promise.race([ran, aborted]);
    },
    async runVoiceClone(args): Promise<string | null> {
      if (args.signal.aborted) {
        console.log(`[advisor] voice clone aborted before start for ${args.advisorId}`);
        return null;
      }
      const source = paseo.agents.ref(args.advisorId);
      const snap = await source.refresh();
      const provider = resolveCloneProvider(
        snap?.agent?.provider,
        snap?.agent?.model,
      );
      const cwd = snap?.agent?.cwd;
      if (!provider || !cwd) {
        console.log(
          `[advisor] voice clone skipped for ${args.advisorId}: provider=${snap?.agent?.provider ?? "?"} model=${snap?.agent?.model ?? "?"} cwd=${cwd ?? "?"} (no refresh snapshot?)`,
        );
        return null;
      }
      let clone: Awaited<ReturnType<typeof paseo.agents.create>> | null =
        null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      // Settled flips the moment the race resolves: late continuations of
      // `ran` must not touch the (possibly archived) clone afterwards.
      let settled = false;
      try {
        // Creation itself is raced: a hung create must neither wedge the
        // hook past budget nor pin a cloneFlights entry forever.
        const abortCreate = new Promise<{ clone: null }>((resolve) => {
          if (args.signal.aborted) resolve({ clone: null });
          else
            args.signal.addEventListener("abort", () => resolve({ clone: null }), {
              once: true,
            });
        });
        const createTimeout = new Promise<{ clone: null }>((resolve) => {
          timer = setTimeout(() => {
            console.log(
              `[advisor] voice clone creation timed out for ${args.advisorId}`,
            );
            resolve({ clone: null });
          }, Math.min(args.timeoutMs, 10000));
        });
        const created = await Promise.race([
          paseo.agents
            .create({
              config: {
                provider,
                systemPrompt: args.systemPrompt,
                // Deliberately no toolPolicy: an empty preapproval list would
                // make every tool call ask permission from a ghost agent.
                // Prompt says tool-free; the run timeout is the backstop.
              },
              cwd,
              title: `[advisor-shadow] ${shortAdvisorName(args.advisorTitle)}`,
            })
            .then((c) => ({ clone: c }) as const)
            .catch((err) => {
              console.error(
                `[advisor] voice clone create failed for ${args.advisorId}:`,
                err,
              );
              return { clone: null } as const;
            }),
          abortCreate,
          createTimeout,
        ]);
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (!created.clone || args.signal.aborted) return null;
        clone = created.clone;
        const aborted = new Promise<null>((resolve) => {
          if (args.signal.aborted) resolve(null);
          else args.signal.addEventListener("abort", () => resolve(null), { once: true });
        });
        const expired = new Promise<null>((resolve) => {
          timer = setTimeout(() => {
            console.log(
              `[advisor] voice clone timed out after ${args.timeoutMs}ms for ${args.advisorId}`,
            );
            resolve(null);
          }, args.timeoutMs + 5000);
        });
        const ran = (async (): Promise<string | null> => {
          try {
            const result = await clone.run(args.prompt, { timeoutMs: args.timeoutMs });
            console.log(
              `[advisor] shadow turn finished: status=${result.status} lastMessage=${JSON.stringify((result.lastMessage ?? "").slice(0, 160))} error=${result.error ?? "none"}`,
            );
            if (args.signal.aborted || settled) return null;
            const page = await clone.timeline.refetch({ limit: 20 });
            if (args.signal.aborted || settled) return null;
            // Prefer the run's own last message; fall back to the timeline.
            const direct = (result.lastMessage ?? "").trim();
            if (direct !== "") return direct;
            return latestOutputText(extractItems(page));
          } catch (err) {
            // Post-settle rejections (e.g. refetch after archive) stay silent
            // by design; genuine failures get logged.
            if (!settled) {
              console.error(
                `[advisor] voice clone turn failed for ${args.advisorId}:`,
                err,
              );
            }
            return null;
          }
        })();
        const finished = await Promise.race([ran, aborted, expired]);
        settled = true;
        if (finished === null && !args.signal.aborted) {
          console.log(
            `[advisor] voice clone empty result for ${args.advisorId} (turn produced no text?)`,
          );
        }
        return finished;
      } finally {
        if (timer) clearTimeout(timer);
        if (clone) {
          try {
            await clone.archive();
          } catch (err) {
            console.error(
              `[advisor] shadow clone archive failed for ${args.advisorId}:`,
              err,
            );
          }
        }
      }
    },
  };
}

/**
 * Fire-and-forget voice clone outside the hook budget. Aborts any prior
 * background flight for the same primary so rapid triggers cannot stack
 * shadow agents. Errors handled inside runBackgroundClone; never throws.
 */
function startBackgroundClone(args: {
  paseo: PaseoApi;
  primaryId: string;
  advisorId: string;
  advisorTitle: string;
  prompt: string;
  rowKey: string | null;
}): void {
  cloneFlights.get(args.primaryId)?.abort();
  const controller = new AbortController();
  cloneFlights.set(args.primaryId, controller);
  const channel = daemonChannel(args.paseo);
  const primary = args.paseo.agents.ref(args.primaryId);
  void runBackgroundClone(
    {
      channel,
      store,
      publish: (primaryId, rowKey, suggestions) =>
        publishSuggestions(primary.timeline, primaryId, rowKey, suggestions),
      signal: controller.signal,
    },
    {
      primaryId: args.primaryId,
      advisorId: args.advisorId,
      advisorTitle: args.advisorTitle,
      prompt: args.prompt,
      rowKey: args.rowKey,
      timeoutMs: 45000,
    },
  )
    .catch((err) => {
      console.error(
        `[advisor] background clone failed for ${args.primaryId}:`,
        err,
      );
    })
    .finally(() => {
      if (cloneFlights.get(args.primaryId) === controller) {
        cloneFlights.delete(args.primaryId);
      }
    });
}

function extractItems(page: unknown): AgentTimelineItem[] {
  if (!page || typeof page !== "object") return [];
  const p = page as Record<string, unknown>;
  for (const key of ["items", "timeline", "entries"]) {
    if (Array.isArray(p[key])) {
      // Timeline refetch wraps each record: {provider, item, timestamp, seq...}.
      // The item carries the discriminated union; raw event timelines do not.
      return (p[key] as unknown[])
        .map((x) =>
          x !== null && typeof x === "object" && "item" in x && x.item !== null
            ? (x as Record<string, unknown>).item
            : x,
        )
        .filter((x): x is AgentTimelineItem => !!x && typeof x === "object");
    }
  }
  return [];
}

async function readSettings(
  read: () => Promise<
    | { status: "ready"; values: unknown }
    | { status: "invalid"; error: string }
  >,
): Promise<AdvisorSettings | null> {
  try {
    const state = await read();
    if (state.status !== "ready") {
      console.error(`[advisor] settings invalid: ${state.error}`);
      return null;
    }
    // Lenient: one bad row must not wedge the whole lane — salvage valid
    // pairs and name the dropped rows. Fully-unparseable docs stay invalid.
    const lenient = lenientSettings(state.values);
    if (!lenient) {
      console.error("[advisor] settings unparseable, lane idle until fixed");
      return null;
    }
    if (lenient.dropped.length > 0) {
      console.error(
        `[advisor] settings dropped invalid pair rows: ${lenient.dropped.join(",")}`,
      );
    }
    return lenient.settings;
  } catch (err) {
    console.error("[advisor] settings read failed:", err);
    return null;
  }
}

async function hasPendingQuestion(
  paseo: PaseoApi,
  agentId: string,
): Promise<boolean> {
  try {
    const handle = paseo.agents.ref(agentId);
    const snap = await handle.refresh();
    const pending =
      snap?.agent?.pendingPermissions ?? handle.pendingPermissions ?? [];
    return pending.some(
      (p) =>
        (p as { kind?: string }).kind === "question" ||
        (p as { request?: { kind?: string } }).request?.kind === "question",
    );
  } catch {
    return false;
  }
}

async function advisorTitle(
  paseo: PaseoApi,
  advisorId: string,
): Promise<string> {
  try {
    const handle = paseo.agents.ref(advisorId);
    const snap = await handle.refresh();
    const cur = snap?.agent as { title?: unknown } | undefined;
    return typeof cur?.title === "string" && cur.title !== ""
      ? cur.title
      : advisorId;
  } catch {
    return advisorId;
  }
}

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(advisorSettingsDefinition);

  server.handle(getLatestAdvisorSuggestions, (input) => ({
    suggestions: store.get(input.primaryId),
  }));

  // --- Info tier: universal notify primitive + light seat + sweeps ---
  // Approved design: decision cards untouched; notices flow three ways —
  // notify tool (any injected agent, mid-turn), scheduled sweeps, on-demand
  // briefs (RPC from the panel). Sweep/brief cards publish to the primary's
  // chat; notify cards publish to the CALLING agent's own chat.

  let paseoRef: PaseoApi | null = null;
  const ensurePaseo = (paseo: PaseoApi): void => {
    if (paseoRef === null) paseoRef = paseo;
  };

  const notifyRoutes = new NotifyRouteRegistry();
  const notifyServer: NotifyServerHandle = startNotifyServer({
    onNotify: async (call) => {
      const route = notifyRoutes.resolve(call.agentToken);
      if (!route) {
        console.error(
          `[advisor] notify call unrouted (token present: ${call.agentToken !== null})`,
        );
        return "failed: notify is not routed to a chat yet — recreate the agent so the plugin can bind it.";
      }
      if (paseoRef === null) {
        console.error("[advisor] notify call dropped: no host connection yet");
        return "failed: plugin not connected — retry in a few seconds.";
      }
      try {
        const publisher = paseoRef.agents.ref(route.agentId).timeline;
        const ok = await publishNotice(
          publisher,
          {
            agentId: route.agentId,
            agentTitle: route.agentTitle,
            primaryId: route.agentId,
            via: "notify",
          },
          call.text,
        );
        if (!ok) {
          console.error(`[advisor] notify from ${route.agentId} dropped (sanitize/size)`);
          return "failed: notice empty or oversized — drop it.";
        }
        return "posted.";
      } catch (err) {
        console.error(`[advisor] notify publish failed for ${route.agentId}:`, err);
        return "failed: could not append the card.";
      }
    },
    log: console.log,
  });

  let seatAgentId: string | null = null;
  let seatProviderUsed: string | null = null;
  const lastSweepAt = new Map<string, number>();
  const sweepsInFlight = new Set<string>();

  function seatStatus(): Promise<{
    agentId: string | null;
    provider: string | null;
    busy: boolean | null;
  }> {
    return (async () => {
      if (!seatAgentId) return { agentId: null, provider: null, busy: null };
      let busy: boolean | null = null;
      try {
        const snap = await paseoRef?.agents
          .ref(seatAgentId)
          .refresh();
        busy = snap?.agent?.status === "running" ? true : snap ? false : null;
      } catch {
        busy = null;
      }
      return { agentId: seatAgentId, provider: seatProviderUsed, busy };
    })();
  }

  async function createSeat(
    paseo: PaseoApi,
  ): Promise<
    | { ok: true; agentId: string; title: string; provider: string }
    | { ok: false; error: string }
  > {
    ensurePaseo(paseo);
    const parsed = await readSettings(() => settings.read() as never);
    if (!parsed) {
      return { ok: false, error: "Settings unreadable — reset plugin settings first." };
    }
    if (seatAgentId) {
      // Recreate is idempotent: an old seat never accumulates duplicates.
      try {
        await paseo.agents.ref(seatAgentId).archive();
      } catch {
        /* already gone */
      }
      seatAgentId = null;
    }
    const firstPair = parsed
      .advisorPairs.filter((p) => p.enabled)[0];
    let inherit: { provider?: string; model?: string; cwd?: string } | null = null;
    if (firstPair) {
      try {
        const snap = await paseo.agents.ref(firstPair.advisorIds[0]).refresh();
        if (snap?.agent) {
          inherit = {
            provider: snap.agent.provider,
            model: snap.agent.model ?? undefined,
            cwd: snap.agent.cwd ?? undefined,
          };
        }
      } catch {
        inherit = null;
      }
    }
    const target = resolveSeatTarget(parsed, inherit);
    if ("error" in target) return { ok: false, error: target.error };
    const cwd = target.cwd ?? null;
    if (!cwd) {
      return {
        ok: false,
        error:
          "No project folder for the seat — map a pair first so it inherits that advisor's folder.",
      };
    }
    const handle = await paseo.agents.create({
      config: {
        provider: target.provider,
        systemPrompt: buildSeatSystemPrompt(),
      },
      cwd,
      title: SEAT_TITLE,
    });
    seatAgentId = handle.id;
    seatProviderUsed = target.provider;
    console.log(
      `[advisor] info seat created: ${handle.id} on ${target.provider} (${target.source}, cwd ${cwd})`,
    );
    return {
      ok: true,
      agentId: handle.id,
      title: SEAT_TITLE,
      provider: target.provider,
    };
  }

  async function briefPrimary(
    paseo: PaseoApi,
    primaryId: string,
    via: "sweep" | "brief",
  ): Promise<{ published: number; skipped: string | null }> {
    const parsed = await readSettings(() => settings.read() as never);
    if (!parsed) return { published: 0, skipped: "Settings invalid — reset plugin settings." };
    const pairs = parsed.advisorPairs.filter((p) => p.enabled);
    if (pairs.length === 0) return { published: 0, skipped: "No advisor pair mapped." };
    if (!seatAgentId) {
      return { published: 0, skipped: "Info seat not created — create it in settings." };
    }
    if (sweepsInFlight.has(primaryId)) {
      return {
        published: 0,
        skipped: via === "brief" ? "A sweep for this agent is already running." : null,
      };
    }
    const seatSnap = await paseo.agents.ref(seatAgentId).refresh();
    if (seatSnap && seatSnap.agent?.status === "running") {
      return {
        published: 0,
        skipped: via === "brief" ? "Info seat busy — try again shortly." : null,
      };
    }
    sweepsInFlight.add(primaryId);
    try {
      const page = await paseo.agents
        .ref(primaryId)
        .timeline.refetch({ limit: 40, projection: "canonical" });
      const items = extractItems(page);
      const condensed = condenseTranscript(items, parsed.condensedCharLimit);
      console.log(
        `[advisor] sweep transcript for ${primaryId}: ${condensed.text.length} chars from ${items.length} items`,
      );
      const prompt = buildSweepPrompt({
        primaryTitle: paseo.agents.ref(primaryId).current()?.title ?? primaryId,
        text: condensed.text,
        lastQuestion: condensed.lastQuestion,
      });
      const controller = new AbortController();
      const reply = await daemonChannel(paseo).runAndRead(
        seatAgentId,
        prompt,
        SWEEP_TIMEOUT_MS,
        controller.signal,
      );
      const notices = parseSeatReply(reply ?? "", 5);
      lastSweepAt.set(primaryId, Date.now());
      if (notices.length === 0) return { published: 0, skipped: null };
      const publisher = paseo.agents.ref(primaryId).timeline;
      let published = 0;
      for (const line of notices) {
        const ok = await publishNotice(
          publisher,
          {
            agentId: seatAgentId,
            agentTitle: SEAT_TITLE,
            primaryId,
            via,
          },
          line,
        );
        if (ok) published++;
      }
      return { published, skipped: null };
    } finally {
      sweepsInFlight.delete(primaryId);
    }
  }

  async function sweepTick(): Promise<void> {
    try {
      const parsed = await readSettings(() => settings.read() as never);
      if (!parsed || !parsed.sweepEnabled || paseoRef === null) return;
      // Settings-driven seat swap: when the user pins an explicit seat
      // provider/model different from the seat's birth model (models get
      // deprecated server-side), retire the stale seat so auto-provision
      // rebuilds it on the new target.
      if (seatAgentId && parsed.seatProvider !== "" && seatProviderUsed !== null) {
        const wantProvider = resolveSeatTarget(parsed, null);
        if (!("error" in wantProvider) && seatProviderUsed !== wantProvider.provider) {
          try {
            await paseoRef.agents.ref(seatAgentId).archive();
          } catch {
            /* already gone */
          }
          seatAgentId = null;
          seatProviderUsed = null;
          console.log("[advisor] sweep: retired stale-model seat for re-provision");
        }
      }
      // Self-provisioning: with sweeps on, the seat is created once here,
      // so the one-tap Create in settings is convenience, not a requirement.
      if (!seatAgentId) {
        try {
          const created = await createSeat(paseoRef);
          if (created.ok) {
            console.log(`[advisor] sweep: seat auto-created ${created.agentId}`);
          } else {
            console.error(`[advisor] sweep: seat auto-create failed: ${created.error}`);
          }
        } catch (err) {
          console.error("[advisor] sweep: seat auto-create failed:", err);
        }
      }
      if (!seatAgentId) return;
      const pairs = parsed.advisorPairs.filter((p) => p.enabled);
      for (const pair of pairs) {
        if (!isSweepDue(lastSweepAt.get(pair.primaryId), parsed.sweepIntervalMin)) {
          continue;
        }
        if (sweepsInFlight.has(pair.primaryId)) continue;
        try {
          const out = await briefPrimary(paseoRef, pair.primaryId, "sweep");
          if (out.skipped) console.log(`[advisor] sweep ${pair.primaryId}: ${out.skipped}`);
          else if (out.published > 0) {
            console.log(`[advisor] sweep ${pair.primaryId}: ${out.published} notice(s)`);
          } else {
            console.log(`[advisor] sweep ${pair.primaryId}: 0 notices (nothing notable)`);
          }
        } catch (err) {
          // Set spacing even on failure so a dead primary never hot-loops.
          lastSweepAt.set(pair.primaryId, Date.now());
          console.error(`[advisor] sweep failed for ${pair.primaryId}:`, err);
        }
      }
    } catch (err) {
      console.error("[advisor] sweep tick failed:", err);
    }
  }

  server.handle(advisorSeatStatus, async (_input, { paseo }) => {
    ensurePaseo(paseo);
    return seatStatus();
  });
  server.handle(createAdvisorSeat, async (_input, { paseo }) => {
    return createSeat(paseo);
  });
  server.handle(advisorBrief, async (input, { paseo }) => {
    ensurePaseo(paseo);
    try {
      return await briefPrimary(paseo, input.primaryId, "brief");
    } catch (err) {
      console.error(`[advisor] brief failed for ${input.primaryId}:`, err);
      return {
        published: 0,
        skipped: `Brief failed: ${String(err).slice(0, 140)}`,
      };
    }
  });

  /**
   * Injection happens at CREATE time only — the SDK exposes no post-hoc
   * config mutation for agent MCP servers. Existing agents must be
   * re-created to pick the notify tool up (settings copy says so).
   */
  server.before("agent.create", async (evt, { paseo }) => {
    ensurePaseo(paseo);
    try {
      const parsed = await readSettings(() => settings.read() as never);
      if (!parsed || !parsed.notifyEnabled) return;
      // Plugin-born agents must not get the notify tool: the info seat's
      // notices are parsed from its reply text, and shadow voice clones
      // ride the existing decision machinery. The create-hook request
      // carries no title, so plugin-born agents are identified by a
      // marker baked into their system prompts.
      const mk = evt.request.config.systemPrompt;
      if (
        evt.request.config.internal ||
        (typeof mk === "string" && mk.includes(PLUGIN_BORN_MARKER))
      ) {
        return;
      }
      const { url } = await notifyServer.ready;
      const token = notifyRoutes.mint();
      const base = evt.request.config;
      const toolPolicy = base.toolPolicy ?? { preapproved: [] };
      return {
        config: {
          ...base,
          mcpServers: {
            ...(base.mcpServers ?? {}),
            advisor: { type: "http", url: `${url}?agent=${token}` },
          },
          toolPolicy: {
            preapproved: [
              ...toolPolicy.preapproved,
              { kind: "mcp", server: "advisor", tool: "notify" },
            ],
          },
        },
        env: evt.request.env,
      } satisfies { config: typeof base; env: typeof evt.request.env };
    } catch (err) {
      console.error("[advisor] notify injection skipped on create failure:", err);
      return;
    }
  });

  server.on("agent.created", (event, { paseo }) => {
    ensurePaseo(paseo);
    notifyRoutes.onCreated(event.agent.id, event.agent.title ?? null);
  });

  const sweepTimer = setInterval(() => {
    void sweepTick();
  }, 60_000);


  /**
   * Shared fan-out: invite each mapped advisor and publish rows.
   * Used by turn_ended (row key = turnId) and permission_requested
   * (row key = request id, so a redelivered request replaces its row).
   */
  async function advisePrimary(args: {
    paseo: PaseoApi;
    signal: AbortSignal;
    primaryId: string;
    primaryTitle: string;
    timeline: readonly AgentTimelineItem[];
    rowKey: string | null;
    lastQuestionOverride?: string;
    cfg: AdvisorSettings;
  }): Promise<number> {
    const { paseo, signal, primaryId, primaryTitle, timeline, rowKey, cfg } =
      args;
    const flight = debounce.begin(primaryId);
    const combined = hookSignal(signal, flight.controller.signal);
    try {
      const condensed = condenseTranscript(
        timeline,
        cfg.condensedCharLimit,
      );
      if (args.lastQuestionOverride) {
        condensed.lastQuestion = args.lastQuestionOverride.slice(0, 280);
      }
      const channel = daemonChannel(paseo);
      // In-hook live slice is deliberately short: a slow advisor turn must
      // not eat the 30s hook budget before the snapshot path runs (an
      // aborted hook used to fall through to the template silently). Full
      // quality arrives async via background clone + turn-end upgrade.
      // effectiveBudgets (shared) is what the panel displays — same numbers.
      const { liveMs, snapshotMs: snapMs } = effectiveBudgets(cfg);

      // One advisor's throw must never lose the others' results.
      const settled = await Promise.allSettled(
        advisorsForPrimary(
          cfg.advisorPairs.filter((p) => p.enabled),
          primaryId,
        ).map(async (advisorId): Promise<AdvisorSuggestion | null> => {
          if (
            combined.aborted ||
            !debounce.isCurrent(primaryId, flight.generation)
          ) {
            return null;
          }
          const title = await advisorTitle(paseo, advisorId);
          const prompt = buildAdvisorPrompt({
            advisorTitle: title,
            primaryTitle,
            condensed,
          });
          const res = await inviteAdvisor(channel, {
            advisorId,
            advisorTitle: title,
            primaryId,
            prompt,
            lastQuestion: condensed.lastQuestion,
            liveTimeoutMs: liveMs,
            snapshotTimeoutMs: snapMs,
            snapshotOnBusy: cfg.snapshotOnBusy,
            signal: combined,
          });
          if (res.kind === "skipped") return null;
          // Queue a live upgrade only when the user got the template note
          // (no advice in it). When the clone already delivered real advice,
          // a later live turn disagreeing with it would only confuse — never
          // contradict advice the user may have acted on.
          if (res.kind === "snapshot" && res.source === "template") {
            // Busy (or failed) advisor: queue a live upgrade for when its
            // turn ends. The upgrade re-appends with the same row id,
            // replacing this snapshot card in place.
            pendingUpgrades.add({
              advisorId,
              advisorTitle: title,
              primaryId,
              primaryTitle,
              prompt,
              lastQuestion: condensed.lastQuestion,
              rowKey,
              liveTimeoutMs: liveMs,
              createdAt: Date.now(),
            });
            // Belt and suspenders: the advisor's turn-end may never arrive
            // (or arrive too late), so ALSO chase it with a background clone
            // outside the hook budget. Whichever lands first wins; the row id
            // makes the second write idempotent.
            startBackgroundClone({
              paseo,
              primaryId,
              advisorId,
              advisorTitle: title,
              prompt,
              rowKey,
            });
          }
          return toSuggestion(res, {
            advisorId,
            advisorTitle: title,
            primaryId,
          });
        }),
      );

      if (!debounce.isCurrent(primaryId, flight.generation)) return 0;
      const suggestions: AdvisorSuggestion[] = [];
      for (const r of settled) {
        if (r.status !== "fulfilled") {
          console.error(`[advisor] advisor fan-out failed for ${primaryId}:`, r.reason);
          continue;
        }
        if (r.value) suggestions.push(r.value);
      }
      if (suggestions.length === 0) return 0;
      // Timeline rows first, store second: the card is the primary surface,
      // and an abort between the two must not leave polled suggestions with
      // no visible row.
      const primary = paseo.agents.ref(primaryId);
      const published = await publishSuggestions(
        primary.timeline,
        primaryId,
        rowKey,
        suggestions,
      );
      if (published > 0) store.set(primaryId, suggestions);
      console.log(
        `[advisor] published ${published} suggestion(s) for ${primaryId}`,
      );
      return published;
    } finally {
      debounce.finish(primaryId, flight.generation);
    }
  }

  server.on("agent.turn_ended", async (event, context: PluginHookContext) => {
    const { paseo, signal } = context;
    const agentId = event.agent.id;
    // Turn activity doubles as the module's paseo wiring: the sweep timer has
    // no hook context of its own, so without this it idles forever after a
    // reload until the settings screen is opened.
    ensurePaseo(paseo);
    try {
      // Dedupe: the daemon may redeliver the same turn event.
      if (seen.has(agentId, event.turnId)) return;
      seen.add(agentId, event.turnId);

      const cfg = await readSettings(() => settings.read() as never);
      if (!cfg) return;
      if (cfg.proactive) {
        console.error("[advisor] proactive mode is v1-disabled; ignoring flag");
      }
      const pairs = cfg.advisorPairs.filter((p) => p.enabled);
      if (pairs.length === 0) return;

      const pendingQuestion = await hasPendingQuestion(paseo, agentId);
      const decision = shouldTriggerAdvisor(
        {
          agentId,
          parentAgentId: event.agent.parentAgentId,
          outcomeKind: event.outcome.kind,
          timeline: event.timeline,
          pendingQuestion,
        },
        {
          advisorIds: [...collectAdvisorIds(pairs)],
          triggerMode: cfg.triggerMode,
        },
      );
      console.log(
        `[advisor] trigger ${agentId}: ${decision.trigger ? "go" : `no (${decision.reason})`}`,
      );
      if (!decision.trigger) return;

      const advisorIds = advisorsForPrimary(pairs, agentId);
      if (advisorIds.length === 0) return;

      await advisePrimary({
        paseo,
        signal,
        primaryId: agentId,
        primaryTitle: event.agent.title ?? agentId,
        timeline: event.timeline,
        rowKey: event.turnId,
        cfg,
      });
    } catch (err) {
      // Event-handler errors are logged against the plugin; Alice's turn
      // already completed and must never be affected.
      console.error(`[advisor] turn handler failed for ${agentId}:`, err);
    }
  });

  server.on(
    "agent.permission_requested",
    async (event, context: PluginHookContext) => {
      const { paseo, signal } = context;
      const agentId = event.agent.id;
      try {
        // Only question cards get advisor input; tool/plan/mode/other
        // approvals are noise for a decision advisor.
        if (event.request.kind !== "question") return;
        // Dedupe: redelivered request events replace the same row.
        if (seen.has(agentId, event.request.id)) return;
        seen.add(agentId, event.request.id);

        const cfg = await readSettings(() => settings.read() as never);
        if (!cfg) return;
        const pairs = cfg.advisorPairs.filter((p) => p.enabled);
        if (pairs.length === 0) return;
        // Advisor role wins; subagent primaries are out of scope (v1).
        if (collectAdvisorIds(pairs).has(agentId)) return;
        if (event.agent.parentAgentId) return;
        if (advisorsForPrimary(pairs, agentId).length === 0) return;

        // No timeline in this event — refetch the recent window, raced
        // against the hook abort so a slow fetch cannot hold the question
        // card. The advise run itself is fire-and-forget: the permission
        // card must never wait on advisor work, and results publish to the
        // timeline whenever they land.
        const timeline = await Promise.race([
          paseo.agents
            .ref(agentId)
            .timeline.refetch({ limit: 50 })
            .then(extractItems)
            .catch((err) => {
              console.error(`[advisor] timeline refetch failed for ${agentId}:`, err);
              return [];
            }),
          new Promise<readonly AgentTimelineItem[]>((resolve) => {
            if (signal.aborted) resolve([]);
            else signal.addEventListener("abort", () => resolve([]), { once: true });
          }),
        ]);
        const questionText = permissionQuestionText(
          event.request.title,
          event.request.description,
        );

        // Detached run: a fresh never-aborting signal, because the hook's
        // own signal may die with this handler while the advise run (with
        // its own per-step timeouts) continues in the background. Debounce
        // still prevents overlapping runs for the same primary.
        const detached = new AbortController().signal;
        void advisePrimary({
          paseo,
          signal: detached,
          primaryId: agentId,
          primaryTitle: event.agent.title ?? agentId,
          timeline,
          rowKey: event.request.id,
          lastQuestionOverride: questionText || undefined,
          cfg,
        }).catch((err) => {
          console.error(`[advisor] background advise failed for ${agentId}:`, err);
        });
      } catch (err) {
        // Never interfere with the pending permission request.
        console.error(`[advisor] permission handler failed for ${agentId}:`, err);
      }
    },
  );

  server.on("agent.turn_ended", async (event, context: PluginHookContext) => {
    // Live-upgrade path: an advisor whose turn just completed may have
    // queued snapshot requests. Run them live now and replace the snapshot
    // cards in place (same row id). The primary-path handler above ignores
    // advisors, so this listener never double-fires for the same event.
    const { paseo, signal } = context;
    const advisorId = event.agent.id;
    // Same as the primary path: turn activity keeps the module wired for the
    // timer-driven sweeps and seat auto-provisioning.
    ensurePaseo(paseo);
    try {
      if (event.outcome.kind !== "completed") return;
      const queued = pendingUpgrades.take(advisorId);
      if (queued.length === 0) return;
      const cfg = await readSettings(() => settings.read() as never);
      if (!cfg) {
        // Settings unreadable: put the queue back instead of dropping it.
        for (const pending of queued) pendingUpgrades.add({ ...pending, createdAt: Date.now() });
        return;
      }
      const channel = daemonChannel(paseo);
      for (let i = 0; i < queued.length; i++) {
        const pending = queued[i];
        if (signal.aborted) {
          // Budget gone: re-queue the rest (fresh timestamps) instead of
          // silently dropping advice the user is still waiting on.
          for (const rest of queued.slice(i)) {
            pendingUpgrades.add({ ...rest, createdAt: Date.now() });
          }
          return;
        }
        try {
          // Policy: live tops everything, but never re-publish over a newer
          // live row (duplicate/redelivered turn events).
          const current = store
            .get(pending.primaryId)
            .find((s) => s.advisorId === advisorId);
          if (current?.live) continue;
          const title = await advisorTitle(paseo, advisorId);
          const text = await channel.runAndRead(
            advisorId,
            pending.prompt,
            Math.min(pending.liveTimeoutMs, HOOK_BUDGET_MS - 6000),
            signal,
          );
          if (!text || text.trim() === "") continue;
          const suggestion = toSuggestion(
            { kind: "live", text },
            {
              advisorId,
              advisorTitle: title,
              primaryId: pending.primaryId,
            },
          );
          const primary = paseo.agents.ref(pending.primaryId);
          const published = await publishSuggestions(
            primary.timeline,
            pending.primaryId,
            pending.rowKey,
            [suggestion],
          );
          if (published > 0) store.upsert(pending.primaryId, suggestion);
          console.log(
            `[advisor] live upgrade published for ${pending.primaryId} (advisor ${advisorId})`,
          );
        } catch (err) {
          // Snapshot card stays; a failed upgrade must never wedge anything.
          console.error(
            `[advisor] live upgrade failed for ${pending.primaryId}:`,
            err,
          );
        }
      }
    } catch (err) {
      console.error(`[advisor] upgrade handler failed for ${advisorId}:`, err);
    }
  });

  console.log("Plugin ready: advisor-suggestions server (info tier armed)");
  return () => {
    clearInterval(sweepTimer);
    notifyServer.close();
    console.log("[advisor] server cleanup: sweep timer + notify server closed");
  };
}

/**
 * Combine the hook abort (30s daemon budget) with the per-primary debounce
 * abort into a single signal for the invite path.
 */
export function hookSignal(
  hook: AbortSignal,
  debounced: AbortSignal,
): AbortSignal {
  if (hook.aborted || debounced.aborted) {
    // Already aborted: return a pre-aborted signal (no DOM lib dependency).
    const c = new AbortController();
    c.abort();
    return c.signal;
  }
  const c = new AbortController();
  const onAbort = () => {
    try {
      c.abort();
    } catch {
      /* ignore */
    }
  };
  hook.addEventListener("abort", onAbort, { once: true });
  debounced.addEventListener("abort", onAbort, { once: true });
  return c.signal;
}
