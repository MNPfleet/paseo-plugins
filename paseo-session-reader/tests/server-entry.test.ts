import { describe, expect, it, vi } from "vitest";
import contribute, { handleReaderSpeak } from "../index.server";
import { readerSpeak } from "../shared/contracts.shared";

// Task 8 found this against the REAL 0.11 host: plugin-process.js throws
// "Plugin contribution must return a cleanup function" when the server entry
// returns void, and the plugin fails to install. The plan's pinned snippet had
// truncated paseo-dashboard's `return () => {}`. This test pins the contract the
// host actually enforces so a regression fails locally, not at `paseo plugin add`.
//
// DECLARATION ORDER MATTERS HERE: the cleanup hook is terminal -- it stops the
// piper worker and latches the handler closed for the rest of the process (the
// host calls it at most once, right before teardown). So tests that still need
// a live handler must be declared before any test that runs the cleanup.
describe("handleReaderSpeak", () => {
  it("rejects empty text instead of calling piper", async () => {
    // The contract's input schema requires min(1), so the host never sends this;
    // asserted here because a leaked piper call on empty input would be a real bug.
    await expect(handleReaderSpeak({ text: "" })).resolves.toEqual({ success: false, message: "empty text" });
  });
});

describe("contribute (server entry)", () => {
  it("registers reader.speak and returns a cleanup function", () => {
    const handle = vi.fn();
    const server = { handle } as any;
    const cleanup = contribute(server);

    expect(typeof cleanup).toBe("function");
    expect(handle).toHaveBeenCalledTimes(1);
    expect(handle.mock.calls[0][0]).toBe(readerSpeak);
    expect(handle.mock.calls[0][1]).toBe(handleReaderSpeak);
    expect(() => cleanup()).not.toThrow();
  });

  it("cleanup is safe with zero prior reads and is idempotent", async () => {
    // Lazy start is the common case: nobody ever synthesized, so no worker was
    // ever spawned and stopPiperService() is a no-op over a null singleton. This
    // must not throw, must not reject (the host awaits the cleanup's return
    // value), and must survive being called again.
    const cleanup = contribute({ handle: vi.fn() } as any);

    const first = cleanup();
    expect(first).toBeInstanceOf(Promise);
    await expect(first).resolves.toBeUndefined();
    await expect(cleanup()).resolves.toBeUndefined();
    await expect(cleanup()).resolves.toBeUndefined();
  });

  it("refuses requests after cleanup instead of starting a new worker", async () => {
    // Never throws, and never re-acquires a voice in a process that is tearing
    // down: the host's RPC dispatch has no `stopping` gate, so a request can
    // still arrive while/after cleanup runs.
    await expect(handleReaderSpeak({ text: "too late" })).resolves.toEqual({
      success: false,
      message: "reader is stopping",
    });
  });
});