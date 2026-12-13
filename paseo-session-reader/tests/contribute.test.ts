import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import contribute from "../index.client";
import { hasHostPlayAudio, playHostAudio, registerHostPlayAudio } from "../client/playback";
import { readerSpeak } from "../shared/contracts.shared";
import { makePillRig, pressTwice } from "./helpers";

// Pinned brief block (Task 7, Step 1). Fake client mirrors Task 6's makeClient
// plus the host surfaces contribute() touches: agents.ref, addSlashCommand,
// playAudio, rpc.
function makeClient() {
  const rig = makePillRig([
    { agent: { id: "ag-1", workspaceId: "ws-1", status: "idle" } },
  ]);
  const { list, addComposerPill, subscription, registrations } = rig;
  const cleanupSlash = vi.fn();
  const addSlashCommand = vi.fn((_contribution: any) => cleanupSlash);
  const cleanupSettings = vi.fn();
  const addSettingsScreen = vi.fn((_contribution: any) => cleanupSettings);
  const playAudio = vi.fn().mockResolvedValue(undefined);
  const refetch = vi.fn().mockResolvedValue({
    entries: [{ item: { type: "assistant_message", text: "the answer" } }],
    startCursor: null,
    hasOlder: false,
  });
  const unsub = vi.fn();
  const subscribe = vi.fn((_cb: any) => unsub);
  const ref = vi.fn((agentId: string) => ({ id: agentId, timeline: { refetch, subscribe } }));
  const rpc = vi.fn().mockResolvedValue({ success: true, audioBase64: "AAA", mimeType: "audio/wav" });
  const client = {
    paseo: { agents: { list, ref } },
    addComposerPill,
    addSlashCommand,
    addSettingsScreen,
    playAudio,
    rpc,
  } as any;
  return { client, list, addComposerPill, addSlashCommand, addSettingsScreen, cleanupSettings, cleanupSlash, playAudio, ref, refetch, subscribe, unsub, rpc, subscription, registrations };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let consoleError: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  registerHostPlayAudio(null);
  vi.restoreAllMocks();
});

describe("contribute (client entry)", () => {
  it("1. registers the host playAudio bridge", async () => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    expect(hasHostPlayAudio()).toBe(true);
    await playHostAudio("AAA", "audio/wav");
    expect(m.playAudio).toHaveBeenCalledWith({ base64: "AAA", mimeType: "audio/wav" });
    await cleanup();
  });

  it("2. adds speed + follow pills for the workspaceed agent", async () => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
    const byId = Object.fromEntries(m.addComposerPill.mock.calls.map((c: any) => [c[0].id, c[0]]));
    expect(Object.keys(byId).sort()).toEqual(["read-follow", "read-speed"]);
    expect(byId["read-speed"].agentId).toBe("ag-1");
    expect(byId["read-speed"].button.label).toBe("1.25x");
    expect(byId["read-follow"].button.icon).toBe("AudioLines");
    expect(byId["read-follow"].button.label).toBe("○");
    await cleanup();
  });

  it("3. registers the read-session slash command and reads the full session on `all`", async () => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    expect(m.addSlashCommand).toHaveBeenCalledTimes(1);
    expect(m.addSlashCommand.mock.calls[0][0].name).toBe("read-session");
    expect(m.addSlashCommand.mock.calls[0][0].context).toBe("agent");
    expect(m.addSlashCommand.mock.calls[0][0].argumentHint).toBe("[last|all|N|follow|speed|voice] [value]");

    m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "all" });
    await flush();

    expect(m.ref).toHaveBeenCalledWith("ag-1");
    expect(m.refetch).toHaveBeenCalled();
    expect(m.rpc).toHaveBeenCalledWith(readerSpeak, { text: "Assistant: the answer" });
    expect(m.playAudio).toHaveBeenCalledWith({ base64: "AAA", mimeType: "audio/wav" });
    await cleanup();
  });

  // Arg parsing is pinned by the plan: "all"/"full" → full session (trimmed,
  // case-insensitive); a bare single digit → last-N; decimals and `speed N`
  // keep their speed meaning; anything else — including a missing arg — → last.
  it.each([
    ["all", "Assistant: the answer"],
    ["full", "Assistant: the answer"],
    [" ALL ", "Assistant: the answer"],
    ["Full", "Assistant: the answer"],
    ["", "the answer"],
    ["garbage", "the answer"],
    ["last", "the answer"],
    ["3", "Assistant: the answer"],
    ["9", "Assistant: the answer"],
  ])("3c. arg %j → scope text %j", async (args, expectedText) => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args });
    await flush();

    expect(m.rpc).toHaveBeenCalledWith(readerSpeak, { text: expectedText });
    await cleanup();
  });

  it("3d. a missing args property (not just empty) still defaults to last", async () => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    expect(() =>
      m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" } }),
    ).not.toThrow();
    await flush();

    expect(m.rpc).toHaveBeenCalledWith(readerSpeak, { text: "the answer" });
    await cleanup();
  });

  it("3d2. bare digits read last-N; decimals and `speed N` still set speed", async () => {
    // Bare "2" reads the last 2 (single assistant reply here) — it must not
    // set 2x speed and must not leak a lengthScale either.
    const m = makeClient();
    const cleanup = contribute(m.client);
    m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "2" });
    await flush();
    expect(m.rpc).toHaveBeenCalledWith(readerSpeak, { text: "Assistant: the answer" });
    await cleanup();

    // "speed 2" still means 2x: no speech, pill repainted to 2x.
    const s = makeClient();
    const cleanupS = contribute(s.client);
    await vi.waitFor(() => expect(s.addComposerPill).toHaveBeenCalledTimes(2));
    s.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "speed 2" });
    await flush();
    expect(s.rpc).not.toHaveBeenCalledWith(readerSpeak, expect.anything());
    const reg = s.registrations.get("read-speed:ag-1")!;
    const repainted = reg.update.mock.calls[reg.update.mock.calls.length - 1][0];
    expect(repainted.label).toBe("2x");
    expect(repainted.icon).toBe("Zap");
    await cleanupS();

    // Bare "1.5" keeps its legacy speed meaning (decimals are never counts).
    const d = makeClient();
    const cleanupD = contribute(d.client);
    await vi.waitFor(() => expect(d.addComposerPill).toHaveBeenCalledTimes(2));
    d.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "1.5" });
    await flush();
    expect(d.rpc).not.toHaveBeenCalledWith(readerSpeak, expect.anything());
    const regD = d.registrations.get("read-speed:ag-1")!;
    expect(regD.update.mock.calls[regD.update.mock.calls.length - 1][0].label).toBe("1.5x");
    await cleanupD();
  });

  // Pins the exact option shape handed to the host handle — the reader's
  // `{direction, limit, cursor}` must arrive as PaseoAgentTimelineRefetchOptions,
  // and the opaque host cursor epoch must round-trip unchanged (Task 7 widened
  // TimelineCursor.epoch to `string | number` for exactly this).
  it("3e. paginates through the host handle with tail-then-before and the cursor intact", async () => {
    const m = makeClient();
    m.refetch
      .mockResolvedValueOnce({
        // direction "tail" = the NEWEST page
        entries: [{ item: { type: "assistant_message", text: "the answer" } }],
        startCursor: { epoch: "epoch-9", seq: 5 },
        hasOlder: true,
      })
      .mockResolvedValueOnce({
        // direction "before" = an OLDER page
        entries: [{ item: { type: "user_message", text: "older question" } }],
        startCursor: null,
        hasOlder: false,
      });
    const cleanup = contribute(m.client);

    m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-2" }, args: "all" });
    await flush();

    expect(m.ref).toHaveBeenCalledWith("ag-2");
    expect(m.refetch.mock.calls).toEqual([
      [{ direction: "tail", limit: 50 }],
      [{ direction: "before", limit: 50, cursor: { epoch: "epoch-9", seq: 5 } }],
    ]);
    expect(m.rpc).toHaveBeenCalledWith(readerSpeak, {
      text: "You: older question\nAssistant: the answer",
    });
    await cleanup();
  });

  it("4. cleanup removes the pills, releases the subscription and disposes the slash command", async () => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
    await cleanup();
    expect(m.registrations.get("read-speed:ag-1")!.remove).toHaveBeenCalled();
    expect(m.subscription.release).toHaveBeenCalled();
    expect(m.cleanupSlash).toHaveBeenCalled();
  });

  it("5. a failed speak logs [session-reader], flashes the pill, and never throws", async () => {
    const m = makeClient();
    m.rpc.mockResolvedValue({ success: false, message: "boom" });
    const cleanup = contribute(m.client);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));

    await expect(
      Promise.resolve(m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "all" })),
    ).resolves.toBeUndefined();
    await flush();

    // Exact line, not just "some [session-reader] log": reader.read() routes
    // every dep failure through feedback(), so a loose assertion here would be
    // satisfied by the feedback log alone.
    const logged = consoleError.mock.calls.map((c) => String(c[0]));
    expect(logged).toContain("[session-reader] ag-1: boom");
    expect(logged.every((line) => line.includes("[session-reader]"))).toBe(true);
    expect(m.registrations.get("read-speed:ag-1")!.update).toHaveBeenCalledWith(expect.objectContaining({ title: "⚠ Read", icon: "VolumeX" }));
    expect(m.playAudio).not.toHaveBeenCalled();
    await cleanup();
  });
});

// ---------------------------------------------------------------------------
// Supplemental tests — cover the two findings carried forward from the Task 6
// review plus the brief's late-binding note (pinned block above stays intact).
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Final review wave (controller-authorized) — regressions for findings 1 and 2.
// Appended after the pinned block, which stays byte-exact.
// ---------------------------------------------------------------------------
describe("contribute cleanup + registration resilience (final wave)", () => {
  it("a read in flight across cleanup() makes no further rpc and no further playAudio", async () => {
    const m = makeClient();
    // 50 chunks from the 30,000-char cap ⇒ a reload would double-speak without
    // the reader.stop() now first in cleanup.
    const nChunks = Math.ceil(30_000 / 600);
    const midChunk = 3; // freeze early: nChunks - midChunk chunks remain queued
    expect(nChunks - midChunk).toBeGreaterThan(0);
    m.refetch.mockResolvedValue({
      entries: [{ item: { type: "assistant_message", text: "x".repeat(40000) } }],
      startCursor: null,
      hasOlder: false,
    });
    // Freeze an *intermediate* chunk (3rd of 9), leaving 6 chunks queued, so
    // cleanup() lands with real work left. Freezing the FINAL chunk would be
    // vacuous: with nothing after it, a non-stopped loop has nothing left to do,
    // so the count assertions below would hold even with reader?.stop() deleted.
    let plays = 0;
    let release!: () => void;
    m.playAudio.mockImplementation(() => {
      plays += 1;
      if (plays === midChunk) return new Promise<void>((res) => { release = res; });
      return Promise.resolve();
    });

    const cleanup = contribute(m.client);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));

    void m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "last" });
    await vi.waitFor(() => expect(m.playAudio).toHaveBeenCalledTimes(midChunk));

    // The reload: contribution torn down while a narration is still in flight.
    cleanup();
    const rpcCallsAtCleanup = m.rpc.mock.calls.length;
    const playCallsAtCleanup = m.playAudio.mock.calls.length;
    release();
    await flush();
    await flush();

    expect(m.rpc.mock.calls.length).toBe(rpcCallsAtCleanup); // no further speech synthesis
    expect(m.playAudio.mock.calls.length).toBe(playCallsAtCleanup); // no further audio
    // The module-global bridge is intentionally NOT torn down by cleanup(): the
    // host runs the new contribute() *before* the old cleanup, so releasing here
    // would null the bridge the live contribution is using. See the reload-ordering
    // tripwire below.
    expect(hasHostPlayAudio()).toBe(true);
  });

  it("a second contribute() + cleanup() after a reload cancels the OLD reader's in-flight narration", async () => {
    const m = makeClient();
    const nChunks = Math.ceil(30_000 / 600);
    // Same reasoning as the previous test: freeze an INTERMEDIATE chunk so the
    // old loop still has queued work that only reader.stop() can cancel.
    const midChunk = 3;
    expect(nChunks - midChunk).toBeGreaterThan(0);
    m.refetch.mockResolvedValue({
      entries: [{ item: { type: "assistant_message", text: "x".repeat(40000) } }],
      startCursor: null,
      hasOlder: false,
    });
    let plays = 0;
    let releaseOld!: () => void;
    let oldFrozen = false;
    m.playAudio.mockImplementation(() => {
      if (oldFrozen) return Promise.resolve();
      plays += 1;
      if (plays === midChunk) return new Promise<void>((res) => { releaseOld = res; });
      return Promise.resolve();
    });

    const oldCleanup = contribute(m.client);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
    void m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "last" });
    await vi.waitFor(() => expect(m.playAudio).toHaveBeenCalledTimes(midChunk));

    // Reload ordering: the new contribution runs, then the old cleanup lands.
    // Speech-only counts: the new instance's settings seed is its own rpc call.
    const speakCalls = () => m.rpc.mock.calls.filter((c: any) => c[1]?.text !== undefined).length;
    const newCleanup = contribute(m.client);
    oldFrozen = true; // distinguish any stray old-instance play from the new one
    oldCleanup();
    const rpcAtOldCleanup = speakCalls();
    const playAtOldCleanup = m.playAudio.mock.calls.length;
    releaseOld();
    await flush();
    await flush();
    expect(speakCalls()).toBe(rpcAtOldCleanup);
    expect(m.playAudio.mock.calls.length).toBe(playAtOldCleanup);

    newCleanup();
  });

  // The exact reload ordering the host uses: the NEW contribute() installs the
  // bridge, and only THEN does the OLD cleanup land. If cleanup released the
  // module-global bridge, this nulls the NEW contribution's bridge and every
  // later play() rejects with "host playAudio not available (requires Paseo >=
  // 0.11)" — telling a 0.11 user their Paseo is too old.
  it("reload ordering (new contribute, then OLD cleanup) leaves the live bridge intact", async () => {
    const oldM = makeClient();
    const oldCleanup = contribute(oldM.client);

    const newM = makeClient();
    const newCleanup = contribute(newM.client);
    expect(hasHostPlayAudio()).toBe(true);

    // The old teardown lands AFTER the new contribution registered its bridge.
    await oldCleanup();

    expect(hasHostPlayAudio()).toBe(true);

    // And it is the NEW instance's bridge that is live: a read through the new
    // contribution reaches its playAudio, not a rejection.
    newM.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "all" });
    await flush();
    expect(newM.rpc).toHaveBeenCalledWith(readerSpeak, { text: "Assistant: the answer" });
    expect(newM.playAudio).toHaveBeenCalledWith({ base64: "AAA", mimeType: "audio/wav" });
    expect(oldM.playAudio).not.toHaveBeenCalled();

    await newCleanup();
  });

  it("a throwing addSlashCommand does not throw out of contribute and leaves pills working", async () => {
    const m = makeClient();
    m.addSlashCommand.mockImplementation(() => {
      throw new Error("Duplicate client slash command: read-session");
    });

    let cleanup!: () => void;
    expect(() => {
      cleanup = contribute(m.client);
    }).not.toThrow();

    // The primary surface survived the failed registration.
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
    const logged = consoleError.mock.calls.map((c) => String(c[0]));
    expect(
      logged.some((line) => line.includes("[session-reader]") && line.includes("slash command")),
    ).toBe(true);
    expect(
      consoleError.mock.calls.some((c) => c[1] instanceof Error),
    ).toBe(true);

    // Pills still read: double-tap the speed pill to read last-2 now.
    const readPill = m.addComposerPill.mock.calls.find((c: any) => c[0].id === "read-speed")![0];
    pressTwice(readPill.button);
    await flush();
    expect(m.rpc).toHaveBeenCalledWith(readerSpeak, { text: "Assistant: the answer" });

    // The no-op cleanup fallback is safe to call (twice — cleanup is idempotent).
    expect(() => cleanup()).not.toThrow();
    expect(() => cleanup()).not.toThrow();
    expect(m.registrations.get("read-speed:ag-1")!.remove).toHaveBeenCalledTimes(1);
  });
});
describe("contribute wiring details (supplemental)", () => {
  it("read pill toggles into a stop action while playing and back after", async () => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));

    // Hold the first playback open so the stop press lands mid-flight.
    let release!: () => void;
    m.playAudio.mockImplementationOnce(() => new Promise<void>((res) => { release = res; }));
    const readCall = m.addComposerPill.mock.calls.find((c: any) => c[0].id === "read-speed")![0];
    pressTwice(readCall.button);
    await flush();
    expect(m.rpc).toHaveBeenCalledWith(readerSpeak, { text: "Assistant: the answer" });

    // While reading, the pill is a Stop action wired to the same agent.
    const readReg = m.registrations.get("read-speed:ag-1")!;
    const labels = readReg.update.mock.calls.map((c: any) => c[0].label);
    // While reading, the pill became a Stop action; after natural playback
    // end it returned to Read.
    expect(labels).toContain("Stop");
    const stopUpdate = readReg.update.mock.calls.find((c: any) => c[0].label === "Stop")![0];
    expect(stopUpdate.behavior.kind).toBe("action");
    // A late press of the stale Stop toggle is full quiet without a new
    // read: no new speech, pill back to Read, follows untouched.
    const speakBefore = m.rpc.mock.calls.filter((c: any) => c[1]?.text !== undefined).length;
    stopUpdate.behavior.onPress(); // must not throw
    await flush();
    expect(m.rpc.mock.calls.filter((c: any) => c[1]?.text !== undefined).length).toBe(speakBefore);
    // Let the held playback finish: the stopped read discards it quietly.
    release();
    await flush();
    const restored = readReg.update.mock.calls[readReg.update.mock.calls.length - 1][0];
    expect(restored.label).toBe("1.25x");
    await cleanup();
  });

  it("follow double-tap cycles the speed through full wiring", async () => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));

    // Follow double-tap: cycles 1.25x→1.5x and repaints, without toggling
    // auto-read and without speaking.
    const followPill = m.addComposerPill.mock.calls.find((c: any) => c[0].id === "read-follow")![0];
    pressTwice(followPill.button);
    await flush();
    expect(m.rpc).not.toHaveBeenCalledWith(readerSpeak, expect.anything());
    const readReg = m.registrations.get("read-speed:ag-1")!;
    const repainted = readReg.update.mock.calls[readReg.update.mock.calls.length - 1][0];
    expect(repainted.label).toBe("1.5x");
    expect(repainted.icon).toBe("Rabbit");
    await cleanup();
  });

  it("slash speed sets the default speed for the next pill read", async () => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));

    m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "speed 1.5" });
    await flush();

    const readPill = m.addComposerPill.mock.calls.find((c: any) => c[0].id === "read-speed")![0];
    pressTwice(readPill.button);
    await flush();
    // 1.5x maps to length_scale 0.65 for the next read.
    expect(m.rpc).toHaveBeenLastCalledWith(
      readerSpeak,
      { text: "Assistant: the answer", lengthScale: 0.65 },
    );
    await cleanup();
  });

  it("a pill-triggered read whose deps reject logs [session-reader] instead of escaping unhandled", async () => {
    const rejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const m = makeClient();
      m.refetch.mockRejectedValue(new Error("network down"));
      const cleanup = contribute(m.client);
      await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));

      const readCall = m.addComposerPill.mock.calls.find((c: any) => c[0].id === "read-speed")![0];
      pressTwice(readCall.button);
      await flush();
      await flush();

      expect(rejections).toEqual([]);
      const logged = consoleError.mock.calls.map((c) => String(c[0]));
      expect(logged.some((line) => line.includes("[session-reader]"))).toBe(true);
      expect(m.registrations.get("read-speed:ag-1")!.update).toHaveBeenCalledWith(expect.objectContaining({ title: "⚠ Read", icon: "VolumeX" }));
      await cleanup();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("cleanup is idempotent and stops the pill sync twice without throwing", async () => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));
    await cleanup();
    expect(() => cleanup()).not.toThrow();
    expect(m.registrations.get("read-speed:ag-1")!.remove).toHaveBeenCalledTimes(1);
  });

  // Pins WHY the .catch() on both entry points is defense-in-depth rather than
  // load-bearing: createReader.read() is total (never rejects) — every dep
  // failure becomes a feedback() log + pill flash. If read() ever stops being
  // total, this test is the tripwire that must be re-examined alongside the
  // catches in index.client.tsx.
  it("every dep failure surfaces as feedback (log + flash), never as a rejection", async () => {
    for (const failure of ["refetch-rejects", "rpc-rejects", "playAudio-rejects"]) {
      const m = makeClient();
      if (failure === "refetch-rejects") m.refetch.mockRejectedValue(new Error("network down"));
      if (failure === "rpc-rejects") m.rpc.mockRejectedValue(new Error("rpc down"));
      if (failure === "playAudio-rejects") m.playAudio.mockRejectedValue(new Error("no audio"));
      const cleanup = contribute(m.client);
      await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(2));

      expect(() =>
        m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "all" }),
      ).not.toThrow();
      await flush();
      await flush();

      const logged = consoleError.mock.calls.map((c) => String(c[0]));
      // Exact per-failure line: an "Error: " prefix would mean read()'s outer
      // catch String()'d the error instead of the specific handler formatting it.
      const expected: Record<string, string> = {
        "refetch-rejects": "[session-reader] ag-1: Error: network down",
        "rpc-rejects": "[session-reader] ag-1: Error: rpc down",
        "playAudio-rejects": "[session-reader] ag-1: Audio play failed: no audio",
      };
      expect(logged, failure).toContain(expected[failure]);
      expect(logged.every((line) => line.includes("[session-reader]")), failure).toBe(true);
      expect(m.registrations.get("read-speed:ag-1")!.update, failure).toHaveBeenCalledWith(expect.objectContaining({ title: "⚠ Read", icon: "VolumeX" }));
      await cleanup();
      consoleError.mockClear();
    }
  });
});

describe("contribute follow mode", () => {
  it("onFollowToggle subscribes on first toggle and unsubscribes on second", async () => {
    const pillsMod = await import("../client/pills");
    const spy = vi.spyOn(pillsMod, "startPillSync");
    try {
      const m = makeClient();
      const cleanup = contribute(m.client);
      const handlers = spy.mock.calls[0][1] as any;
      handlers.onFollowToggle("ag-1");
      expect(m.subscribe).toHaveBeenCalledTimes(1);
      handlers.onFollowToggle("ag-1");
      expect(m.unsub).toHaveBeenCalledTimes(1);
      await cleanup();
    } finally {
      spy.mockRestore();
    }
  });

  it('slash "follow" starts a timeline subscription without reading', async () => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "follow" });
    expect(m.subscribe).toHaveBeenCalledTimes(1);
    expect(m.refetch).not.toHaveBeenCalled();
    await cleanup();
    expect(m.unsub).toHaveBeenCalledTimes(1);
  });

  it('slash "follow off" stops the subscription', async () => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "follow" });
    expect(m.subscribe).toHaveBeenCalledTimes(1);
    m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "follow off" });
    expect(m.unsub).toHaveBeenCalledTimes(1);
    expect(m.refetch).not.toHaveBeenCalled();
    await cleanup();
  });
});
describe("contribute settings + tap mode (supplemental)", () => {
  it("registers the Reader settings screen and disposes it on cleanup", async () => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    expect(m.addSettingsScreen).toHaveBeenCalledTimes(1);
    expect(m.addSettingsScreen.mock.calls[0][0].id).toBe("read-settings");
    expect(typeof m.addSettingsScreen.mock.calls[0][0].Component).toBe("function");
    await cleanup();
    expect(m.cleanupSettings).toHaveBeenCalledTimes(1);
  });

  it("tapMode reread restarts the last message instead of stopping", async () => {
    const m = makeClient();
    m.rpc.mockImplementation(async (_contract: any, input: any) =>
      input && typeof input === "object" && !("text" in input) && !("revision" in input)
        ? { status: "ready", revision: "r1", values: { autoRead: false, speed: "1.25", tapMode: "reread" } }
        : { success: true, audioBase64: "AAA", mimeType: "audio/wav" },
    );
    // Freeze playback so the second tap lands while still reading.
    let release!: () => void;
    m.playAudio.mockImplementation(() => new Promise<void>((res) => { release = res; }));
    const cleanup = contribute(m.client);
    const slash = () =>
      m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "last" });
    slash();
    await flush();
    const speakOnce = m.rpc.mock.calls.filter((c: any) => c[1]?.text !== undefined).length;
    expect(speakOnce).toBe(1);
    // Second tap while playing: reread restarts (new speak), never stops.
    slash();
    await flush();
    await flush();
    const speaks = m.rpc.mock.calls.filter((c: any) => c[1]?.text !== undefined);
    expect(speaks.length).toBe(2);
    expect(speaks[1][1]).toEqual({ text: "the answer" });
    release();
    await cleanup();
  });
});

describe("contribute voice switching (supplemental)", () => {
  it('slash "voice amy" scopes the voice to that agent only', async () => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "voice amy" });
    await flush();
    // Agent-scoped: no global settings write.
    const writes = m.rpc.mock.calls.filter((c: any) => c[1]?.revision !== undefined);
    expect(writes.length).toBe(0);
    await cleanup();
  });

  it("slash voice is per-agent: other agents keep the default", async () => {
    const m = makeClient();
    const cleanup = contribute(m.client);
    m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "voice amy" });
    await flush();
    m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-1" }, args: "last" });
    await flush();
    m.addSlashCommand.mock.calls[0][0].onSubmit({ agent: { id: "ag-2" }, args: "last" });
    await flush();
    const speaks = m.rpc.mock.calls.filter((c: any) => c[1]?.text !== undefined);
    expect(speaks.find((c: any) => c[1].voice === "amy")).toBeTruthy();
    // ag-2's read carries no voice override (global default applies server-side).
    const ag2 = speaks.filter((c: any) => !("voice" in (c[1] ?? {})));
    expect(ag2.length).toBeGreaterThan(0);
    await cleanup();
  });
});

describe("contribute follow cap (supplemental)", () => {
  it("a third follow releases the oldest, max two concurrent", async () => {
    const pillsMod = await import("../client/pills");
    const spy = vi.spyOn(pillsMod, "startPillSync");
    try {
      const m = makeClient();
      const cleanup = contribute(m.client);
      const handlers = spy.mock.calls[0][1] as any;
      handlers.onFollowToggle("ag-1");
      handlers.onFollowToggle("ag-2");
      expect(m.subscribe).toHaveBeenCalledTimes(2);
      handlers.onFollowToggle("ag-3");
      expect(m.subscribe).toHaveBeenCalledTimes(3);
      expect(m.unsub).toHaveBeenCalledTimes(1);
      await cleanup();
      expect(m.unsub).toHaveBeenCalledTimes(3);
    } finally {
      spy.mockRestore();
    }
  });
});
