// Composer pills for the session reader: TWO pills per workspace agent.
//
//   speed — idle action: single tap reads the last message; double-tap reads
//           the last 2 (within 200ms). Tap-while-reading stops instantly.
//           Single/double share one 200ms window, so a lone read waits for it;
//           both outcomes are reads, so a mistimed gesture can never silently
//           change anything.
//   follow — idle action: single tap toggles auto-read; double-tap cycles the
//           speed 1→1.25→1.5→2x (speed pill repaints to confirm).
//
// Proven host element only: the action button. Full session reads stay on
// `/read-session all`; `/read-session N` reads the last N.
//
// Colorless by design: the descriptor carries no color fields, so pills render
// in the host theme automatically — no hardcoded colors anywhere here, which is
// what keeps them integrated when the user switches theme. State is carried by
// icon + label swaps; the host animates the swap natively. Labels carry no
// words except the speed value itself (PILL_BLANK keeps icon-only pills valid:
// the host requires label text or the pill never appears).
//
// Client-graph safe: the only import is type-only (erased at compile), so no
// runtime module enters the bundle. Errors surface via
// `console.error("[session-reader] …")` + a temporary pill flash; no toasts
// (hook-only, impossible in these callbacks).
import type {
  PluginButton,
  PluginButtonRegistration,
  PluginClientContext,
} from "@getpaseo/plugin/client";
import { SPEED_KEYS, SPEED_TO_LENGTH_SCALE, type SpeedKey } from "../shared/read-settings";

export interface PillHandlers {
  /** Speed-pill single tap: read the newest assistant reply. */
  onReadPress(agentId: string): void;
  /** Speed-pill double tap: read the N most recent messages. */
  onReadMore(agentId: string, count: number): void;
  /** Tapped while reading: halt playback for this agent. */
  onStop(agentId?: string): void;
  /** Follow pill tapped: toggle live follow for this agent. */
  onFollowToggle(agentId: string): void;
  /** A workspace agent appeared; used for persisted auto-read. */
  onAgentSynced?(agentId: string, title?: string | null): void;
}

export interface PillOptions {
  initialSpeed?: SpeedKey;
  onSpeedChange?: (speed: SpeedKey) => void;
}

export interface PillController {
  stop(): void;
  flashError(agentId: string): void;
  /** Transient check-mark confirmation, then repaint. */
  flashNote(agentId: string): void;
  setReading(agentId: string, reading: boolean): void;
  setFollowing(agentId: string, following: boolean): void;
  /** Current default speed as piper length_scale (undefined = server default). */
  getSpeed(): number | undefined;
  getSpeedKey(): SpeedKey;
  setSpeedKey(speed: SpeedKey): void;
}

/**
 * Invisible label: the host requires label text on composer pills (empty
 * labels fail validation and the pill never appears), so icon-only pills
 * carry a zero-width space — nothing visible, validation satisfied.
 */
export const PILL_BLANK = "​";

/** Pill ids (host keys registrations by installation, pill id, agent). */
const SPEED_ID = "read-speed";
const FOLLOW_ID = "read-follow";

/**
 * Speed-level icon so the level reads at a glance where the value label is
 * crowded out. The text label ("1.25x") stays the source of truth. Turtle /
 * Rabbit / Zap are standard Lucide names like the long-proven Gauge, but if
 * the host ever rejects one, registration retries with Gauge (see syncPill)
 * instead of losing every pill.
 */
const SPEED_ICONS: Record<SpeedKey, string> = {
  "1": "Turtle",
  "1.25": "Gauge",
  "1.5": "Rabbit",
  "2": "Zap",
};

const READ_TITLE = "Read last message";
const STOP_TITLE = "Stop playback";
const FOLLOW_TITLE = "Auto-read";
const FLASH_TITLE = "⚠ Read";
const FLASH_MS = 4_000;
const NOTE_MS = 1_500;
/** Second tap within this window turns two singles into a double-tap. */
const DOUBLE_TAP_MS = 200;

function isSpeedKey(value: unknown): value is SpeedKey {
  return typeof value === "string" && (SPEED_KEYS as readonly string[]).includes(value);
}

/**
 * Start the agents-directory → composer-pill sync.
 *
 * Never throws: directory, registration, subscription, and callback failures
 * are logged with the `[session-reader]` prefix (plus a pill flash for the
 * latter) and the plugin stays alive.
 */
export function startPillSync(
  client: PluginClientContext,
  handlers: PillHandlers,
  opts: PillOptions = {},
): PillController {
  interface Tracked {
    speed: PluginButtonRegistration;
    follow: PluginButtonRegistration;
    workspaceId: string;
  }
  const pills = new Map<string, Tracked>();
  const flashTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const noteTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const reading = new Set<string>();
  const following = new Set<string>();

  let speedKey: SpeedKey = opts.initialSpeed ?? "1.25";
  let stopped = false;
  let unsubscribe: (() => void) | null = null;
  let release: (() => Promise<void>) | null = null;

  const log = (message: string, error: unknown): void =>
    console.error(`[session-reader] ${message}`, error);

  const speedLabel = (): string => `${speedKey}x`;

  const clearFlash = (agentId: string): void => {
    const pending = flashTimers.get(agentId);
    if (pending !== undefined) {
      clearTimeout(pending);
      flashTimers.delete(agentId);
    }
  };
  const clearNote = (agentId: string): void => {
    const pending = noteTimers.get(agentId);
    if (pending !== undefined) {
      clearTimeout(pending);
      noteTimers.delete(agentId);
    }
  };

  const removePill = (agentId: string): void => {
    const tracked = pills.get(agentId);
    if (!tracked) return;
    pills.delete(agentId);
    clearFlash(agentId);
    clearNote(agentId);
    clearTap(agentId);
    for (const reg of [tracked.speed, tracked.follow]) {
      try {
        reg.remove();
      } catch (error) {
        log("pill remove failed", error);
      }
    }
  };

  /** Pill callbacks must never throw into the host. */
  const guard = (agentId: string, action: () => void): void => {
    try {
      action();
    } catch (error) {
      log("pill action failed", error);
      flashError(agentId);
    }
  };

  // Tap timing is back, but harmless this time: every outcome below is either
  // a read or a stop/speed action the user tapped for — nothing fires that a
  // mistimed gesture could mistake for something else.
  const cycleSpeed = (): void => {
    const next = SPEED_KEYS[(SPEED_KEYS.indexOf(speedKey) + 1) % SPEED_KEYS.length];
    setSpeedKey(next);
    try {
      opts.onSpeedChange?.(next);
    } catch (error) {
      log("speed save failed", error);
    }
  };

  const tapPending = new Map<string, ReturnType<typeof setTimeout>>();
  const tapLast = new Map<string, number>();

  const clearTap = (agentId: string): void => {
    const timer = tapPending.get(agentId);
    if (timer !== undefined) {
      clearTimeout(timer);
      tapPending.delete(agentId);
    }
    tapLast.delete(agentId);
  };

  const onSpeedTapSingle = (agentId: string): void => {
    if (reading.has(agentId)) return;
    guard(agentId, () => handlers.onReadPress(agentId));
  };
  const onSpeedTapDouble = (agentId: string): void => {
    guard(agentId, () => handlers.onReadMore(agentId, 2));
  };
  const onFollowTapSingle = (agentId: string): void => {
    guard(agentId, () => handlers.onFollowToggle(agentId));
  };
  const onFollowTapDouble = (agentId: string): void => {
    guard(agentId, () => cycleSpeed());
  };

  const onSpeedPress = (agentId: string): void => {
    if (reading.has(agentId)) {
      clearTap(agentId);
      guard(agentId, () => handlers.onStop(agentId));
      return;
    }
    const now = Date.now();
    const prev = tapLast.get(agentId) ?? 0;
    tapLast.set(agentId, now);
    if (now - prev < DOUBLE_TAP_MS) {
      clearTap(agentId);
      onSpeedTapDouble(agentId);
      return;
    }
    tapPending.set(
      agentId,
      setTimeout(() => {
        tapPending.delete(agentId);
        if (stopped) return;
        onSpeedTapSingle(agentId);
      }, DOUBLE_TAP_MS),
    );
  };

  const onFollowPress = (agentId: string): void => {
    const now = Date.now();
    const prev = tapLast.get(agentId) ?? 0;
    tapLast.set(agentId, now);
    if (now - prev < DOUBLE_TAP_MS) {
      clearTap(agentId);
      onFollowTapDouble(agentId);
      return;
    }
    tapPending.set(
      agentId,
      setTimeout(() => {
        tapPending.delete(agentId);
        if (stopped) return;
        onFollowTapSingle(agentId);
      }, DOUBLE_TAP_MS),
    );
  };

  const makeSpeedButton = (agentId: string): PluginButton =>
    reading.has(agentId)
      ? {
          title: STOP_TITLE,
          icon: "CircleStop",
          label: "Stop",
          behavior: {
            kind: "action",
            // Fire-and-forget by contract: the handler must return immediately
            // so the host never parks the button busy and Stop stays tappable.
            onPress: () => onSpeedPress(agentId),
          },
        }
      : {
          title: READ_TITLE,
          icon: SPEED_ICONS[speedKey],
          label: speedLabel(),
          behavior: {
            kind: "action",
            onPress: () => onSpeedPress(agentId),
          },
        };

  // Follow pill: waveform icon + one-dot state (● on / ○ off). Single taps
  // toggle after the window; a rapid double-tap cycles the speed instead.
  const makeFollowButton = (agentId: string): PluginButton => ({
    title: FOLLOW_TITLE,
    icon: "AudioLines",
    label: following.has(agentId) ? "●" : "○",
    behavior: {
      kind: "action" as const,
      onPress: () => onFollowPress(agentId),
    },
  });

  /** Repaint one pill with a complete button (title + behavior together). */
  const paint = (
    agentId: string,
    pick: (t: Tracked) => PluginButtonRegistration,
    button: PluginButton,
  ): void => {
    const tracked = pills.get(agentId);
    if (!tracked) return;
    try {
      pick(tracked).update({ ...button });
    } catch (error) {
      log("pill update failed", error);
    }
  };
  const paintSpeed = (agentId: string): void => {
    paint(agentId, (t) => t.speed, makeSpeedButton(agentId));
  };
  const paintFollow = (agentId: string): void => {
    paint(agentId, (t) => t.follow, makeFollowButton(agentId));
  };

  const setReading = (agentId: string, isReading: boolean): void => {
    // A visible error flash wins; just record intent.
    if (flashTimers.has(agentId)) {
      if (isReading) reading.add(agentId);
      else reading.delete(agentId);
      return;
    }
    clearNote(agentId);
    if (isReading) reading.add(agentId);
    else reading.delete(agentId);
    if (!pills.get(agentId)) return;
    paintSpeed(agentId);
  };

  const setFollowing = (agentId: string, isFollowing: boolean): void => {
    if (flashTimers.has(agentId)) {
      if (isFollowing) following.add(agentId);
      else following.delete(agentId);
      return;
    }
    clearNote(agentId);
    if (isFollowing) following.add(agentId);
    else following.delete(agentId);
    if (!pills.get(agentId)) return;
    paintFollow(agentId);
  };

  const flashError = (agentId: string): void => {
    const tracked = pills.get(agentId);
    if (!tracked) return;
    clearFlash(agentId);
    clearNote(agentId);
    reading.delete(agentId);
    try {
      tracked.speed.update({ title: FLASH_TITLE, label: PILL_BLANK, icon: "VolumeX" });
    } catch (error) {
      log("pill flash failed", error);
      return;
    }
    flashTimers.set(
      agentId,
      setTimeout(() => {
        flashTimers.delete(agentId);
        if (stopped) return;
        // Full repaint so title, label, icon and behavior never disagree.
        paintSpeed(agentId);
      }, FLASH_MS),
    );
  };

  const flashNote = (agentId: string): void => {
    const tracked = pills.get(agentId);
    if (!tracked || reading.has(agentId) || flashTimers.has(agentId)) return;
    clearNote(agentId);
    try {
      tracked.speed.update({ icon: "Check" });
    } catch (error) {
      log("pill note failed", error);
      return;
    }
    noteTimers.set(
      agentId,
      setTimeout(() => {
        noteTimers.delete(agentId);
        if (stopped) return;
        paintSpeed(agentId);
      }, NOTE_MS),
    );
  };

  /**
   * Mirror shared-browser's `syncPill`: agents without a `workspaceId` get no
   * pills (the host throws `Plugin composer pill needs an agent` otherwise);
   * an unchanged registration is left untouched; otherwise remove-then-add so
   * a changed workspace never leaves a stale registration.
   */
  const syncPill = (agent: { id: string; workspaceId?: string | null; title?: string | null }): void => {
    if (stopped) return;
    if (!agent.workspaceId) {
      removePill(agent.id);
      return;
    }
    const current = pills.get(agent.id);
    if (current?.workspaceId === agent.workspaceId) return;
    removePill(agent.id);
    let speed: PluginButtonRegistration | null = null;
    try {
      const common = { workspaceId: agent.workspaceId, agentId: agent.id } as const;
      const registerSpeed = (iconOverride?: string): PluginButtonRegistration => {
        const button = makeSpeedButton(agent.id);
        return client.addComposerPill({
          id: SPEED_ID,
          ...common,
          button: iconOverride ? { ...button, icon: iconOverride } : button,
        });
      };
      try {
        speed = registerSpeed();
      } catch {
        // The dynamic speed icon may be unknown to this host: retry once with
        // the long-proven Gauge rather than losing every pill over an icon.
        speed = registerSpeed("Gauge");
      }
      const follow = client.addComposerPill({ id: FOLLOW_ID, ...common, button: makeFollowButton(agent.id) });
      pills.set(agent.id, { speed, follow, workspaceId: agent.workspaceId });
      try {
        handlers.onAgentSynced?.(agent.id, agent.title ?? undefined);
      } catch (error) {
        log("agent synced hook failed", error);
      }
    } catch (error) {
      // Partial registration must never leak: if follow failed after speed
      // succeeded, take speed back down so the next sync retries cleanly.
      if (speed) {
        try {
          speed.remove();
        } catch {
          // ignore
        }
      }
      log("addComposerPill failed", error);
    }
  };

  /**
   * Full resync from a subscription snapshot. Absent agents are pruned only
   * when the snapshot is complete (`hasMore === false`); a partial page must
   * not evict agents that live on later pages.
   */
  const reconcile = (
    entries: ReadonlyArray<{ agent: { id: string; workspaceId?: string | null; title?: string | null } }>,
    canPrune: boolean,
  ): void => {
    if (stopped) return;
    const present = new Set<string>();
    for (const { agent } of entries) {
      if (agent.workspaceId) present.add(agent.id);
      syncPill(agent);
    }
    if (!canPrune) return;
    for (const agentId of [...pills.keys()]) {
      if (!present.has(agentId)) removePill(agentId);
    }
  };

  void (async () => {
    try {
      const res = await client.paseo.agents.list({ subscribe: {} });
      if (stopped) {
        void res.subscription
          .release()
          .catch((error: unknown) => log("subscription release failed", error));
        return;
      }
      release = res.subscription.release;
      for (const { agent } of res.entries) syncPill(agent);
      unsubscribe = res.subscription.subscribe({
        snapshot: (snapshot) =>
          reconcile(snapshot.entries, !snapshot.pageInfo?.hasMore),
        update: (message) => {
          if (stopped || message.type !== "agent_update") return;
          const payload = message.payload;
          if (payload.kind === "remove") removePill(payload.agentId);
          else syncPill(payload.agent);
        },
        error: (error) => log("subscription error", error),
      });
    } catch (error) {
      log("pill sync failed to start", error);
    }
  })();

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    for (const timer of flashTimers.values()) clearTimeout(timer);
    flashTimers.clear();
    for (const timer of noteTimers.values()) clearTimeout(timer);
    noteTimers.clear();
    reading.clear();
    following.clear();
    tapPending.forEach((timer) => clearTimeout(timer));
    tapPending.clear();
    tapLast.clear();
    for (const agentId of [...pills.keys()]) removePill(agentId);
    pills.clear();
    try {
      unsubscribe?.();
    } catch (error) {
      log("subscription unsubscribe failed", error);
    }
    unsubscribe = null;
    const pendingRelease = release;
    release = null;
    if (pendingRelease) {
      try {
        void pendingRelease().catch((error: unknown) =>
          log("subscription release failed", error),
        );
      } catch (error) {
        log("subscription release failed", error);
      }
    }
  };

  const getSpeedKey = (): SpeedKey => speedKey;

  const setSpeedKey = (speed: SpeedKey): void => {
    if (!isSpeedKey(speed) || speed === speedKey) return;
    speedKey = speed;
    // Repaint every speed pill so the value stays current (skips reading
    // pills, which show Stop until playback ends).
    for (const [id] of pills) {
      if (!reading.has(id)) paintSpeed(id);
    }
  };

  const getSpeed = (): number | undefined =>
    // The server default IS 1.25x (length_scale 0.8), so the default key omits
    // the argument entirely — preserving the pinned one-arg speak call shape.
    speedKey === "1.25" ? undefined : SPEED_TO_LENGTH_SCALE[speedKey];

  return {
    stop,
    flashError,
    flashNote,
    setReading,
    setFollowing,
    getSpeed,
    getSpeedKey,
    setSpeedKey,
  };
}
