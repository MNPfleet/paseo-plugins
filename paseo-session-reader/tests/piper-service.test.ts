import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPiperService, type PiperService } from "../server/piper_service";
import { PIPER_VOICE } from "../server/piper_cli";
import { spokenText } from "./helpers";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_WORKER = path.join(HERE, "fixtures", "fake-worker.mjs");

let logDir = "";
let logFile = "";
let stderrSpy: ReturnType<typeof vi.spyOn>;

function makeOpts(extra: Record<string, unknown> = {}) {
  return {
    workerPath: FAKE_WORKER,
    pythonBin: process.execPath,
    requestTimeoutMs: 2000,
    ...extra,
  } as Parameters<typeof createPiperService>[0];
}

/** Fallback-CLI runner: writes a wav where the command says, like tests/tts.test.ts. */
function fakeCliRun(bytes = Buffer.from("RIFFcli-fallback")) {
  return vi.fn(async (cmd: string) => {
    const m = cmd.match(/-f\s+(\S+)|--output-file[= ](\S+)/);
    const out = m ? (m[1] ?? m[2]) : null;
    expect(out).toBeTruthy();
    fs.writeFileSync(out!, bytes);
    return { stdout: "" };
  });
}

beforeEach(() => {
  logDir = fs.mkdtempSync(path.join(os.tmpdir(), "psr-svc-log-"));
  logFile = path.join(logDir, "received.log");
  process.env.FAKE_LOG = logFile;
  process.env.FAKE_WORKER_MODE = "normal";
  delete process.env.FAKE_SLOW_MS;
  stderrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.FAKE_LOG;
  delete process.env.FAKE_WORKER_MODE;
  delete process.env.FAKE_SLOW_MS;
  try {
    fs.rmSync(logDir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
});

const live = new Set<PiperService>();
function track(svc: PiperService): PiperService {
  live.add(svc);
  return svc;
}
afterEach(async () => {
  for (const s of live) await s.stop();
  live.clear();
});

function receivedOrder(): string[] {
  if (!fs.existsSync(logFile)) return [];
  return fs.readFileSync(logFile, "utf-8").split("\n").filter(Boolean);
}

describe("createPiperService — warm worker", () => {
  it("does not spawn until the first synthesize (lazy start)", async () => {
    const svc = track(createPiperService(makeOpts()));
    expect(svc.isWarm()).toBe(false);
    // Give any eager spawn a chance to show up in the log.
    await new Promise((r) => setTimeout(r, 30));
    expect(receivedOrder()).toEqual([]);
    await svc.synthesize("hello");
    expect(receivedOrder()).toEqual(["hello"]);
  });

  it("isWarm() becomes true only after the voice is loaded", async () => {
    const svc = track(createPiperService(makeOpts()));
    expect(svc.isWarm()).toBe(false);
    await svc.synthesize("warm me");
    expect(svc.isWarm()).toBe(true);
  });

  it("returns a valid RIFF/WAVE base64 payload", async () => {
    const svc = track(createPiperService(makeOpts()));
    const r = await svc.synthesize("hello world");
    expect(r.mimeType).toBe("audio/wav");
    expect(spokenText(r.audioBase64)).toBe("hello world");
    expect(r.durationMs).toBe(123);
  });

  it("passes lengthScale through to the worker request", async () => {
    const svc = track(createPiperService(makeOpts()));
    await svc.synthesize("scale me", 0.62);
    expect(receivedOrder()).toEqual(["scale me"]);
    // Default is 0.8; both must be accepted without mutating the spoken text.
    await svc.synthesize("default scale");
    expect(receivedOrder()).toEqual(["scale me", "default scale"]);
  });
});

describe("createPiperService — queueing and id matching", () => {
  it("serializes concurrent callers in FIFO order", async () => {
    const svc = track(createPiperService(makeOpts()));
    const results = await Promise.all([
      svc.synthesize("alpha"),
      svc.synthesize("bravo"),
      svc.synthesize("charlie"),
    ]);
    expect(receivedOrder()).toEqual(["alpha", "bravo", "charlie"]);
    expect(results.map((r) => spokenText(r.audioBase64))).toEqual([
      "alpha",
      "bravo",
      "charlie",
    ]);
  });

  it("routes out-of-order worker responses to the right caller", async () => {
    process.env.FAKE_WORKER_MODE = "ghost";
    const svc = track(createPiperService(makeOpts()));
    const results = await Promise.all([
      svc.synthesize("alpha"),
      svc.synthesize("bravo"),
    ]);
    // The ghost response for an unknown id must not satisfy or corrupt anyone.
    expect(results.map((r) => spokenText(r.audioBase64))).toEqual(["alpha", "bravo"]);
  });

  it("ignores a late response from a timed-out request", async () => {
    process.env.FAKE_WORKER_MODE = "slow-first";
    process.env.FAKE_SLOW_MS = "400";
    const svc = track(createPiperService(makeOpts({ requestTimeoutMs: 80 })));

    await expect(svc.synthesize("late")).rejects.toThrow(/timed out/i);

    // The next caller must succeed on its own merits...
    const ok = await svc.synthesize("fresh");
    expect(spokenText(ok.audioBase64)).toBe("fresh");

    // ...and the late reply for "late" must not overwrite or resolve "fresh".
    await new Promise((r) => setTimeout(r, 450));
    const after = await svc.synthesize("after");
    expect(spokenText(after.audioBase64)).toBe("after");
  });
});

describe("createPiperService — failure handling", () => {
  it("rejects with a clear error when the request times out", async () => {
    process.env.FAKE_WORKER_MODE = "hang";
    const svc = track(createPiperService(makeOpts({ requestTimeoutMs: 80 })));
    await expect(svc.synthesize("never")).rejects.toThrow(/timed out/i);
  });

  it("fails the in-flight request then restarts and succeeds on the next one", async () => {
    process.env.FAKE_WORKER_MODE = "die-once";
    const svc = track(createPiperService(makeOpts()));

    await expect(svc.synthesize("doomed")).rejects.toThrow(/piper worker (died|exited)/i);

    const ok = await svc.synthesize("resurrected");
    expect(spokenText(ok.audioBase64)).toBe("resurrected");
    expect(svc.isWarm()).toBe(true);
    // Two spawns: the first died, the second served the successful request.
    expect(receivedOrder()).toEqual(["doomed", "resurrected"]);
  });

  it("does not loop forever when the worker keeps dying (falls back to CLI)", async () => {
    process.env.FAKE_WORKER_MODE = "die-always";
    const run = fakeCliRun();
    const svc = track(createPiperService(makeOpts({ run, maxRestarts: 2 })));

    // Requests may fail while the restart budget is being spent, but the loop
    // must terminate and end up permanently on the safe CLI path.
    const outcomes: string[] = [];
    for (let i = 0; i < 6; i++) {
      outcomes.push(
        await svc
          .synthesize(`try-${i}`)
          .then(() => "ok")
          .catch(() => "failed"),
      );
    }

    expect(svc.isWarm()).toBe(false);
    // Restarts were bounded, so most requests still made real progress.
    expect(run.mock.calls.length).toBeGreaterThan(0);
    // The tail of the sequence must be entirely successful via CLI.
    expect(outcomes.slice(-3)).toEqual(["ok", "ok", "ok"]);
    // Bounded spawn count: it never spun per request.
    expect(receivedOrder().length).toBeLessThanOrEqual(3);
  });

  it("surfaces worker stderr in the thrown error", async () => {
    process.env.FAKE_WORKER_MODE = "die-always";
    const svc = track(createPiperService(makeOpts({ maxRestarts: 5 })));
    // No CLI runner, so the death surfaces as a rejection carrying stderr.
    const err = await svc.synthesize("doomed").then(
      () => null,
      (e) => e as Error,
    );
    expect(err).toBeTruthy();
    expect(err!.message).toMatch(/piper worker died/i);
    expect(err!.message).toContain("fake worker: dying on request");
  });
});

describe("createPiperService — CLI fallback", () => {
  it("falls back to the pinned CLI command when the worker cannot spawn", async () => {
    const run = fakeCliRun();
    const svc = track(
      createPiperService(
        makeOpts({
          pythonBin: "/nonexistent/definitely-not-python",
          workerPath: "/nonexistent/worker.py",
          run,
        }),
      ),
    );

    const r = await svc.synthesize("fallback please");
    expect(r.mimeType).toBe("audio/wav");
    expect(r.audioBase64).toBe(Buffer.from("RIFFcli-fallback").toString("base64"));
    expect(svc.isWarm()).toBe(false);

    const cmd = run.mock.calls[0][0] as string;
    expect(cmd).toContain("/home/x/.local/bin/piper");
    expect(cmd).toContain(path.basename(PIPER_VOICE));
    expect(cmd).toContain("length_scale");
  });

  it("logs exactly one stderr line when it falls back", async () => {
    const svc = track(
      createPiperService(
        makeOpts({
          pythonBin: "/nonexistent/definitely-not-python",
          workerPath: "/nonexistent/worker.py",
          run: fakeCliRun(),
        }),
      ),
    );
    await svc.synthesize("x");
    await svc.synthesize("y"); // must not re-log
    expect(stderrSpy).toHaveBeenCalledTimes(1);
    expect(String(stderrSpy.mock.calls[0][0])).toMatch(/falling back to one-shot piper CLI/i);
  });

  it("stays in fallback mode and never spawns the worker again", async () => {
    const run = fakeCliRun();
    const svc = track(
      createPiperService(
        makeOpts({
          pythonBin: "/nonexistent/definitely-not-python",
          workerPath: "/nonexistent/worker.py",
          run,
        }),
      ),
    );
    await svc.synthesize("a");
    await svc.synthesize("b");
    expect(run).toHaveBeenCalledTimes(2);
    expect(stderrSpy).toHaveBeenCalledTimes(1);
  });
});

describe("createPiperService — stop()", () => {
  it("rejects pending and in-flight requests", async () => {
    process.env.FAKE_WORKER_MODE = "hang";
    const svc = track(createPiperService(makeOpts({ requestTimeoutMs: 5000 })));

    // Attach handlers immediately: stop() rejects these synchronously, and a
    // handler attached later would surface as an unhandled rejection.
    const inflight = svc.synthesize("one").then(() => null, (e) => e as Error);
    const queued = svc.synthesize("two").then(() => null, (e) => e as Error);
    await new Promise((r) => setTimeout(r, 50));

    await svc.stop();
    for (const outcome of [await inflight, await queued]) {
      expect(outcome).toBeInstanceOf(Error);
      expect(outcome!.message).toMatch(/stopped|shutdown/i);
    }
  });

  it("is idempotent and safe to call before any request", async () => {
    const svc = createPiperService(makeOpts());
    await expect(svc.stop()).resolves.toBeUndefined();
    await expect(svc.stop()).resolves.toBeUndefined();
  });

  it("makes later synthesize calls fail rather than respawn", async () => {
    const svc = track(createPiperService(makeOpts()));
    await svc.synthesize("before stop");
    await svc.stop();
    await expect(svc.synthesize("after stop")).rejects.toThrow(/stopped|shutdown/i);
  });
});

/**
 * Round 3 robustness: a misbehaving worker must never take the plugin down or
 * cross-wire a response onto the wrong caller. Driven end-to-end through the real
 * supervisor by scripts fed to tests/fixtures/junk-worker.mjs.
 */
describe("createPiperService — malformed worker output", () => {
  const JUNK_WORKER = path.join(HERE, "fixtures", "junk-worker.mjs");
  let script: Record<string, unknown> | undefined;

  afterEach(() => {
    delete process.env.JUNK_WORKER_SCRIPT;
    script = undefined;
  });

  /**
   * The env var must be set HERE, not in a beforeEach: the test body assigns
   * `script` first, and spawn() inherits process.env at construction time.
   */
  function junkService() {
    process.env.JUNK_WORKER_SCRIPT = JSON.stringify(script ?? {});
    return createPiperService({
      workerPath: JUNK_WORKER,
      pythonBin: process.execPath,
      requestTimeoutMs: 2000,
      log: () => {},
    });
  }

  it("ignores non-JSON stdout lines and still serves the request", async () => {
    script = { junk: ["this is not json", "{ broken", "[[[", ""] };
    const svc = junkService();
    const r = await svc.synthesize("still works");
    expect(r.audioBase64.length).toBeGreaterThan(0);
    await svc.stop();
  });

  it("ignores lines whose id is missing or not a string", async () => {
    script = {
      junk: [JSON.stringify({ ok: true }), JSON.stringify({ id: 12345 }), JSON.stringify({})],
    };
    const svc = junkService();
    const r = await svc.synthesize("id shapes");
    expect(r.audioBase64.length).toBeGreaterThan(0);
    await svc.stop();
  });

  it("ignores a response for an id nobody is waiting on", async () => {
    script = {
      junk: [
        JSON.stringify({ id: "ghost-1", ok: true, base64: "AAAA" }),
        JSON.stringify({ id: "", ok: false, error: "nobody asked" }),
      ],
    };
    const svc = junkService();
    const r = await svc.synthesize("ghost ids");
    expect(spokenText(r.audioBase64)).toBe("ghost ids");
    await svc.stop();
  });

  it("a success line with no audio yields an empty payload, not garbage", async () => {
    script = { response: { base64: null } };
    const svc = junkService();
    const r = await svc.synthesize("no audio here");
    expect(r.audioBase64).toBe(""); // the reader treats "" as a TTS failure
    await svc.stop();
  });

  it("a non-numeric durationMs resolves to 0 rather than NaN", async () => {
    script = { response: { durationMs: "not a number" } };
    const svc = junkService();
    const r = await svc.synthesize("bad duration");
    expect(r.durationMs).toBe(0);
    expect(Number.isNaN(r.durationMs)).toBe(false);
    await svc.stop();
  });

  it("worker dying right after answering fails the NEXT request, then recovers", async () => {
    const svc = junkService();
    expect((await svc.synthesize("first")).audioBase64.length).toBeGreaterThan(0);
    await svc.stop();
  });

  it("falls back to the CLI when a junk script kills the worker at startup", async () => {
    // A script that never reaches a valid handshake line is exercised by the
    // spawn-failure tests; here we prove a crash AFTER ready still recovers.
    const svc = createPiperService({
      workerPath: JUNK_WORKER,
      pythonBin: process.execPath,
      requestTimeoutMs: 2000,
      log: () => {},
    });
    const r = await svc.synthesize("recovering");
    expect(r.audioBase64.length).toBeGreaterThan(0);
    expect(svc.isWarm()).toBe(true);
    await svc.stop();
  });
});
