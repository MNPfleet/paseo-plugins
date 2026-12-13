/**
 * Live "follow" narration: speak an agent's assistant messages as they finish.
 *
 * A live timeline re-emits the SAME message while it streams, so this module
 * never speaks on arrival. A message becomes narratable only after its text has
 * been unchanged for `settleMs` (the quiet period that means the reply is done),
 * and every narrated key is remembered so a later re-emit is never spoken twice.
 *
 * Everything the host gives us is injected (`FollowDeps`) so the whole engine is
 * unit-testable without a live daemon — the same seam `createReader` uses for
 * `fetchTimeline`.
 */

export interface FollowOptions {
  /**
   * Speech rate forwarded to `speak` for every followed message. Omitted means
   * "use the reader's own call shape", i.e. one argument.
   */
  lengthScale?: number;
  /**
   * How long a message must sit unchanged before it counts as complete (ms).
   * Default {@link FOLLOW_SETTLE_MS}.
   */
  settleMs?: number;
  /**
   * Cap on queued-but-unspoken messages per agent; oldest dropped first.
   * Default {@link FOLLOW_QUEUE_LIMIT}.
   */
  maxQueue?: number;
  /**
   * Voice name for every message this follow narrates. Opaque here: the client
   * neither validates nor defaults it — the server owns the allowlist. Omitted
   * entirely (like lengthScale) when the caller did not ask for one.
   */
  voice?: string;
}

/**
 * Timeline entry and synth result shapes are shared with the reader, which owns
 * the canonical definitions. Imported type-only: erased at compile time, so this
 * adds no runtime edge in the client bundle.
 */
import type { SpeakResult, TimelineEntry } from "./read";
import { speakWith } from "./speak";
import { narratableText } from "./narrate";

/** Injected host surface the follow engine needs. */
export interface FollowDeps {
  /** Subscribe to an agent's timeline; returns the unsubscribe handle. */
  subscribeTimeline(agentId: string, handler: (entry: TimelineEntry) => void): () => void;
  speak(text: string, lengthScale?: number, voice?: string): Promise<SpeakResult>;
  /**
   * Plays one chunk. `isCurrent` is re-checked by the reader AFTER the chunk
   * leaves the playback queue: a Stop landing while it waits must keep it silent.
   */
  play(base64: string, mimeType: string, isCurrent?: () => boolean): Promise<boolean>;
  /** User-facing failure reporting, same channel as `read`. */
  feedback(agentId: string, message: string): void;
  /**
   * Optional hook so the host can reflect "narrating" state. Called with true
   * just before the first play of a followed batch and false when the queue
   * empties. Never required for correctness.
   */
  onSpeakingChange?: (agentId: string, speaking: boolean) => void;
  /** Injected for tests; defaults to the global timer functions. */
  now?: () => number;
}

/** Quiet period before a live message counts as complete (ms). Shorter risks
 * speaking a fragment mid-stream, after which text-keyed dedup silently drops
 * the rest of the message — that content loss, not stutter, sets the floor. */
export const FOLLOW_SETTLE_MS = 400;
/** Queued-but-unspoken cap per followed agent. */
export const FOLLOW_QUEUE_LIMIT = 8;
/** Bounded dedup history so a long session cannot grow the set without limit. */
const SPOKEN_HISTORY_LIMIT = 200;

/** Dedup key for a timeline entry -- also the text that gets narrated, so the
 * filter runs here and nowhere else in this module. */
function keyOf(item: { type: string; text?: string }): string | null {
  if (item.type !== "assistant_message") return null;
  return narratableText(item.text ?? "") || null;
}

interface FollowState {
  unsubscribe: () => void;
  /** Text currently settling, plus its timer. */
  pendingKey: string | null;
  settleTimer: ReturnType<typeof setTimeout> | null;
  /** Completed, not-yet-spoken, oldest first. */
  queue: string[];
  /** Keys already narrated. */
  spoken: Set<string>;
  lengthScale: number | undefined;
  /** Voice for this session; undefined = server default. */
  voice: string | undefined;
  settleMs: number;
  maxQueue: number;
  /** True while the drain loop is running for this agent. */
  draining: boolean;
  /** Generation of the follow session, so an unfollowed queue is never spoken. */
  gen: number;
}

export interface FollowController {
  /** Subscribe to an agent; returns the closer that releases this subscription. */
  follow(agentId: string, opts?: FollowOptions): () => void;
  isFollowing(agentId: string): boolean;
  /** Release one agent's subscription, timer, and queued narration. */
  unfollow(agentId: string): void;
  /** Release every follow and clear all queued narration. */
  releaseAll(): void;
  /** Halt narration but keep every subscription alive (see {@link suspendAll}). */
  suspendAll(): void;
}

export function createFollowController(
  deps: FollowDeps,
  bumpGeneration: () => void,
): FollowController {
  const states = new Map<string, FollowState>();

  function clearSettleTimer(state: FollowState): void {
    if (state.settleTimer) {
      clearTimeout(state.settleTimer);
      state.settleTimer = null;
    }
    state.pendingKey = null;
  }

  function release(agentId: string): void {
    const state = states.get(agentId);
    if (!state) return;
    states.delete(agentId);
    state.gen++; // invalidate anything mid-drain for this agent
    clearSettleTimer(state);
    state.queue = [];
    try {
      state.unsubscribe();
    } catch {
      // A failing unsubscribe must not block the rest of the teardown.
    }
  }

  /** Silence speech without unsubscribing. Bumps each followed agent's `gen`, so
   * an in-flight drain stops before its next `speak`/`play`, and discards the
   * queue so nothing stale is narrated later. Subscriptions stay alive, so
   * auto-read resumes by itself on the next new message.
   */
  function suspendAll(): void {
    for (const state of states.values()) {
      state.gen++;
      clearSettleTimer(state);
      state.queue = [];
    }
  }

  function rememberSpoken(state: FollowState, key: string): void {
    state.spoken.add(key);
    if (state.spoken.size > SPOKEN_HISTORY_LIMIT) {
      // Sets iterate in insertion order: drop the oldest entries.
      const excess = state.spoken.size - SPOKEN_HISTORY_LIMIT;
      let dropped = 0;
      for (const old of state.spoken) {
        state.spoken.delete(old);
        if (++dropped >= excess) break;
      }
    }
  }

  function report(agentId: string, message: string): void {
    try {
      deps.feedback(agentId, message);
    } catch {
      // feedback must never break the follow loop.
    }
  }

  /** Speaks queued messages oldest-first, one at a time, newest state at a time. */
  async function drain(agentId: string, state: FollowState): Promise<void> {
    if (state.draining) return;
    state.draining = true;
    const myGen = state.gen;
    try {
      while (state.queue.length) {
        if (state.gen !== myGen || !states.has(agentId)) return; // unfollowed mid-drain
        const text = state.queue.shift()!;
        const scale = state.lengthScale;
        const voice = state.voice;
        let res: SpeakResult;
        try {
          res = await speakWith(deps, text, scale, voice);
        } catch (err) {
          if (state.gen === myGen) report(agentId, "Speech failed: " + String(err));
          return;
        }
        if (state.gen !== myGen || !states.has(agentId)) return;
        if (!res.success || !res.audioBase64) {
          if (state.gen === myGen) report(agentId, res.message || "TTS failed");
          return;
        }
        try {
          deps.onSpeakingChange?.(agentId, true);
          // Re-checked after the chunk leaves the playback queue: an unfollow or
          // stop() landing while it waited must keep it silent, not play it.
          const played = await deps.play(
            res.audioBase64,
            res.mimeType || "audio/wav",
            () => state.gen === myGen && states.has(agentId),
          );
          if (!played) return;
        } catch (err) {
          if (state.gen === myGen) report(agentId, "Audio play failed: " + String(err));
          return;
        } finally {
          try {
            deps.onSpeakingChange?.(agentId, false);
          } catch {
            // ignore
          }
        }
      }
    } finally {
      state.draining = false;
    }
  }

  function enqueue(agentId: string, state: FollowState, key: string): void {
    state.queue.push(key);
    while (state.queue.length > state.maxQueue) state.queue.shift(); // drop oldest
    void drain(agentId, state);
  }

  function onEntry(agentId: string, state: FollowState, entry: TimelineEntry): void {
    const key = keyOf(entry?.item ?? ({} as TimelineEntry["item"]));
    if (!key) return; // not an assistant message, or empty text
    if (state.spoken.has(key)) return; // already narrated — dedup
    // A message that is still growing restarts its quiet period.
    clearSettleTimer(state);
    state.pendingKey = key;
    state.settleTimer = setTimeout(() => {
      state.settleTimer = null;
      const settled = state.pendingKey;
      state.pendingKey = null;
      if (!settled || state.spoken.has(settled)) return;
      rememberSpoken(state, settled);
      enqueue(agentId, state, settled);
    }, state.settleMs);
  }

  return {
    follow(agentId: string, opts: FollowOptions = {}): () => void {
      release(agentId); // idempotent: never double-subscribe the same agent
      const state: FollowState = {
        unsubscribe: () => {},
        pendingKey: null,
        settleTimer: null,
        queue: [],
        spoken: new Set<string>(),
        lengthScale: opts.lengthScale,
        voice: opts.voice,
        settleMs: opts.settleMs ?? FOLLOW_SETTLE_MS,
        maxQueue: opts.maxQueue ?? FOLLOW_QUEUE_LIMIT,
        draining: false,
        gen: 0,
      };
      states.set(agentId, state);
      try {
        state.unsubscribe = deps.subscribeTimeline(agentId, (entry) => onEntry(agentId, state, entry));
      } catch (err) {
        states.delete(agentId);
        state.gen++;
        clearSettleTimer(state);
        throw err;
      }
      if (typeof state.unsubscribe !== "function") {
        states.delete(agentId);
        state.gen++;
        clearSettleTimer(state);
      }
      return () => release(agentId);
    },
    isFollowing(agentId: string): boolean {
      return states.has(agentId);
    },
    unfollow(agentId: string): void {
      release(agentId);
      bumpGeneration();
    },
    suspendAll,
    releaseAll(): void {
      for (const agentId of [...states.keys()]) release(agentId);
      bumpGeneration();
    },
  };
}