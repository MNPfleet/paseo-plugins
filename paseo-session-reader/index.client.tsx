// Paseo client entry (0.11) — the only place that touches the PluginClientContext.
//
// Surfaces:
//   read pill (toggle)  → createReader.read(agentId, "last")
//   speed pill          → persisted default speed for pill reads
//   follow pill         → createReader.follow(agentId) live narration
//   slash /read-session → last | all | N | follow | speed | voice
// `client/playback.ts` bridge is registered first so every reader `play()`
// reaches the host's `client.playAudio`.
//
// Client-graph safe: the only non-relative imports are the plugin SDK (type-only,
// erased at compile) and the shared contracts; no `node:` / native module reaches
// the client bundle, as required by the 0.11 compiler and the host runtimeRequire
// whitelist.
// `PluginCleanup` is re-exported from the SDK root, not from `/client`
// (@getpaseo/plugin/dist/contracts.d.ts:89).
import type { PluginCleanup } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { readerSpeak } from "./shared/contracts.shared";
import { SPEED_TO_LENGTH_SCALE, type VoiceKey } from "./shared/read-settings";
import { playHostAudio, registerHostPlayAudio } from "./client/playback";
import { ReadSettingsScreen } from "./client/read-settings-screen";
import { createSettingsStore, isSpeedKey, isVoiceKey } from "./client/read-settings-store";
import { createReader, type Reader, type Scope } from "./client/read";
import { startPillSync } from "./client/pills";

export default function contribute(client: PluginClientContext): PluginCleanup {
  registerHostPlayAudio((source) => client.playAudio(source));

  // Local read state per agent (mirrors pills.setReading; drives the toggle
  // decision and the double-tap guard below).
  const reading = new Set<string>();
  const following = new Map<string, () => void>();
  // Per-agent voice overrides (memory-only): the Settings voice stays the
  // global default; a slash-set voice wins for that agent until reload.
  const agentVoices = new Map<string, VoiceKey>();
  const voiceFor = (agentId: string): VoiceKey => agentVoices.get(agentId) ?? settings.voice();
  // Hardcoded name rule (user's main focus): agents whose title matches always
  // speak female, no per-agent setup needed. Everything else uses the default.
  const FEMALE_VOICE_TITLES = ["ellis"];
  const applyNameRule = (agentId: string, title?: string | null): void => {
    if (typeof title === "string" && FEMALE_VOICE_TITLES.some((n) => title.toLowerCase().includes(n))) {
      agentVoices.set(agentId, "amy");
    }
  };
  // Persisted settings live in the store (client/read-settings-store.ts);
  // it is created after the pills so the initial seed can paint them —
  // previously the seed ran before `pills` existed and always failed silent.
  let settings = createSettingsStore((contract: any, input: any) => client.rpc(contract, input), {
    applySpeed: () => {},
    currentSpeed: () => "1.25",
  });

  // Late-bound: the pill handlers close over `reader`, which is only assigned
  // once `pills` exists (feedback → pills.flashError). `reader?.` guards the
  // theoretical window where the host invokes a menu before contribute returns.
  let reader: Reader | null = null;

  const startRead = (agentId: string, scope: Scope, lengthScale?: number): void => {
    // Fresh-enough settings without blocking the read: the cache was seeded
    // at contribute and refreshes in the background on every tap, so a
    // Settings-screen edit lands on the next tap at the latest — while this
    // tap starts speaking immediately (a blocking read here added a full
    // round-trip before the first word).
    void settings.load();
    // Double-tap guard: a second start while playing would orphan the first
    // audio (the host has no stop-audio API), so ignore it — Stop is one tap.
    if (reading.has(agentId)) return;
    const scale = lengthScale ?? pills.getSpeed();
    reading.add(agentId);
    pills.setReading(agentId, true);
    // Reader is late-bound: if contribute tore down mid-flight it may be
    // null here, and `reader?.read(...)` would throw on `.then` of undefined.
    const narration = reader?.read(
      agentId,
      scope,
      scale === undefined && voiceFor(agentId) === "norman"
        ? undefined
        : {
            ...(scale === undefined ? {} : { lengthScale: scale }),
            ...(voiceFor(agentId) === "norman" ? {} : { voice: voiceFor(agentId) }),
          },
    );
    if (!narration) {
      reading.delete(agentId);
      pills.setReading(agentId, false);
      onErr(new Error("reader unavailable"));
      return;
    }
    void narration
      .then(() => {
        reading.delete(agentId);
        pills.setReading(agentId, false);
      })
      .catch((err) => {
        reading.delete(agentId);
        pills.setReading(agentId, false);
        onPillError(agentId)(err);
      });
  };

  // Single decision point for "tap while playing": reread restarts the
  // narration, toggle stops it. Pill and slash both route through here so
  // the tap-mode setting behaves identically on both surfaces.
  const pressRead = (agentId: string, scope: Scope, lengthScale?: number): void => {
    if (reading.has(agentId)) {
      if (settings.tapMode() === "reread") {
        reader?.stop();
        reading.delete(agentId);
        void startRead(agentId, scope, lengthScale);
      } else {
        stopAgent(agentId);
      }
    } else {
      void startRead(agentId, scope, lengthScale);
    }
  };

  const stopAgent = (agentId: string): void => {
    stopFollow(agentId);
    reader?.stop();
    reading.delete(agentId);
    pills.setReading(agentId, false);
  };

  const subscribeTimelineFor = (
    agentId: string,
    handler: (entry: { item: { type: string; text?: string } }) => void,
  ): (() => void) => {
    const timeline = (
      client.paseo.agents.ref(agentId).timeline as unknown as {
        subscribe: (cb: (ev: unknown) => void) => () => void;
      }
    );
    const raw = timeline.subscribe((ev: unknown) => {
      try {
        const e = (ev as any)?.payload?.event ?? (ev as any)?.event ?? ev;
        if (e?.type === "timeline" && e?.item) {
          handler({ item: { type: e.item.type, text: e.item.text } });
        } else if (e?.type === "error") {
          onErr(e);
        }
      } catch (err) {
        onErr(err);
      }
    });
    return typeof raw === "function" ? raw : () => {};
  };

  // Max concurrent auto-reads: a third follow releases the oldest, so
  // sessions can't accumulate silently across a busy workspace.
  const MAX_FOLLOWS = 2;

  const startFollow = (agentId: string): boolean => {
    if (following.has(agentId)) return true;
    try {
      for (const oldest of [...following.keys()]) {
        if (following.size < MAX_FOLLOWS) break;
        if (oldest !== agentId) stopFollow(oldest);
      }
      // Reader.follow(agentId, opts?) is partner-owned; fall back to a bare
      // timeline subscription until it lands so toggle wiring stays testable.
      const follow = (
        reader as unknown as { follow?: (id: string, opts?: { voice?: string }) => () => void }
      )?.follow;
      const unsub =
        typeof follow === "function"
          ? follow.call(reader, agentId, { voice: voiceFor(agentId) })
          : subscribeTimelineFor(agentId, () => {});
      // Only claim "Auto-read on" when the engine is ACTUALLY following. The
      // engine returns a real closer even when it degrades to a no-op (no
      // subscribeTimeline wired), so isFollowing() — not the closer's presence —
      // is the source of truth. Without this the pill can display "Auto-read:
      // on" while nothing is ever narrated.
      const isFollowing = (reader as unknown as { isFollowing?: (id: string) => boolean })
        ?.isFollowing;
      const engineActive =
        typeof isFollowing === "function" ? isFollowing.call(reader, agentId) === true : false;
      if (typeof unsub === "function" && engineActive) {
        following.set(agentId, unsub);
        pills.setFollowing(agentId, true);
        if (!settings.autoRead()) settings.persistAutoRead(true);
        return true;
      }
      // Engine did not engage: release whatever it handed back and stay off.
      if (typeof unsub === "function") {
        try {
          unsub();
        } catch {
          // ignore
        }
      }
      pills.setFollowing(agentId, false);
      return false;
    } catch (err) {
      onErr(err);
      pills.setFollowing(agentId, false);
      return false;
    }
  };

  const stopFollow = (agentId: string): void => {
    const unsub = following.get(agentId);
    if (unsub) {
      try {
        unsub();
      } catch (err) {
        onErr(err);
      }
      following.delete(agentId);
    }
    pills.setFollowing(agentId, false);
    if (following.size === 0 && settings.autoRead()) settings.persistAutoRead(false);
  };

  const pills = startPillSync(
    client,
    {
      // Own the async work here: pills.ts `guard()` is synchronous, so an escaping
      // rejection would surface as an unhandled rejection with no pill feedback.
      // Every handler returns immediately — the host must never park an action
      // busy, or Stop becomes untappable.
      onReadPress: (agentId) => {
        pressRead(agentId, "last");
      },
      // Menu "Read last N": same toggle semantics as every other read surface
      // (tap while playing stops; tap again to read).
      onReadMore: (agentId, count) => {
        pressRead(agentId, { lastN: count });
      },
      onStop: (agentId) => {
        // Stale Stop paint while idle: just repaint, never nuke follows.
        if (agentId && !reading.has(agentId)) {
          pills.setReading(agentId, false);
          return;
        }
        // Full quiet: halt speech and release every follow subscription, so a
        // followed agent can't start talking again right after the user stopped.
        for (const id of [...following.keys()]) stopFollow(id);
        reader?.stop();
        reading.clear();
        if (agentId) pills.setReading(agentId, false);
        else {
          // Global stop without an agent context: clear all reading paint.
          // (Pills repaint lazily on next sync; nothing to enumerate here.)
        }
      },
      onFollowToggle: (agentId) => {
        if (following.has(agentId)) {
          stopFollow(agentId);
          pills.flashNote(agentId);
        } else if (startFollow(agentId)) {
          // Only report success when the engine is really following; otherwise
          // startFollow already reset the pill and the note would be a lie.
          pills.flashNote(agentId);
        }
      },
      onAgentSynced: (agentId, title) => {
        applyNameRule(agentId, title);
        // Persisted auto-read: newly seen agents start followed automatically.
        // Refresh first so a Settings-screen flip applies without a reload.
        void settings.load().then(() => {
          if (settings.autoRead() && !following.has(agentId)) startFollow(agentId);
        });
      },
    },
    { onSpeedChange: (speed) => settings.persistSpeed(speed) },
  );

  reader = createReader({
    // The host cursor epoch is an opaque string; the reader echoes it back, so
    // re-stringing is identity, not a numeric coercion.
    fetchTimeline: (agentId, opts) =>
      client.paseo.agents
        .ref(agentId)
        .timeline.refetch({
          direction: opts.direction,
          limit: opts.limit,
          ...(opts.cursor ? { cursor: { epoch: String(opts.cursor.epoch), seq: opts.cursor.seq } } : {}),
        }),
    speak: (text, lengthScale, voice) => {
      // Engine-forwarded per-read voice wins (per-agent override); the global
      // setting is the fallback. Unknown names fall back too — the server
      // allowlists, but there is no reason to send it junk. Norman (default)
      // omits the argument.
      const v = isVoiceKey(voice) ? voice : settings.voice();
      const voiceArg = v === "norman" ? {} : { voice: v };
      return lengthScale === undefined
        ? client.rpc(readerSpeak, { text, ...voiceArg })
        : client.rpc(readerSpeak, { text, lengthScale, ...voiceArg });
    },
    play: (base64, mimeType) => playHostAudio(base64, mimeType),
    // Follow narration is speech too: without this, `reading` never learns that
    // a followed agent is speaking, and onStop's stale-paint guard
    // (!reading.has(agentId)) early-returns — leaving follow audio playing.
    onSpeakingChange: (agentId: string, speaking: boolean) => {
      if (speaking) {
        if (!reading.has(agentId)) {
          reading.add(agentId);
          pills.setReading(agentId, true);
        }
      } else if (reading.has(agentId)) {
        reading.delete(agentId);
        pills.setReading(agentId, false);
      }
    },
    feedback: (agentId, message) => {
      console.error(`[session-reader] ${agentId}: ${message}`);
      reading.delete(agentId);
      pills.flashError(agentId);
    },
    subscribeTimeline: (agentId, handler) => subscribeTimelineFor(agentId, handler),
  });

  // The host validates the contribution and throws from addSlashCommand (e.g.
  // "Duplicate client slash command: read-session" when a reload re-runs
  // contribute before the previous cleanup lands). contribute() must never throw
  // — a rejected contribution is discarded wholesale by the host, which would
  // take the pills down with it. Degrade to a no-op cleanup instead: the slash
  // command is the optional surface, the pills are the primary one.
  let cleanupSlash: () => void = () => {};
  try {
    cleanupSlash = client.addSlashCommand({
      name: "read-session",
      description: "Read session messages aloud via piper TTS",
      argumentHint: "[last|all|N|follow|speed|voice] [value]",
      context: "agent",
      onSubmit: (ctx) => {
        const parts = (ctx.args || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
        if (parts.includes("follow")) {
          if (parts.includes("off") || parts.includes("stop")) stopFollow(ctx.agent.id);
          else startFollow(ctx.agent.id);
          return;
        }
        const voiceWord = parts.find(
          (p) => p === "norman" || p === "amy" || p === "male" || p === "female",
        );
        const voiceArg =
          voiceWord === "male" ? "norman" : voiceWord === "female" ? "amy" : voiceWord;
        if (parts.includes("voice") || voiceArg) {
          const key = voiceArg && isVoiceKey(voiceArg) ? voiceArg : settings.voice();
          // Agent-scoped only (this session): the Settings voice stays the
          // global default for every other agent.
          agentVoices.set(ctx.agent.id, key);
          pills.flashNote(ctx.agent.id);
          return;
        }
        const speedArg = parts.find((p) => p === "1" || p === "1.25" || p === "1.5" || p === "2");
        // A bare single digit is a message count (read last N), not a speed:
        // "speed 2" still means 2x, but a lone "2" reads the last 2 messages.
        // Decimals can only be speeds, so they keep working bare.
        const countArg = !parts.includes("speed")
          ? parts.find((p) => /^[1-9]$/.test(p))
          : undefined;
        if (parts.includes("speed") || (speedArg && !countArg)) {
          const key = speedArg && isSpeedKey(speedArg) ? speedArg : pills.getSpeedKey();
          pills.setSpeedKey(key);
          settings.persistSpeed(key);
          return;
        }
        const scope: Scope =
          parts.includes("all") || parts.includes("full")
            ? "all"
            : countArg
              ? { lastN: Number(countArg) }
              : "last";
        const scaleArg = parts.find((p) => {
          if (p === "fast") return true;
          if (p === "clear") return true;
          if (p === countArg) return false;
          const n = Number(p);
          return p !== "" && Number.isFinite(n);
        });
        let lengthScale: number | undefined;
        if (scaleArg === "fast") lengthScale = SPEED_TO_LENGTH_SCALE["1.5"];
        else if (scaleArg === "clear") lengthScale = SPEED_TO_LENGTH_SCALE["1"];
        else if (scaleArg !== undefined) lengthScale = Number(scaleArg);
        pressRead(ctx.agent.id, scope, lengthScale);
      },
    });
  } catch (error) {
    console.error("[session-reader] slash command registration failed", error);
  }

  // Recreate the store now that the pills exist, so the initial seed can
  // paint them (previously the seed ran before `pills` and failed silent).
  settings = createSettingsStore((contract: any, input: any) => client.rpc(contract, input), {
    applySpeed: (speed) => pills.setSpeedKey(speed),
    currentSpeed: () => pills.getSpeedKey(),
  });
  // Seed persisted settings (speed label, auto-read) without blocking setup.
  void settings.load().catch((err) =>
    console.error("[session-reader] settings seed failed", err),
  );

  // Settings screen owns auto-read / speed / tap behavior; the pills and the
  // slash stay as one-tap surfaces. Guarded like the slash command: a failed
  // registration must never take down the pills.
  let cleanupSettings = () => {};
  try {
    cleanupSettings = client.addSettingsScreen({
      id: "read-settings",
      title: "Reader",
      icon: "Volume2",
      Component: ReadSettingsScreen as any,
    });
  } catch (error) {
    console.error("[session-reader] settings screen registration failed", error);
  }

  /** Unexpected rejection from a pill-triggered read: log and flash (spec §7). */
  function onPillError(agentId: string): (err: unknown) => void {
    return (err) => {
      onErr(err);
      pills.flashError(agentId);
    };
  }

  function onErr(err: unknown) {
    console.error("[session-reader]", err);
  }

  return () => {
    for (const unsub of [...following.values()]) {
      try {
        unsub();
      } catch (err) {
        onErr(err);
      }
    }
    following.clear();
    reading.clear();
    agentVoices.clear();
    // First, and before anything else: invalidate any in-flight narration.
    // The generation counter is per-createReader instance, so on a bundle reload
    // the NEW instance's stop() cannot reach a loop started by the OLD one —
    // that stale loop would keep paging, speaking and playing audio with no
    // Stop able to reach it.
    reader?.stop();
    // NOTE: the module-global host playAudio bridge is deliberately NOT released
    // here. On reload the host runs the NEW contribute() first and only then the
    // OLD cleanup — nulling the bridge at this point would clobber the one the
    // new contribution just registered, and every later play() would reject with
    // "host playAudio not available (requires Paseo >= 0.11)" on a 0.11 host.
    // The stale bridge holds only a `client.playAudio` closure and is
    // unconditionally overwritten by the next contribute().
    cleanupSlash();
    cleanupSettings();
    pills.stop();
  };
}
