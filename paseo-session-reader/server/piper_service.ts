import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  cliSynthesize,
  DEFAULT_LENGTH_SCALE,
  DEFAULT_VOICE,
  isVoiceName,
  voicePathFor,
  EXEC_TIMEOUT_MS,
  type PiperResult,
  type RunFn,
} from "./piper_cli";

// Re-exported so existing importers of the service module keep working.
export { cliSynthesize, DEFAULT_LENGTH_SCALE };
export type { PiperResult, RunFn };

/** How much worker stderr to keep for error messages. */
const STDERR_TAIL_BYTES = 2048;

const DEFAULT_PYTHON_BIN = "/usr/bin/python3";
const WORKER_FILE = "piper_worker.py";
/**
 * Absolute plugin dir fallback for locating the worker. Paseo evaluates the
 * plugin bundle in a context where `import.meta`/`__dirname` are undefined --
 * a module-scope fileURLToPath(import.meta.url) threw at load time and took
 * the whole plugin down. Resolution is lazy (see resolveWorkerPath) and never
 * throws.
 */
const PLUGIN_DIR = "/home/x/paseo-session-reader";

/** First candidate that exists on disk wins; null = warm mode unavailable. */
function resolveWorkerPath(explicit?: string): string | null {
  const pluginDir = process.env.PASEO_PLUGIN_DIR;
  const candidates = explicit
    ? [explicit]
    : [
        pluginDir ? path.join(pluginDir, WORKER_FILE) : null,
        pluginDir ? path.join(pluginDir, "server", WORKER_FILE) : null,
        path.join(process.cwd(), WORKER_FILE),
        path.join(process.cwd(), "server", WORKER_FILE),
        path.join(PLUGIN_DIR, WORKER_FILE),
        path.join(PLUGIN_DIR, "server", WORKER_FILE),
      ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/** Handshake id the worker emits once the voice is loaded. */
const READY_ID = "__ready__";

/** Ask the worker to exit cleanly. Never throws -- the child may be gone. */
function sendShutdown(c: ChildProcessWithoutNullStreams): void {
  try {
    c.stdin.write(JSON.stringify({ id: "shutdown", shutdown: true }) + "\n");
    c.stdin.end();
  } catch {
    /* already gone */
  }
}

export interface PiperService {
  synthesize(text: string, lengthScale?: number): Promise<PiperResult>;
  /** False before the voice is loaded, and always false in CLI fallback mode. */
  isWarm(): boolean;
  /** Kill the worker and fail every pending request. Idempotent. */
  stop(): Promise<void>;
}

export interface PiperServiceOptions {
  workerPath?: string;
  voicePath?: string;
  pythonBin?: string;
  requestTimeoutMs?: number;
  /** Automatic respawns allowed after the worker dies. Default 3. */
  maxRestarts?: number;
  /** Test seam for the CLI fallback path (same shape as server/tts.ts RunFn). */
  run?: RunFn;
  /** Test seam for stderr capture. Defaults to console.error. */
  log?: (line: string) => void;
}

interface Waiter {
  id: string;
  resolve: (r: PiperResult) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Create a supervisor around a long-lived piper worker.
 *
 * One voice load, amortized across every chunk. Requests are queued FIFO and
 * only one is written to the worker at a time (it is single-voice), but
 * responses are matched by request id rather than arrival order, so a late
 * reply to a timed-out request can never settle the wrong caller.
 */
export function createPiperService(opts: PiperServiceOptions = {}): PiperService {
  const pythonBin = opts.pythonBin ?? DEFAULT_PYTHON_BIN;
  const voicePath = opts.voicePath ?? voicePathFor(activeVoice);
  const requestTimeoutMs = opts.requestTimeoutMs ?? EXEC_TIMEOUT_MS;
  const maxRestarts = opts.maxRestarts ?? 3;
  const logLine = opts.log ?? ((line: string) => console.error(line));

  /** waiters keyed by request id -- the sole response-routing authority. */
  const waiters = new Map<string, Waiter>();
  /** FIFO of requests not yet handed to the worker. */
  const queue: { id: string; text: string; lengthScale: number }[] = [];
  /** The single request currently held by the worker, if any. */
  let inFlightId: string | null = null;
  let child: ChildProcessWithoutNullStreams | null = null;
  let ready = false;
  let starting: Promise<boolean> | null = null;
  let stdoutBuf = "";
  let stderrBuf = "";
  let nextSeq = 0;
  let consecutiveRestarts = 0;
  /** Why the last startup attempt failed, for error messages. */
  let startupError = "";
  /** true = CLI fallback (sticky); false = normal. */
  let fallback = false;
  let fallbackLogged = false;
  let stopped = false;

  function stderrTail(): string {
    return stderrBuf.slice(-STDERR_TAIL_BYTES).trim();
  }

  /** Log a fallback-to-CLI message exactly once per service instance. */
  function logFallbackOnce(message: string): void {
    if (!fallbackLogged) {
      logLine(message);
      fallbackLogged = true;
    }
  }

  /** Tear down the current worker without rejecting waiters. */
  function killChild(): void {
    const c = child;
    child = null;
    ready = false;
    inFlightId = null;
    stdoutBuf = "";
    stderrBuf = "";
    if (!c) return;
    try {
      c.removeAllListeners();
      // Ask for a clean exit, then make sure it actually dies.
      sendShutdown(c);
      c.kill("SIGTERM");
    } catch {
      /* already gone */
    }
  }

  /** Reject every waiting caller -- queued, in-flight and handshake alike. */
  function rejectAll(message: string): void {
    waiters.forEach((w) => {
      clearTimeout(w.timer);
      w.reject(new Error(message));
    });
    waiters.clear();
    queue.length = 0;
    inFlightId = null;
  }

  function settle(id: string, msg: Record<string, unknown>): void {
    const w = waiters.get(id);
    if (!w) return; // unknown or already-settled id: ignore, never cross-wire.
    waiters.delete(id);
    clearTimeout(w.timer);
    if (inFlightId === id) inFlightId = null;

    if (msg.ok === true) {
      // A genuinely working worker earns a fresh restart budget.
      consecutiveRestarts = 0;
      // Guard the numeric field: a malformed line must not hand callers NaN.
      const duration = Number(msg.durationMs);
      w.resolve({
        audioBase64: String(msg.base64 ?? ""),
        mimeType: "audio/wav",
        durationMs: Number.isFinite(duration) && duration > 0 ? duration : 0,
      });
    } else {
      const detail = String(msg.error ?? "unknown piper worker error");
      const tail = stderrTail();
      w.reject(new Error(`piper worker failed: ${detail}${tail ? `\n${tail}` : ""}`));
    }
    pump();
  }

  /** Hand the next queued request to the worker, if it is free. */
  function pump(): void {
    if (!ready || inFlightId !== null || stopped) return;
    const next = queue.shift();
    if (!next) return;
    inFlightId = next.id;
    try {
      child!.stdin.write(JSON.stringify(next) + "\n");
    } catch (err) {
      // Worker vanished between the readiness check and the write.
      inFlightId = null;
      waiters.delete(next.id);
      queue.unshift(next);
      onWorkerDeath(err instanceof Error ? err.message : String(err));
    }
  }

  function onLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      // Non-JSON on stdout violates the protocol; ignore rather than crash.
      logLine(`piper worker: ignoring non-JSON stdout line: ${line.slice(0, 200)}`);
      return;
    }
    const id = typeof msg.id === "string" ? msg.id : "";
    if (!id) return;

    if (id === READY_ID) {
      // Note: reaching "ready" does NOT reset the restart budget. A worker that
      // loads the voice and then dies on every request must still exhaust the
      // budget; only a successfully SERVED request proves the worker is healthy.
      if (msg.ok === true) ready = true;
      else startupError = String(msg.error ?? "voice load failed");
      return;
    }
    settle(id, msg);
  }

  function onWorkerDeath(reason: string): void {
    const wasReady = ready || child !== null;
    // Capture stderr BEFORE killChild resets the buffer, so the reason the
    // worker gave for dying survives into the thrown error.
    const detail = stderrTail();
    killChild();
    if (stopped) return;

    const message = `piper worker died: ${reason}${detail ? `\n${detail}` : ""}`;
    // Fail the in-flight request loudly; the NEXT request respawns.
    rejectAll(message);
    if (!wasReady) return;

    consecutiveRestarts += 1;
    if (consecutiveRestarts > maxRestarts) {
      fallback = true;
      logFallbackOnce(
        `piper worker: too many restarts (${consecutiveRestarts}); falling back to one-shot piper CLI`,
      );
    }
  }

  function spawnWorker(): Promise<boolean> {
    if (fallback || stopped) return Promise.resolve(false);
    startupError = "";

    // Lazy + guarded: the bundle cannot trust import.meta/__dirname, and a
    // missing worker must degrade to the CLI, never throw.
    const workerPath = resolveWorkerPath(opts.workerPath);
    if (!workerPath) {
      fallback = true;
      startupError = `piper worker not found (looked in $PASEO_PLUGIN_DIR, cwd, ${PLUGIN_DIR})`;
      logFallbackOnce(`piper worker: ${startupError}; falling back to one-shot piper CLI`);
      return Promise.resolve(false);
    }

    const proc = spawn(pythonBin, [workerPath, voicePath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });
    child = proc;
    ready = false;
    stdoutBuf = "";
    stderrBuf = "";

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };

      const giveUp = (why: string) => {
        // Latch to CLI fallback for the life of the service: the warm path is
        // not working, so every later request takes today's proven route.
        fallback = true;
        logFallbackOnce(`piper worker: ${why}; falling back to one-shot piper CLI`);
        killChild();
        finish(false);
      };

      const timer = setTimeout(() => {
        startupError = startupError || "handshake timed out";
        giveUp(`startup handshake failed (${startupError})`);
      }, requestTimeoutMs);

      proc.stdout.setEncoding("utf-8");
      proc.stdout.on("data", (chunk: string) => {
        stdoutBuf += chunk;
        let nl: number;
        while ((nl = stdoutBuf.indexOf("\n")) >= 0) {
          const line = stdoutBuf.slice(0, nl).trim();
          stdoutBuf = stdoutBuf.slice(nl + 1);
          if (line) onLine(line);
        }
        if (ready && !settled) finish(true);
      });

      proc.stderr.setEncoding("utf-8");
      proc.stderr.on("data", (chunk: string) => {
        stderrBuf = (stderrBuf + chunk).slice(-STDERR_TAIL_BYTES);
      });

      proc.on("error", (err) => {
        startupError = err.message;
        // A failed spawn also emits 'exit'; let whichever arrives first decide.
        if (settled) {
          onWorkerDeath(err.message);
          return;
        }
        giveUp(`could not start (${err.message})`);
      });

      proc.on("exit", (code, sig) => {
        const why = `exited before ready (code=${code} signal=${sig})`;
        if (settled) {
          onWorkerDeath(`exited code=${code} signal=${sig}`);
          return;
        }
        startupError = startupError || why;
        giveUp(why);
      });
    });
  }

  /** Lazy start; resolves true when the voice is warm and usable. */
  async function ensureReady(): Promise<boolean> {
    if (fallback || stopped) return false;
    if (ready) return true;
    if (!starting) {
      starting = spawnWorker().finally(() => {
        starting = null;
      });
    }
    return starting;
  }

  function armTimeout(w: Waiter, id: string): void {
    w.timer = setTimeout(() => {
      if (!waiters.has(id)) return;
      waiters.delete(id);
      // Free the slot so the queue keeps moving. A late reply for this id is
      // dropped by settle() because the id is gone from the map.
      if (inFlightId === id) inFlightId = null;
      w.reject(new Error(`piper worker request timed out after ${requestTimeoutMs}ms`));
      pump();
    }, requestTimeoutMs);
  }

  async function synthesize(text: string, lengthScale?: number): Promise<PiperResult> {
    if (stopped) throw new Error("piper worker stopped");
    if (typeof text !== "string" || !text.trim()) throw new Error("empty text");
    const ls = lengthScale ?? DEFAULT_LENGTH_SCALE;

    if (!(await ensureReady())) {
      // Sticky fallback: never worse than the pre-existing CLI behaviour.
      logFallbackOnce("piper worker: falling back to one-shot piper CLI");
      return cliSynthesize(text, ls, opts.run);
    }

    nextSeq += 1;
    // Ids are unique per service instance, which is what lets settle() treat a
    // missing id as "ignore this reply" rather than guess.
    const id = `r${nextSeq}`;
    return new Promise<PiperResult>((resolve, reject) => {
      // Placeholder timer; armTimeout replaces it immediately.
      const waiter: Waiter = { id, resolve, reject, timer: setTimeout(() => {}, 0) };
      armTimeout(waiter, id);
      waiters.set(id, waiter);
      queue.push({ id, text, lengthScale: ls });
      pump();
    });
  }

  return {
    synthesize,
    isWarm: () => ready && !fallback && !stopped,
    async stop() {
      if (stopped) return;
      stopped = true;
      rejectAll("piper worker stopped");
      const c = child;
      child = null;
      ready = false;
      if (!c) return;
      sendShutdown(c);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            c.kill("SIGKILL");
          } catch {
            /* already gone */
          }
          resolve();
        }, 500);
        c.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
        try {
          c.kill("SIGTERM");
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    },
  };
}

let singleton: PiperService | null = null;
/** Voice the live worker speaks; switching drops the worker (lazy respawn). */
let activeVoice: string = DEFAULT_VOICE;

/** Voice the next synthesized chunk will use. */
export function getActiveVoice(): string {
  return activeVoice;
}

/**
 * Switch voice. Returns true when the worker must reload (caller synthesizes
 * right after, so the ~2s cold load hides inside the next request).
 * Unknown names are ignored (false) — the allowlist never takes raw paths.
 */
export function setActiveVoice(name: unknown): boolean {
  if (!isVoiceName(name) || name === activeVoice) return name === activeVoice;
  activeVoice = name;
  // Drop the worker for the old voice; the next synth respawns warm.
  // Fire-and-forget: stop() never rejects, and the child is SIGTERMed
  // synchronously inside, so no orphan can synthesize another chunk.
  if (singleton) {
    void singleton.stop().catch(() => undefined);
    singleton = null;
  }
  return true;
}

/** Process-wide service, created on first use (for the active voice). */
export function getPiperService(): PiperService {
  if (!singleton) singleton = createPiperService({ voicePath: voicePathFor(activeVoice) });
  return singleton;
}

export async function stopPiperService(): Promise<void> {
  if (singleton) {
    await singleton.stop();
    singleton = null;
  }
}
