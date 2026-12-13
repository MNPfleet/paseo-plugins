/**
 * Client-side bridge: frame message -> Zod allowlist -> rate limit -> RPC
 * normalize -> composer.insertText -> human presses Send.
 *
 * There is deliberately no send/prompt API here. The agent can never be
 * triggered by frame content without a human pressing Send in Paseo.
 */
import {
  assertWithinLimit,
  BoundedIdSet,
  BridgeError,
  codeOf,
  createTelemetry,
  DEDUPE_MAX,
  displayText,
  isBridgeError,
  isSafeMessageId,
  RPC_TIMEOUT_MS,
  RATE_CAPACITY,
  RATE_REFILL_PER_SEC,
  safeErrorMessage,
  TokenBucket,
  withTimeout,
} from "../shared/bridge-core";
import type { TelemetrySnapshot } from "../shared/bridge-core";
import { frameMessageSchema } from "../shared/bridge";
import type { NormalizedOutput } from "../shared/bridge";

export interface ComposerLike {
  insertText(text: string): void;
  focus(): Promise<void>;
}

export interface BridgeStatus {
  kind: "idle" | "ok" | "error";
  code: string;
  message: string;
  at: number;
}

export interface NormalizeInput {
  messageId: string;
  platform: "ios" | "android" | "web";
  items: { id: string; label: string; checked: boolean }[];
  note?: string | undefined;
}

export interface FrameBridgeDeps {
  agentId: string;
  /** Resolve the embedded AgentChat composer by agent id. */
  composers: (selector: { agentId: string }) => ReadonlyArray<ComposerLike>;
  /** Daemon-side normalization, wrapped with a timeout below. */
  normalize: (input: NormalizeInput) => Promise<NormalizedOutput>;
  /** HtmlFrameHandle.postMessage, guarded by the 4 MiB check. */
  postToFrame: (message: unknown) => void;
  onStatus: (status: BridgeStatus) => void;
  isActive: () => boolean;
  onCancel?: () => void;
  now?: () => number;
  /** Injected in tests; shared per agent in production so double mounts are idempotent. */
  dedupe?: BoundedIdSet;
}

/** Bounded registry so a remount or a second sheet instance shares dedupe state. */
const DEDUPE_REGISTRY = new Map<string, BoundedIdSet>();
const REGISTRY_MAX = 32;

export function dedupeFor(agentId: string): BoundedIdSet {
  const existing = DEDUPE_REGISTRY.get(agentId);
  if (existing) return existing;
  if (DEDUPE_REGISTRY.size >= REGISTRY_MAX) {
    const oldest = DEDUPE_REGISTRY.keys().next();
    if (!oldest.done) DEDUPE_REGISTRY.delete(oldest.value);
  }
  const set = new BoundedIdSet(DEDUPE_MAX);
  DEDUPE_REGISTRY.set(agentId, set);
  return set;
}

export interface FrameBridge {
  handleMessage(raw: unknown): Promise<void>;
  stats(): TelemetrySnapshot;
  reset(): void;
}

export function createFrameBridge(deps: FrameBridgeDeps): FrameBridge {
  const now = deps.now ?? (() => Date.now());
  const bucket = new TokenBucket(RATE_CAPACITY, RATE_REFILL_PER_SEC, now());
  const seen = deps.dedupe ?? dedupeFor(deps.agentId);
  let telemetry = createTelemetry();

  const post = (message: unknown): void => {
    try {
      const bytes = assertWithinLimit(message, "out");
      deps.postToFrame(message);
      telemetry.noteBytes("out", bytes);
    } catch (error: unknown) {
      // Never let an outbound failure throw into the frame's onMessage.
      telemetry.record("rejected", { code: codeOf(error) });
      deps.onStatus({
        kind: "error",
        code: codeOf(error),
        message: displayText(safeErrorMessage(error)),
        at: now(),
      });
    }
  };

  return {
    async handleMessage(raw: unknown): Promise<void> {
      let bytesIn = 0;
      const started = now();
      telemetry.begin();
      telemetry.record("received");
      let messageId = "unknown";
      let claimed = false;

      try {
        bytesIn = assertWithinLimit(raw, "in");
        telemetry.noteBytes("in", bytesIn);

        // Narrow allowlist. Unknown types and extra fields are rejected here.
        const parsed = frameMessageSchema.safeParse(raw);
        if (!parsed.success) {
          throw new BridgeError("BAD_ENVELOPE", "Unrecognized frame message");
        }
        const message = parsed.data;
        messageId = message.messageId;

        if (!deps.isActive()) {
          throw new BridgeError("FRAME_INACTIVE", "Frame is unmounted", { retryable: true });
        }

        if (seen.has(messageId)) {
          telemetry.record("rejected", { code: "DUPLICATE", bytesIn, latencyMs: now() - started });
          post({ type: "bridge.ack", messageId });
          deps.onStatus({ kind: "ok", code: "DUPLICATE", message: "Duplicate ignored", at: now() });
          return;
        }

        if (!bucket.tryTake(now())) {
          const retryAfterMs = bucket.retryAfterMs(now());
          telemetry.record("rejected", { code: "RATE_LIMITED", bytesIn, latencyMs: now() - started });
          post({
            type: "bridge.error",
            messageId,
            code: "RATE_LIMITED",
            retryable: true,
            message: `Backpressure: retry in ${retryAfterMs} ms`,
          });
          deps.onStatus({
            kind: "error",
            code: "RATE_LIMITED",
            message: `Backpressure: retry in ${retryAfterMs} ms`,
            at: now(),
          });
          return;
        }

        // Claim the id before any async work so concurrent duplicates cannot
        // both reach the composer. Release it only if the work fails.
        seen.add(messageId);
        claimed = true;

        switch (message.type) {
          case "frame.ready": {
            post({ type: "bridge.ack", messageId, platform: message.platform });
            deps.onStatus({ kind: "ok", code: "READY", message: "Frame connected", at: now() });
            break;
          }
          case "frame.ping": {
            post({ type: "bridge.pong", messageId });
            deps.onStatus({ kind: "ok", code: "PONG", message: "Round trip complete", at: now() });
            break;
          }
          case "frame.cancel": {
            deps.onCancel?.();
            post({ type: "bridge.ack", messageId });
            deps.onStatus({ kind: "idle", code: "CLOSED", message: "Frame closed", at: now() });
            break;
          }
          case "checklist.submit": {
            // The only message type permitted to touch a composer.
            const output: NormalizedOutput = await withTimeout(
              deps.normalize({
                messageId: message.messageId,
                platform: message.platform,
                items: message.items,
                note: message.note,
              }),
              RPC_TIMEOUT_MS,
            );
            const [composer] = deps.composers({ agentId: deps.agentId });
            if (!composer) {
              throw new BridgeError("COMPOSER_UNAVAILABLE", "Agent composer is unavailable", {
                retryable: true,
              });
            }
            composer.insertText(output.prompt);
            // Focus only. The human presses Send; no prompt is sent by this bridge.
            void Promise.resolve(composer.focus()).catch(() => undefined);
            post({
              type: "bridge.injected",
              messageId,
              itemCount: output.itemCount,
              checkedCount: output.checkedCount,
            });
            deps.onStatus({
              kind: "ok",
              code: "INSERTED",
              message: `${output.itemCount} items inserted - press Send in the composer`,
              at: now(),
            });
            break;
          }
        }

        telemetry.record("accepted", {
          bytesIn,
          latencyMs: now() - started,
        });
      } catch (error: unknown) {
        const code = codeOf(error);
        if (claimed && code !== "COMPOSER_UNAVAILABLE") seen.delete(messageId);
        telemetry.record("rejected", { code, bytesIn, latencyMs: now() - started });
        const safe = displayText(safeErrorMessage(error));
        post({
          type: "bridge.error",
          messageId: isSafeMessageId(messageId) ? messageId : "unknown",
          code,
          retryable: isBridgeError(error) ? error.retryable : false,
          message: safe,
        });
        deps.onStatus({ kind: "error", code, message: safe, at: now() });
      } finally {
        telemetry.end();
      }
    },
    stats() {
      return telemetry.snapshot();
    },
    reset() {
      telemetry = createTelemetry();
    },
  };
}
