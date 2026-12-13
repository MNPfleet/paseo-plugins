import type { AdvisorSuggestion } from "../../shared/advisor";
import type { SuggestionStore } from "./publish";
import { HOOK_BUDGET_MS, PLUGIN_BORN_MARKER } from "../../shared/advisor";
import { shortAdvisorName } from "../../shared/advisor";

/**
 * Timeout + fallback orchestration (improvement over spec §3.4).
 *
 * Two spec gaps closed:
 * 1. Spec says `send(prompt, { signal })`, but `PaseoAgentSendOptions` has
 *    NO signal/timeout field — that call cannot time out. The live path uses
 *    `run(prompt, { timeoutMs })` (resolves when the advisor turn finishes)
 *    raced against the hook `AbortSignal`, so a hung advisor can never wedge
 *    the event handler.
 * 2. Spec promises a "one-shot run with the advisor's systemPrompt", but the
 *    SDK (0.11.2) exposes NO one-shot provider call — only agent
 *    send/run/refetch. The snapshot path is therefore an injectable
 *    `snapshotFn` defaulting to an extractive offline fallback (the primary's
 *    question, clearly tagged live:false). When the SDK gains a one-shot
 *    API, swap the default without touching the caller.
 */

export { HOOK_BUDGET_MS };

export const MAX_SUGGESTION_CHARS = 500;
/** Serialized timeline `data` must stay under the daemon 64 KiB item cap. */
export const MAX_DATA_BYTES = 64 * 1024;

export interface LiveResult {
  kind: "live";
  text: string;
}

export interface SnapshotResult {
  kind: "snapshot";
  text: string;
  /** "clone" = real advisory turn from the ephemeral voice clone;
   *  "template" = extractive offline note (no advice in it). */
  source: "clone" | "template";
}

export interface SkippedResult {
  kind: "skipped";
  reason: string;
}

export type InviteResult = LiveResult | SnapshotResult | SkippedResult;

/** Daemon-touching operations, injected for testability. */
export interface AdvisorChannel {
  /** "running" = busy. null = unknown/deleted agent. */
  getStatus(advisorId: string): Promise<string | null>;
  /**
   * Send prompt to the advisor and resolve with its latest-turn text.
   * Must honor timeoutMs and abort on signal.
   */
  runAndRead(
    advisorId: string,
    prompt: string,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<string | null>;
  /**
   * Ephemeral Paul-voice clone (B-fallback). Spins up a short-lived agent on
   * the advisor's provider/model, runs one tool-free advisory turn, archives
   * it, and resolves with the advice text. Null when unavailable or when the
   * host channel does not implement clones — the caller then uses the
   * extractive template. Must never leave the clone running on abort.
   */
  runVoiceClone?(args: {
    advisorId: string;
    advisorTitle: string;
    systemPrompt: string;
    prompt: string;
    timeoutMs: number;
    signal: AbortSignal;
  }): Promise<string | null>;
}

export interface InviteOptions {
  advisorId: string;
  advisorTitle: string;
  primaryId: string;
  prompt: string;
  lastQuestion: string;
  liveTimeoutMs: number;
  snapshotTimeoutMs: number;
  snapshotOnBusy: boolean;
  signal: AbortSignal;
  snapshotFn?: (
    lastQuestion: string,
    advisorTitle: string,
  ) => Promise<string | null> | string | null;
}

/**
 * Provider string for the shadow clone. The daemon requires
 * `config.provider` in "provider/model" format (it throws otherwise) and
 * then hands the model part to the provider, which requires it in
 * provider/model shape too. This fleet nests the prefix: the advisor record
 * carries provider "opencode" with model "opencode/muse-spark-…", and the
 * working creation string is the full join "opencode/opencode/muse-spark-…"
 * (exactly what `agent ls` shows). So: join when both parts exist, use
 * whichever part already carries a "/", else null.
 */
export function resolveCloneProvider(
  provider: string | undefined | null,
  model: string | undefined | null,
): string | null {
  if (provider && model) return `${provider}/${model}`;
  if (model && model.includes("/")) return model;
  if (provider && provider.includes("/")) return provider;
  return null;
}

/**
 * Voice framing for the ephemeral clone: same seat, one tool-free turn.
 * Paul keeps no stored systemPrompt, so the seat name + advisor contract
 * is the voice. Asks for the send-ready message itself, never meta-advice.
 */
export function buildVoiceSystemPrompt(advisorTitle: string): string {
  return (
    `${PLUGIN_BORN_MARKER}\n` +
    `You are ${advisorTitle}, drafting the user's next message. ` +
    `Write the reply in one or two sentences, first person, ready to send as-is. ` +
    `Do not describe what to do and do not address the user. ` +
    `Do not act, do not call tools.`
  );
}

function clampTimeouts(liveMs: number, snapshotMs: number): void {
  // Each path must fit the hook budget ALONE. The sum may exceed it: when
  // the advisor is busy the live attempt costs only a status check, and the
  // hook abort signal races every branch as the real backstop.
  const maxSingle = HOOK_BUDGET_MS - 1000;
  if (liveMs >= maxSingle || snapshotMs >= maxSingle) {
    throw new Error(
      `liveTimeoutMs(${liveMs}) and snapshotTimeoutMs(${snapshotMs}) must each fit the ${HOOK_BUDGET_MS}ms hook budget`,
    );
  }
}

/**
 * Strip advisor throat-clearing so the card leads with the substance:
 * "Recommend asking Ellis…" → "Asking Ellis…". Only a LEADING prefix is
 * removed (case-insensitive); if nothing remains, the original is kept.
 */
export function stripRecommendationPrefix(text: string): string {
  const stripped = text
    .trim()
    .replace(
      /^(?:recommend(?:s|ed|ation)?\s*:?\s*|my recommendation is\s*:?\s*|i recommend\s*(?:that\s*)?)/i,
      "",
    )
    .trim();
  if (stripped === "") return text.trim();
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

/** Truncate suggestion text to the 500-char display cap with ellipsis. */
export function clipSuggestionText(text: string): string {
  const t = stripRecommendationPrefix(text).replace(/\s+/g, " ");
  if (t.length <= MAX_SUGGESTION_CHARS) return t;
  return t.slice(0, MAX_SUGGESTION_CHARS - 1) + "…";
}

/**
 * Default snapshot: extractive offline fallback. Quotes the primary's
 * question so the card still carries signal, names the busy advisor by
 * short name, and says a live upgrade is coming — the `live:false` tag
 * forces the snapshot badge, never masquerading as live.
 */
export function buildSnapshotFallback(
  lastQuestion: string,
  advisorTitle: string,
): string {
  const q =
    lastQuestion.trim() !== "" ? lastQuestion.trim() : "(no question captured)";
  const short = shortAdvisorName(advisorTitle);
  return clipSuggestionText(
    `${short} is busy right now — this is a placeholder, not live advice. Open question: "${q}". Live advice will replace this card when they're free.`,
  );
}

export function toSuggestion(
  result: LiveResult | SnapshotResult,
  meta: { advisorId: string; advisorTitle: string; primaryId: string },
): AdvisorSuggestion {
  return {
    advisorId: meta.advisorId,
    advisorTitle: meta.advisorTitle,
    primaryId: meta.primaryId,
    text: clipSuggestionText(result.text),
    live: result.kind === "live",
    at: new Date().toISOString(),
  };
}

export interface BackgroundCloneJob {
  primaryId: string;
  advisorId: string;
  advisorTitle: string;
  prompt: string;
  rowKey: string | null;
  /** Own budget — independent of the hook window that spawned it. */
  timeoutMs: number;
}

export interface BackgroundCloneDeps {
  channel: AdvisorChannel;
  store: SuggestionStore;
  publish: (
    primaryId: string,
    rowKey: string | null,
    suggestions: AdvisorSuggestion[],
  ) => Promise<unknown>;
  signal: AbortSignal;
}

/**
 * Background voice clone: runs OUTSIDE the hook budget that spawned it, so a
 * slow shadow turn cannot be killed by the 30s hook abort. On real advice it
 * upserts the store and re-appends with the same row id, replacing the
 * template card in place. Never throws; a failed clone leaves the template.
 */
export async function runBackgroundClone(
  deps: BackgroundCloneDeps,
  job: BackgroundCloneJob,
): Promise<"upgraded" | "skipped"> {
  try {
    if (deps.signal.aborted || !deps.channel.runVoiceClone) return "skipped";
    const text = await deps.channel.runVoiceClone({
      advisorId: job.advisorId,
      advisorTitle: job.advisorTitle,
      systemPrompt: buildVoiceSystemPrompt(job.advisorTitle),
      prompt: job.prompt,
      timeoutMs: job.timeoutMs,
      signal: deps.signal,
    });
    if (deps.signal.aborted || !text || text.trim() === "") return "skipped";
    // Never overwrite a live row: if Paul's own turn already upgraded the
    // card, the clone's second opinion would only confuse.
    const current = deps.store
      .get(job.primaryId)
      .find((s) => s.advisorId === job.advisorId);
    if (current?.live) {
      console.log(
        `[advisor] background clone stood down for ${job.primaryId} (live row present)`,
      );
      return "skipped";
    }
    const suggestion = toSuggestion(
      { kind: "snapshot", text, source: "clone" },
      {
        advisorId: job.advisorId,
        advisorTitle: job.advisorTitle,
        primaryId: job.primaryId,
      },
    );
    deps.store.upsert(job.primaryId, suggestion);
    await deps.publish(job.primaryId, job.rowKey, [suggestion]);
    console.log(
      `[advisor] background clone upgrade published for ${job.primaryId}`,
    );
    return "upgraded";
  } catch (err) {
    console.error(
      `[advisor] background clone failed for ${job.primaryId}:`,
      err,
    );
    return "skipped";
  }
}

const byteLen = (s: string): number => new TextEncoder().encode(s).length;

/**
 * True when the serialized timeline payload fits the 64 KiB item cap.
 * Unreachable by construction (500-char text), enforced anyway.
 */
export function fitsDataCap(suggestion: AdvisorSuggestion): boolean {
  return byteLen(JSON.stringify(suggestion)) < MAX_DATA_BYTES;
}

export async function inviteAdvisor(
  channel: AdvisorChannel,
  opts: InviteOptions,
): Promise<InviteResult> {
  clampTimeouts(opts.liveTimeoutMs, opts.snapshotTimeoutMs);
  if (opts.signal.aborted) return { kind: "skipped", reason: "aborted" };

  const snapshot = async (): Promise<InviteResult> => {
    if (!opts.snapshotOnBusy) {
      return { kind: "skipped", reason: "snapshot-disabled" };
    }
    // B-fallback first: a real advisory turn from an ephemeral clone on the
    // advisor's own provider/model. Falls through to the extractive template
    // when clones are unavailable, fail, or come back empty.
    if (!opts.signal.aborted && channel.runVoiceClone) {
      try {
        const voice = await channel.runVoiceClone({
          advisorId: opts.advisorId,
          advisorTitle: opts.advisorTitle,
          systemPrompt: buildVoiceSystemPrompt(opts.advisorTitle),
          prompt: opts.prompt,
          timeoutMs: opts.snapshotTimeoutMs,
          signal: opts.signal,
        });
        if (voice && voice.trim() !== "") {
          console.log(`[advisor] snapshot via voice clone for ${opts.advisorId}`);
          return { kind: "snapshot", text: voice, source: "clone" };
        }
      } catch (err) {
        console.error(`[advisor] voice clone failed for ${opts.advisorId}:`, err);
      }
    }
    try {
      const fn = opts.snapshotFn ?? buildSnapshotFallback;
      const text = await fn(opts.lastQuestion, opts.advisorTitle);
      if (!text || text.trim() === "") {
        return { kind: "skipped", reason: "snapshot-empty" };
      }
      console.log(`[advisor] snapshot via template for ${opts.advisorId}`);
      return { kind: "snapshot", text, source: "template" };
    } catch (err) {
      console.error(`[advisor] snapshot failed for ${opts.advisorId}:`, err);
      return { kind: "skipped", reason: "snapshot-error" };
    }
  };

  let status: string | null;
  try {
    status = await channel.getStatus(opts.advisorId);
  } catch (err) {
    console.error(`[advisor] status check failed for ${opts.advisorId}:`, err);
    return snapshot();
  }
  if (status === null) {
    console.error(`[advisor] unknown advisor agent ${opts.advisorId}, skipped`);
    return snapshot();
  }
  if (status !== "idle") {
    // Busy includes running turns AND permission-blocked waits: neither is
    // producing advice right now. Never interrupt the advisor's current
    // turn (send would steer it) — snapshot immediately, no queueing.
    return snapshot();
  }

  try {
    const text = await opts.signal.aborted
      ? null
      : await channel.runAndRead(
          opts.advisorId,
          opts.prompt,
          opts.liveTimeoutMs,
          opts.signal,
        );
    if (opts.signal.aborted) return { kind: "skipped", reason: "aborted" };
    if (!text || text.trim() === "") {
      // Empty live turn → one snapshot attempt, else silent skip.
      return snapshot();
    }
    return { kind: "live", text };
  } catch (err) {
    console.error(`[advisor] live invite failed for ${opts.advisorId}:`, err);
    return snapshot();
  }
}
