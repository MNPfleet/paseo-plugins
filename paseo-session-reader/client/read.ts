// Pure narration functions for the session reader (client-bound, dependency-free).
//
// This file lives in the Paseo client graph: the 0.11 compiler rejects any import
// outside the host whitelist, so everything here is plain TS with no SDK / host /
// node-builtin imports. Timeline entries are typed structurally (only what we read)
// instead of importing the protocol union. `createReader` below owns pagination +
// generation/abort orchestration over injected deps (no imports), including the
// depth-1 prefetch pipeline and the small first chunk.
// The live "follow" engine lives in ./follow (settle-then-speak, dedup by text);
// this file owns the shared generation counter both paths are guarded by.

import { createFollowController, type FollowOptions } from "./follow";
import { speakWith } from "./speak";
import { narratableText } from "./narrate";

// Re-exported so existing importers of client/read keep working unchanged.
export { SKIPPED_PREFIXES, SKIPPED_CONTAINS, isSkippedNote, stripScaffolding } from "./narrate";

/** Which slice of the session timeline to narrate. */
export type Scope = "last" | "all" | { lastN: number };

/** Clamp a lastN scope to a sane positive message count. */
function lastCount(n: number): number {
  return Number.isFinite(n) ? Math.max(1, Math.min(50, Math.floor(n))) : 1;
}

/**
 * Structural view of a Paseo timeline entry — only the fields narration reads.
 * `user_message` / `assistant_message` carry `.text`; every other item type is
 * skipped (reasoning/todo/error/notification/compaction/tool_call/plugin).
 */
export interface TimelineEntry {
  item: { type: string; text?: string };
}

/**
 * One narratable timeline message: a `user_message` / `assistant_message` with
 * non-empty text whose {@link narratableText} remainder is non-empty. Memory
 * notes are skipped whole; fenced system blocks and stray scaffolding lines are
 * stripped so a real reply that merely quotes a reminder still reads its own
 * words instead of falling back. Same filter the live follow path uses, so
 * both narrate identically.
 */
interface NarratableMessage {
  role: "user_message" | "assistant_message";
  text: string;
}

/**
 * The ONE shared user/assistant + non-empty + {@link narratableText} filter
 * pass every narration slice below consumes (`"last"`, `"all"`, `{ lastN }`,
 * and {@link countNarratable}), so the paths cannot drift. Returns the
 * narratable messages in chronological order, already stripped.
 */
function narratableMessages(entries: TimelineEntry[]): NarratableMessage[] {
  const out: NarratableMessage[] = [];
  for (const { item } of entries) {
    if (item.type !== "user_message" && item.type !== "assistant_message") continue;
    const text = item.text;
    if (!text) continue;
    const stripped = narratableText(text);
    if (!stripped) continue;
    out.push({ role: item.type as "user_message" | "assistant_message", text: stripped });
  }
  return out;
}

/** Labels one narratable message exactly as the `"all"` slice presents it. */
function labelNarratable(m: NarratableMessage): string {
  return m.role === "user_message" ? `You: ${m.text}` : `Assistant: ${m.text}`;
}

/** Hard cap on total narration characters before speech synthesis. */
export const NARRATION_LIMIT = 30_000;

/** Hard cap on characters per speech chunk (~30s audio).
 * Small enough that Stop answers promptly (the host cannot cut mid-chunk
 * audio); large enough that narration isn't choppy. Warm synthesis +
 * prefetch hide the extra round trips. */
export const SPEECH_CHUNK_LIMIT = 600;

/**
 * Cap for the FIRST chunk of a read only.
 *
 * The host's `playAudio` resolves when playback *ends*, so before the prefetch
 * pipeline the first word waited on a full synthesis: measured ~750 chars/s
 * means a full-size chunk is seconds of dead air before any sound, while this
 * smaller first chunk starts in well under one. Only the first chunk is capped,
 * because every later chunk is already overlapped with the previous chunk's
 * playback — shrinking them would buy no latency and cost extra round trips.
 */
export const FIRST_CHUNK_CHARS = 350;

/**
 * Extracts the narratable text from timeline entries.
 *
 * - `"last"`: text of the most recent `assistant_message` with non-empty text
 *   (entries are in chronological order), or `""` when there is none. Entries
 *   with empty/absent text are skipped rather than terminating the scan — the
 *   protocol permits `text: ""`, and parity with the `"all"` path means an
 *   empty newest reply falls back to the previous non-empty one instead of
 *   reporting "Nothing to read yet" with earlier replies available.
 * - `"all"`: every `user_message` / `assistant_message` with non-empty text,
 *   chronologically, prefixed `"You: "` / `"Assistant: "` and joined with `"\n"`.
 *   All other item types are skipped; `""` when nothing is narratable.
 * - `{ lastN }`: the N most recent narratable messages (user or assistant),
 *   chronological, labeled exactly like `"all"` (N counts messages rather than
 *   entries); `""` when nothing is narratable.
 */
export function extractNarrative(entries: TimelineEntry[], scope: Scope): string {
  if (typeof scope === "object") {
    const n = lastCount(scope.lastN);
    return narratableMessages(entries).slice(-n).map(labelNarratable).join("\n");
  }
  if (scope === "last") {
    const messages = narratableMessages(entries);
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant_message") return messages[i].text;
    }
    return "";
  }

  return narratableMessages(entries).map(labelNarratable).join("\n");
}

/** Truncates narration to {@link NARRATION_LIMIT} chars, flagging when cut. */
export function truncateNarration(text: string): { text: string; truncated: boolean } {
  if (text.length <= NARRATION_LIMIT) return { text, truncated: false };
  return { text: text.slice(0, NARRATION_LIMIT), truncated: true };
}

/**
 * How many narratable messages a page holds — the length of the same shared
 * filter pass the `"all"` and `{ lastN }` extraction paths apply. Read by the
 * older-page walk decision to stop as soon as N are collected.
 */
export function countNarratable(entries: TimelineEntry[]): number {
  return narratableMessages(entries).length;
}

/**
 * Splits narration into speech chunks of at most {@link SPEECH_CHUNK_LIMIT} chars.
 *
 * Greedy split at whitespace; when a window contains no whitespace boundary, it
 * hard-slices at the limit. Chunk ends are trimmed and empties dropped; `""` → `[]`.
 */
export function chunkForSpeech(text: string): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > 0) {
    if (rest.length <= SPEECH_CHUNK_LIMIT) {
      const tail = rest.trim();
      if (tail) chunks.push(tail);
      break;
    }
    const window = rest.slice(0, SPEECH_CHUNK_LIMIT);
    const cut = window.lastIndexOf(" ");
    const take = cut > 0 ? cut : SPEECH_CHUNK_LIMIT;
    const chunk = rest.slice(0, take).trim();
    if (chunk) chunks.push(chunk);
    rest = rest.slice(take).trimStart();
  }
  return chunks;
}

/**
 * Chunks for playback: the FIRST chunk is cut at {@link FIRST_CHUNK_CHARS} and
 * the remainder is handed to the (byte-exact, pinned) {@link chunkForSpeech},
 * which already applies the {@link SPEECH_CHUNK_LIMIT} cap from its first window
 * on. So the first word is spoken ~1s after the read starts instead of ~5s,
 * every later chunk keeps the full 3,600 cap, and no text is lost or doubled:
 * `[first, ...chunkForSpeech(rest)]` is exactly what a single-pass splitter with
 * a smaller first-window cap produces.
 *
 * The first cut mirrors `chunkForSpeech`'s one iteration with a smaller window —
 * whitespace-boundary cut, hard slice when the window holds no space, trimmed
 * and dropped when empty — because that function is pinned byte-exact and must
 * not grow a parameter.
 */
export function chunkForPlayback(text: string): string[] {
  if (text.length <= FIRST_CHUNK_CHARS) return chunkForSpeech(text); // one chunk either way
  const window = text.slice(0, FIRST_CHUNK_CHARS);
  // Prefer a sentence boundary so playback starts (and hands off) cleanly:
  // a mid-sentence cut is what reads as "half cut" at chunk edges.
  const sentEnd = Math.max(
    window.lastIndexOf("."),
    window.lastIndexOf("!"),
    window.lastIndexOf("?"),
    window.lastIndexOf("\n"),
  );
  const cut = window.lastIndexOf(" ");
  // Sentence end wins when it covers a reasonable span; otherwise whitespace;
  // hard slice only when the window holds no space at all.
  const take =
    sentEnd > FIRST_CHUNK_CHARS * 0.4 ? sentEnd + 1 : cut > 0 ? cut : FIRST_CHUNK_CHARS;
  const first = text.slice(0, take).trim();
  const rest = text.slice(take).trimStart();
  const tail = rest ? chunkForSpeech(rest) : [];
  return first ? [first, ...tail] : tail;
}

// ---------------------------------------------------------------------------
// createReader — pagination + generation/abort orchestration (Task 5).
// ---------------------------------------------------------------------------

/**
 * Pagination cursor as returned by `fetchTimeline`.
 *
 * `epoch` is typed `string | number`: the host's timeline cursor carries an
 * opaque **string** epoch (`epoch: z.ZodString` in @getpaseo/protocol
 * messages.d.ts), which the reader never interprets — it only echoes the
 * cursor back to `fetchTimeline`. The union keeps the reader dependency-free
 * (no SDK/protocol import) while letting `index.client.tsx` pass the host's
 * cursor through without a cast or a lossy numeric coercion.
 */
export interface TimelineCursor {
  epoch: string | number;
  seq: number;
}

/** One page of the agent timeline, as returned by `fetchTimeline`. */
export interface TimelinePage {
  entries: TimelineEntry[];
  startCursor: TimelineCursor | null;
  hasOlder: boolean;
}

/** One `reader.speak` result — the `reader.speak` output shape, unchanged. */
export interface SpeakResult {
  success: boolean;
  audioBase64?: string;
  mimeType?: string;
  message?: string;
}

/** Injected collaborators for {@link createReader} — pinned by Task 7 wiring. */
export interface ReaderDeps {
  fetchTimeline(agentId: string, opts: {
    direction: "tail" | "before";
    limit: number;
    cursor?: TimelineCursor;
  }): Promise<TimelinePage>;
  /**
   * Synthesizes one chunk. `lengthScale` is the caller's
   * {@link ReadOptions.lengthScale}, passed straight through: the contract
   * clamps it server-side (0.5–1.5, default 0.8), so the client must neither
   * re-clamp nor re-validate it — and must not send it at all when the caller
   * did not ask for one (the reader then issues the historical one-argument
   * call, which pinned tests assert on).
   */
  speak(text: string, lengthScale?: number, voice?: string): Promise<SpeakResult>;
  play(base64: string, mimeType: string): Promise<void>;
  feedback(agentId: string, message: string): void;
  /**
   * Subscribes to an agent's live timeline for `follow()`. Injected rather than
   * reached through the host SDK so the engine is unit-testable; the client
   * entry supplies the real `agents.ref(id).timeline.subscribe` bridge.
   */
  subscribeTimeline?(
    agentId: string,
    handler: (entry: { item: { type: string; text?: string } }) => void,
  ): () => void;
  /** Optional host hook: follow narration started/finished for an agent. */
  onSpeakingChange?: (agentId: string, speaking: boolean) => void;
}

/**
 * Settlement of one chunk's synthesis. `speak` is the only dep that can reject
 * on its own (RPC transport), and a prefetch runs detached from the loop, so
 * the outcome is modelled as data instead of as a thrown error: the pipeline
 * then *always* observes a settlement and can never strand a rejection.
 */
type SynthOutcome =
  | { kind: "ok"; result: SpeakResult }
  | { kind: "error"; error: unknown };

/** Wraps `speak` so callers await a settlement, never a rejection. */
function settle(promise: Promise<SpeakResult>): Promise<SynthOutcome> {
  return promise.then(
    (result) => ({ kind: "ok", result }) as SynthOutcome,
    (error: unknown) => ({ kind: "error", error }) as SynthOutcome,
  );
}

/** Per-read options. */
export interface ReadOptions {
  /**
   * Speech rate multiplier, forwarded untouched to `reader.speak` for every
   * chunk of this read. Clamped server-side (0.5–1.5, default 0.8) — the client
   * does not re-clamp or re-validate it.
   */
  lengthScale?: number;
  /**
   * Voice name for this read, forwarded untouched to `reader.speak` for every
   * chunk. Opaque here: the client does not validate or default it — the server
   * owns the allowlist and falls back to the default voice on an unknown name.
   * Omitted entirely (same as lengthScale) when the caller did not ask for one.
   */
  voice?: string;
}

/** Handle to an active read session: narrate, follow live, or abort everything. */
export interface Reader {
  read(agentId: string, scope: Scope, opts?: ReadOptions): Promise<void>;
  /**
   * Narrate this agent's assistant messages as they complete. Returns the
   * unsubscribe handle; calling it (or {@link stop}) releases the subscription
   * and drops any queued narration. The subscription object itself never
   * crosses this boundary — only the closer.
   */
  follow(agentId: string, opts?: FollowOptions): () => void;
  /** True while a follow subscription for `agentId` is held. */
  isFollowing(agentId: string): boolean;
  stop(): void;
}

export type { FollowOptions } from "./follow";

/** Pagination page cap: 10 pages (x 50 items = the 500 most recent entries for
 * `"all"`; x narrow {@link LAST_SCOPE_LIMIT} items = 100 for `"last"` / `{ lastN }`). */
const MAX_PAGES = 10;
const PAGE_LIMIT = 50;
/**
 * Tail/walk page size for `"last"` reads: only the newest assistant message is
 * needed, and the daemon slow-log (2026-10-14) shows 50-entry pages from
 * 1000+ item sessions taking 1-9.4s to assemble/transfer over relay. 10 covers
 * multi-tool turns; the walk below still reaches older pages when the tail
 * holds no assistant text (coverage 100 instead of 500 — assistant messages
 * recur every turn, so a miss means extra round trips, never wrongness).
 */
export const LAST_SCOPE_LIMIT = 10;

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Creates the read-session orchestrator.
 *
 * Pagination walks newest-page-first (`tail`, then `before` via each page's
 * `startCursor`, capped at {@link MAX_PAGES} pages); pages arrive in
 * chronological order *within* a page, and are merged oldest-first by
 * reversing the page order.
 *
 * A generation counter (bumped by every `read()` and by `stop()`) guards the
 * chunk loop: a stale read exits before its next `speak` and discards any
 * prefetched audio. `read()` never rejects — every failure is surfaced exactly
 * once through `deps.feedback(agentId, …)` and then stops the loop.
 *
 * Chunks are spoken through a **depth-1 prefetch pipeline** (see step 6):
 * chunk N+1's synthesis is issued while chunk N plays.
 */
export function createReader(deps: ReaderDeps): Reader {
  let generation = 0;

  // --- playback serialization -----------------------------------------------
  //
  // The host's `playAudio` has NO cancel (0.11 ships no stopAudio) and resolves
  // only when playback ENDS. Two concurrent calls therefore play over each
  // other — that is what clipped the first word of a manual read started while
  // follow was still narrating. Suspending follow on read entry (suspendAll)
  // stops NEW chunks from starting but cannot silence the chunk already
  // playing, so every play() additionally passes through this one-slot FIFO,
  // which makes overlap structurally impossible for both paths.
  let playTail: Promise<void> = Promise.resolve();
  function playExclusive(
    base64: string,
    mimeType: string,
    isCurrent?: () => boolean,
  ): Promise<boolean> {
    // Identical on both settle paths: a rejection of the previous play must not
    // skip this one, it must still run.
    const run = async (): Promise<boolean> => {
      // A stop() (or suspendAll) can land while this chunk WAITS for the slot.
      // Without this re-check the queued chunk still plays after Stop, which
      // the user perceives as a dead stop button.
      if (isCurrent && !isCurrent()) return false;
      await deps.play(base64, mimeType);
      return true;
    };
    const slot = playTail.then(run, run);
    // The tail must never reject, or every later play would inherit that
    // rejection instead of running. The CALLER still receives `slot`, so a real
    // playback failure is reported exactly as before.
    playTail = slot.then(
      () => undefined,
      () => undefined,
    );
    return slot;
  }

  /**
   * Live-follow engine. Shares `generation` with `read()` so a Stop (or a
   * cleanup on reload) silences both paths: `releaseAll()` bumps the counter,
   * which invalidates an in-flight read *and* discards every queued follow
   * message.
   */
  const followCtl = createFollowController(
    {
      subscribeTimeline: (agentId, handler) => deps.subscribeTimeline!(agentId, handler),
      speak: (text, lengthScale, voice) => speakWith(deps, text, lengthScale, voice),
      play: (base64, mimeType, isCurrent?: () => boolean) =>
        playExclusive(base64, mimeType, isCurrent),
      feedback: (agentId, message) => deps.feedback(agentId, message),
      onSpeakingChange: deps.onSpeakingChange,
    },
    () => {
      generation++;
    },
  );

  /**
   * Reports a dep transport failure through `feedback`, once, only while this
   * read is still the current generation. Shared by the prefetch loop and the
   * outer catch so both paths surface failures identically (and neither can
   * reject `read()` if `feedback` itself throws).
   */
  function reportError(agentId: string, mine: number, error: unknown): void {
    if (mine !== generation) return;
    try {
      deps.feedback(agentId, String(error));
    } catch {
      // feedback itself failing must not reject read().
    }
  }

  async function read(agentId: string, scope: Scope, opts?: ReadOptions): Promise<void> {
    // Manual read silences follow WITHOUT unsubscribing: the host's playAudio
    // cannot cancel an in-flight stream, so a follow narrating at the same time
    // would overlap this read's audio and clip the first word. Suspending
    // (rather than releaseAll) keeps auto-read on, so the next new live message
    // resumes on its own.
    followCtl.suspendAll();
    const mine = ++generation;
    // One synthesis issue for the whole read: forwards the caller's scale on
    // every chunk (first and prefetched alike), and keeps the historical
    // one-argument call shape when no scale was requested.
    const scale = opts?.lengthScale;
    const voice = opts?.voice;
    const speak = (text: string): Promise<SpeakResult> =>
      speakWith(deps, text, scale, voice);
    try {
      // 1. Paginate: tail page first, then older pages until exhausted (or 10).
      // Fast path: "last" only needs the newest assistant reply, which almost
      // always sits in the tail page — skip the older-page walk entirely when
      // it does, so the first word starts after one fetch instead of up to ten.
      const pages: TimelinePage[] = [];
      // Narrow pages for "last" and { lastN }: the fetch is the slowest link
      // (see LAST_SCOPE_LIMIT) and only the newest message(s) are needed.
      const limit = scope === "all" ? PAGE_LIMIT : LAST_SCOPE_LIMIT;
      const tail = await deps.fetchTimeline(agentId, { direction: "tail", limit });
      pages.push(tail);
      let cursor: TimelineCursor | undefined =
        tail.hasOlder && tail.startCursor !== null ? tail.startCursor : undefined;
      // "all" always walks (within the cap); "last" walks only when the tail
      // holds nothing narratable (condition unchanged); { lastN } stops as
      // soon as N are collected so a narrow tail stays a cheap read.
      // Single clamp evaluation for { lastN }: lastCount runs once per read so
      // the tail check and the walk-stop below cannot disagree.
      const wanted = typeof scope === "object" ? lastCount(scope.lastN) : 0;
      const wantMore =
        scope === "all" ||
        (typeof scope === "object"
          ? countNarratable(tail.entries) < wanted
          : !extractNarrative(tail.entries, scope));
      if (wantMore) {
        let collected = countNarratable(tail.entries);
        for (let n = 1; n < MAX_PAGES && cursor; n++) {
          const page = await deps.fetchTimeline(agentId, { direction: "before", limit, cursor });
          pages.push(page);
          if (!page.hasOlder || page.startCursor === null) break;
          cursor = page.startCursor;
          if (typeof scope === "object" && (collected += countNarratable(page.entries)) >= wanted) {
            break;
          }
        }
      }

      // 2. Chronological ascending merge: oldest page first, entries as-is.
      const entries = pages.reverse().flatMap((p) => p.entries);

      // 3. Extract the narratable slice for this scope.
      const narrative = extractNarrative(entries, scope);
      // Generation-gated (review fix 3): "Nothing to read yet" is an assertion
      // about the session; a read invalidated during pagination must not make it.
      if (!narrative) {
        if (mine === generation) deps.feedback(agentId, "Nothing to read yet");
        return;
      }

      // 4. Total-length cap; truncation is a notice, playback continues.
      const { text, truncated } = truncateNarration(narrative);

      // 5. Per-chunk cap; the FIRST chunk gets the smaller first-word cap.
      const chunks = chunkForPlayback(text);
      // Generation-gated (review fix 3): same reason as the empty-extraction
      // branch above.
      if (!chunks.length) {
        if (mine === generation) deps.feedback(agentId, "Nothing to read yet");
        return;
      }

      // 6. Depth-1 prefetch pipeline: speak + play each chunk, but *issue* the
      // next chunk's synthesis before the current chunk's playback starts.
      //
      // The host's `playAudio` resolves when playback ENDS, so a strictly
      // serial loop (speak → play → speak → play) paid one full synthesis of
      // dead air at every chunk boundary. Here chunk N+1's `speak` is issued
      // while chunk N plays, so it has usually already settled by the time
      // playback ends.
      //
      // Depth 1 deliberately: measured, piper already saturates all 24 cores
      // internally (4 parallel `synthesize` calls ran 0.8x SLOWER), so a wider
      // pipeline would only add queueing.
      //
      // Abort safety: `pending` is always a `settle()`-wrapped promise, so the
      // one in flight when the read is invalidated can never become an
      // unhandled rejection, and every `speak` is still bracketed by a
      // generation check — before it is issued, and after it settles.
      if (mine !== generation) return; // generation check before the first speak
      const idle: Promise<SynthOutcome> = Promise.resolve({ kind: "ok", result: { success: true } });
      let pending: Promise<SynthOutcome> = settle(speak(chunks[0]));
      for (let i = 0; i < chunks.length; i++) {
        // stop() / a second read invalidates this read even while the prefetched
        // synthesis is still in flight: return at once, so Stop really stops the
        // read even if that synthesis is slow, and never touch its audio.
        if (mine !== generation) return;
        // Generation check after `speak`, before `play` — unchanged semantics.
        // A prefetched chunk from a now-stale generation lands here and is
        // discarded without ever being played.
        const outcome = await pending;
        if (mine !== generation) return;
        if (outcome.kind === "error") {
          // Same shape as the outer catch: a speak transport failure is
          // reported once, only while current, then the loop stops.
          reportError(agentId, mine, outcome.error);
          return;
        }
        const res = outcome.result;
        if (!res.success || !res.audioBase64) {
          deps.feedback(agentId, res.message || "TTS failed");
          return;
        }
        // Issue the next synthesis *now*, so it overlaps this playback.
        pending = i + 1 < chunks.length ? settle(speak(chunks[i + 1])) : idle;
        try {
          const played = await playExclusive(
          res.audioBase64,
          res.mimeType || "audio/wav",
          () => mine === generation,
        );
        // Skipped because Stop landed while this chunk was queued behind
        // another: not a failure, just silence.
        if (!played) return;
        } catch (err) {
          // Generation-gated (review fix 3): a play rejected after the read was
          // invalidated (stop()/cleanup() mid-playback) is not a failure worth
          // telling the user about — matches the truncation-notice gate below.
          if (mine === generation) deps.feedback(agentId, "Audio play failed: " + errText(err));
          return;
        }
      }
      // Truncation notice: emitted only after playback completes. The brief's
      // step 6 places this before the chunk loop, but pinned test "play rejects
      // → feedback and stop" asserts feedback called exactly once with
      // "Audio play failed" on truncated input — impossible if the notice fired
      // first. Tests are pinned/verbatim; notice timing is not. (Ruled Option A
      // by controller; string and "still plays" semantics kept.)
      // Generation-gated (review fix 1): invalidation during the final chunk's
      // play resumes here with no further top-of-loop check, so a stale read
      // must not emit this user-facing notice — same gate as the outer catch.
      if (truncated && mine === generation) deps.feedback(agentId, "Session truncated for reading");
    } catch (err) {
      // Never rethrow: read() always resolves. Unexpected dep failures
      // (fetch/speak transport) surface through feedback when still current.
      reportError(agentId, mine, err);
    }
  }

  return {
    read,
    follow(agentId: string, opts?: FollowOptions): () => void {
      // No timeline bridge wired: degrade to "not following" rather than throw.
      // The client entry supplies subscribeTimeline; without it there is nothing
      // to follow, and a thrown error here would take down contribute().
      if (typeof deps.subscribeTimeline !== "function") {
        reportError(agentId, generation, "Follow is unavailable in this client build");
        return () => {};
      }
      return followCtl.follow(agentId, opts);
    },
    isFollowing(agentId: string): boolean {
      return followCtl.isFollowing(agentId);
    },
    stop() {
      // Full quiet (decision 3): bump the generation (invalidating an in-flight
      // read AND every queued follow message) and release every follow
      // subscription, so a followed agent cannot resume talking after Stop.
      followCtl.releaseAll();
      generation++;
    },
  };
}
