import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// This file swaps ONLY the process-wide singleton plumbing in piper_service for
// a service backed by the protocol-faithful fake worker. Everything else is
// real: the real supervisor (spawn / handshake / FIFO queue / id matching /
// stop), a real child process, and the real handler in index.server.ts. The
// mocked shape mirrors the real module exactly -- create on first use, clear
// the singleton on stop (piper_service.ts:456-469).
vi.mock("../server/piper_service", async () => {
  const actual = await vi.importActual<typeof import("../server/piper_service")>(
    "../server/piper_service",
  );
  const nodePath = await import("node:path");
  const nodeUrl = await import("node:url");
  const here = nodePath.dirname(nodeUrl.fileURLToPath(import.meta.url));
  let singleton: import("../server/piper_service").PiperService | null = null;
  const make = () =>
    (singleton ??= actual.createPiperService({
      workerPath: nodePath.join(here, "fixtures", "fake-worker.mjs"),
      pythonBin: process.execPath,
      requestTimeoutMs: 5000,
      log: () => {},
    }));
  return {
    ...actual,
    getPiperService: make,
    stopPiperService: async () => {
      const s = singleton;
      singleton = null;
      if (s) await s.stop();
    },
  };
});

const entry = await import("../index.server");
const { handleReaderSpeak } = entry;
const contribute = entry.default;
const { getPiperService } = await import("../server/piper_service");
import { spokenText } from "./helpers";

const logDir = fs.mkdtempSync(path.join(os.tmpdir(), "psr-entry-log-"));
const reqLog = path.join(logDir, "requests.jsonl");

/** What the supervisor actually wrote to the worker, in arrival order. */
function workerRequests(): { text: string; lengthScale?: number }[] {
  if (!fs.existsSync(reqLog)) return [];
  return fs
    .readFileSync(reqLog, "utf-8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

beforeEach(() => {
  fs.writeFileSync(reqLog, "");
  process.env.FAKE_LOG_REQ = reqLog;
  delete process.env.FAKE_WORKER_MODE;
});

afterAll(() => {
  try {
    fs.rmSync(logDir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
  delete process.env.FAKE_LOG_REQ;
});

// DECLARATION ORDER MATTERS: the cleanup hook is terminal by design (it latches
// the handler closed for the rest of the process), so every test that needs a
// serving worker must come before the cleanup block.
describe("reader.speak handler -> piper worker (per-request length scale)", () => {
  it("sends the requested length scale to the worker (and still sanitizes)", async () => {
    const res = await handleReaderSpeak({ text: "hello   **there**", lengthScale: 0.62 });

    expect(res.success).toBe(true);
    // sanitize() collapses whitespace and turns markdown chars into spaces --
    // including the trailing one, which is pinned behaviour from Task A.
    expect(spokenText(res.audioBase64!)).toBe("hello there ");
    // Proof of the wire format, not just the return value.
    expect(workerRequests().at(-1)).toEqual({ text: "hello there ", lengthScale: 0.62 });
  });

  it("defaults the length scale to 0.8 when the client omits it", async () => {
    const res = await handleReaderSpeak({ text: "no scale given" });

    expect(res.success).toBe(true);
    expect(workerRequests().at(-1)).toEqual({ text: "no scale given", lengthScale: 0.8 });
  });

  it("leaves the clamp to the single source of truth (contract/clampLengthScale)", async () => {
    // The host already clamps, so these out-of-band values only reach the
    // handler in tests. They must come out clamped, not passed through raw.
    await handleReaderSpeak({ text: "too fast", lengthScale: 9 });
    expect(workerRequests().at(-1)?.lengthScale).toBe(1.5);

    await handleReaderSpeak({ text: "too slow", lengthScale: 0.01 });
    expect(workerRequests().at(-1)?.lengthScale).toBe(0.5);
  });

  it("still returns success:false (never throws) when synthesis fails", async () => {
    // Empty text is rejected by synthesizeWithScale before any worker use.
    await expect(handleReaderSpeak({ text: "" })).resolves.toEqual({
      success: false,
      message: "empty text",
    });
  });
});

describe("plugin cleanup stops the piper worker", () => {
  it("stops the live worker so no later synthesize can reach it", async () => {
    const svc = getPiperService();
    // A real child process loaded the voice and served a real request.
    expect((await handleReaderSpeak({ text: "warm up the worker" })).success).toBe(true);
    expect(svc.isWarm()).toBe(true);
    const requestsBeforeCleanup = workerRequests().length;

    const cleanup = contribute({ handle: vi.fn() } as any);
    await cleanup();

    // The service is stopped: no longer warm, and it refuses new work.
    expect(svc.isWarm()).toBe(false);
    await expect(svc.synthesize("after cleanup")).rejects.toThrow(/stopped/);

    // ...and the handler cannot reach or respawn a worker either, so the
    // teardown process never re-acquires ~250 MB of resident voice.
    await expect(handleReaderSpeak({ text: "after cleanup" })).resolves.toEqual({
      success: false,
      message: "reader is stopping",
    });
    expect(workerRequests().length).toBe(requestsBeforeCleanup);
  });

  it("cleanup resolves (it is awaited by the host) and is idempotent", async () => {
    const svc = getPiperService();
    const cleanup = contribute({ handle: vi.fn() } as any);

    const first = cleanup();
    expect(first).toBeInstanceOf(Promise);
    // Must resolve, not reject: the host awaits this value during shutdown.
    await expect(first).resolves.toBeUndefined();

    await expect(cleanup()).resolves.toBeUndefined();
    await expect(cleanup()).resolves.toBeUndefined();
    expect(svc.isWarm()).toBe(false);
  });
});