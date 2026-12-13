// Tests for the live "follow" narration engine (client/follow.ts).
//
// The three decisions these pin:
//   1. Lifetime — follow(agentId, opts?) returns the ONLY closer; the
//      subscription object never crosses the boundary.
//   2. Dedup — a message is spoken once, after it settles; a re-emit of the
//      same text is never spoken twice.
//   3. Stop — full quiet: stop() bumps the generation, clears queues, and
//      releases every follow subscription.
//
// No live daemon: subscribeTimeline is injected and driven by the test.
import { describe, expect, it, vi } from "vitest";
import { createFollowController, FOLLOW_SETTLE_MS } from "../client/follow";
import { extractNarrative } from "../client/read";
import type { TimelineEntry } from "../client/read";

// NOTE: FollowOptions are passed per-follow call (ctl.follow(id, opts)), NOT
// here — an earlier version of this harness accepted them and silently ignored
// them, which made the queue-cap test pass on the default maxQueue of 8.
function makeHarness() {
  // Each harness re-installs its own timer shim: another test may have called
  // vi.unstubAllGlobals() (the manual-read test needs REAL timers to drive
  // createReader), so the shim cannot be installed once at module scope.
  const timers: { fn: () => void; ms: number }[] = [];
  const unsubbed: string[] = [];
  const speak = vi.fn(async (text: string) => ({ success: true, audioBase64: `a:${text}`, mimeType: "audio/wav" }));
  const play = vi.fn(async (_base64: string, _mimeType?: string, _isCurrent?: () => boolean) => true);
  const feedback = vi.fn();
  const speaking: [string, boolean][] = [];
  let handler: ((entry: TimelineEntry) => void) | null = null;

  // Timers are captured rather than run, so a "settle" is an explicit action.
  const setTimeoutShim = (fn: () => void, ms: number) => {
    timers.push({ fn, ms });
    return timers.length as unknown as ReturnType<typeof setTimeout>;
  };
  const clearTimeoutShim = (id: unknown) => {
    const idx = id as number;
    if (idx >= 1 && idx <= timers.length) timers[idx - 1].fn = () => {};
  };

  vi.stubGlobal("setTimeout", setTimeoutShim);
  vi.stubGlobal("clearTimeout", clearTimeoutShim);

  const deps = {
    subscribeTimeline: vi.fn((_agentId: string, h: (e: TimelineEntry) => void) => {
      handler = h;
      return () => unsubbed.push(_agentId);
    }),
    speak,
    play,
    feedback,
    onSpeakingChange: (agentId: string, s: boolean) => speaking.push([agentId, s]),
  };

  const bump = vi.fn();
  const ctl = createFollowController(deps, bump);
  const settleAll = () => {
    const due = timers.splice(0, timers.length);
    due.forEach((t) => t.fn());
  };
  const emit = (item: { type: string; text?: string }) => handler?.({ item });

  return { ctl, deps, speak, play, feedback, bump, settleAll, emit, unsubbed, speaking, timers };
}

describe("follow engine — lifetime (decision 1)", () => {
  it("follow() returns the only closer and the subscription object never escapes", () => {
    const h = makeHarness();
    const unsub = h.ctl.follow("a1");
    expect(typeof unsub).toBe("function");
    expect(h.ctl.isFollowing("a1")).toBe(true);
    unsub();
    expect(h.ctl.isFollowing("a1")).toBe(false);
    expect(h.unsubbed).toEqual(["a1"]);
  });

  it("re-following the same agent releases the previous subscription first", () => {
    const h = makeHarness();
    h.ctl.follow("a1")();
    h.ctl.follow("a1");
    expect(h.unsubbed).toEqual(["a1"]); // exactly one release, no double-sub
    expect(h.ctl.isFollowing("a1")).toBe(true);
  });

  it("followers are per-agent: unfollowing one leaves the other subscribed", () => {
    const h = makeHarness();
    const closeA = h.ctl.follow("a1");
    h.ctl.follow("a2");
    closeA();
    expect(h.ctl.isFollowing("a1")).toBe(false);
    expect(h.ctl.isFollowing("a2")).toBe(true);
  });
});

describe("follow engine — dedup and settling (decision 2)", () => {
  it("does not speak on arrival; only after the settle period", () => {
    const h = makeHarness();
    h.ctl.follow("a1");
    h.emit({ type: "assistant_message", text: "hello there" });
    expect(h.speak).not.toHaveBeenCalled(); // still streaming
    h.settleAll();
    expect(h.speak).toHaveBeenCalledWith("hello there");
  });

  it("speaks a message ONCE even though the stream re-emits it as it grows", () => {
    const h = makeHarness();
    h.ctl.follow("a1");
    h.emit({ type: "assistant_message", text: "hel" });
    h.emit({ type: "assistant_message", text: "hello" });
    h.emit({ type: "assistant_message", text: "hello there" });
    h.settleAll();
    expect(h.speak).toHaveBeenCalledTimes(1);
    expect(h.speak).toHaveBeenCalledWith("hello there"); // final text, not a prefix
  });

  it("a re-emit of an already-narrated message is never spoken again", () => {
    const h = makeHarness();
    h.ctl.follow("a1");
    h.emit({ type: "assistant_message", text: "done speaking" });
    h.settleAll();
    expect(h.speak).toHaveBeenCalledTimes(1);
    h.emit({ type: "assistant_message", text: "done speaking" }); // duplicate event
    h.settleAll();
    expect(h.speak).toHaveBeenCalledTimes(1); // still once
  });

  it("ignores non-assistant and empty-text entries", () => {
    const h = makeHarness();
    h.ctl.follow("a1");
    h.emit({ type: "user_message", text: "my question" });
    h.emit({ type: "tool_call", text: "irrelevant" });
    h.emit({ type: "assistant_message", text: "" });
    h.emit({ type: "assistant_message" });
    h.settleAll();
    expect(h.speak).not.toHaveBeenCalled();
  });

  it("plays queued messages in order, one at a time", () => {
    const h = makeHarness();
    h.ctl.follow("a1");
    h.emit({ type: "assistant_message", text: "first" });
    h.settleAll();
    h.emit({ type: "assistant_message", text: "second" });
    h.settleAll();
    return vi.waitFor(() => {
      expect(h.play).toHaveBeenCalledTimes(2);
      expect(h.play.mock.calls.map((c) => c[0])).toEqual(["a:first", "a:second"]);
    });
  });

  it("caps the queue, dropping oldest so speech cannot fall behind forever", async () => {
    const h = makeHarness();
    h.ctl.follow("a1", { settleMs: 10, maxQueue: 2 });
    // Block ONLY the first playback, so the queue piles up behind it; later
    // plays resolve immediately once we let it go.
    let releaseFirst!: () => void;
    let blocked = true;
    h.play.mockImplementation(async () =>
      blocked
        ? new Promise<boolean>((r) => {
            releaseFirst = () => r(true);
          })
        : true,
    );
    for (const t of ["m1", "m2", "m3", "m4"]) {
      h.emit({ type: "assistant_message", text: t });
      h.settleAll();
      // Wait until the drain loop is actually parked on the blocked play.
      await vi.waitFor(() => expect(releaseFirst).toBeTypeOf("function"));
    }
    blocked = false;
    releaseFirst();
    return vi.waitFor(() => {
      // The cap bounds the QUEUE, not speech already in flight: m1 was
      // dequeued and spoken before the cap could apply, so it survives.
      // m2 was the oldest *queued* item and is the one dropped.
      const texts = h.speak.mock.calls.map((c) => c[0]);
      expect(texts).toEqual(["m1", "m3", "m4"]);
      expect(texts).not.toContain("m2");
    });
  });
});

describe("follow engine — stop is full quiet (decision 3)", () => {
  it("releaseAll drops subscriptions, clears the queue, and bumps the generation", () => {
    const h = makeHarness();
    h.ctl.follow("a1");
    h.ctl.follow("a2");
    h.emit({ type: "assistant_message", text: "queued" });
    h.ctl.releaseAll();
    expect(h.ctl.isFollowing("a1")).toBe(false);
    expect(h.ctl.isFollowing("a2")).toBe(false);
    expect(h.unsubbed.sort()).toEqual(["a1", "a2"]);
    expect(h.bump).toHaveBeenCalled();
  });

  it("a settled-after-stop message is never spoken", () => {
    const h = makeHarness();
    h.ctl.follow("a1");
    h.emit({ type: "assistant_message", text: "too late" }); // settles after stop
    h.ctl.releaseAll();
    h.settleAll();
    expect(h.speak).not.toHaveBeenCalled();
  });

  it("unfollow one agent still invalidates the shared generation", () => {
    const h = makeHarness();
    h.ctl.follow("a1");
    h.ctl.unfollow("a1");
    expect(h.bump).toHaveBeenCalledTimes(1);
  });
});

describe("follow engine — failure reporting", () => {
  it("a speak failure reports once and stops draining (no throw)", async () => {
    const h = makeHarness();
    h.speak.mockRejectedValueOnce(new Error("denied"));
    h.ctl.follow("a1");
    h.emit({ type: "assistant_message", text: "boom" });
    h.settleAll();
    await vi.waitFor(() => expect(h.feedback).toHaveBeenCalledTimes(1));
    expect(String(h.feedback.mock.calls[0][1])).toContain("denied");
  });

  it("a play rejection reports once and does not reject anything", async () => {
    const h = makeHarness();
    h.play.mockRejectedValueOnce(new Error("no audio"));
    h.ctl.follow("a1");
    h.emit({ type: "assistant_message", text: "unplayable" });
    h.settleAll();
    await vi.waitFor(() => expect(h.feedback).toHaveBeenCalledTimes(1));
    expect(String(h.feedback.mock.calls[0][1])).toContain("no audio");
  });

  it("reports speaking true then false around playback", async () => {
    const h = makeHarness();
    h.ctl.follow("a1");
    h.emit({ type: "assistant_message", text: "spoken" });
    h.settleAll();
    await vi.waitFor(() => expect(h.speaking.length).toBeGreaterThanOrEqual(2));
    expect(h.speaking[0]).toEqual(["a1", true]);
    expect(h.speaking[h.speaking.length - 1]).toEqual(["a1", false]);
  });
});

describe("follow engine — manual read suspends follow without cancelling it", () => {
  /**
   * Regression: the host's playAudio cannot cancel an in-flight stream, so a
   * follow narrating at the same time as a manual read produced TWO concurrent
   * audio streams (measured maxInflight === 2) and clipped the first word.
   * read() now suspends follow on entry.
   */
  it("a manual read mid-follow-drain never overlaps playback", async () => {
    // Real timers: this drives createReader, whose follow coupling lives in
    // read() (the controller's own settle timer would be stubbed otherwise).
    vi.unstubAllGlobals();
    const { createReader } = await import("../client/read");

    let inflight = 0;
    let maxInflight = 0;
    let emit: ((e: TimelineEntry) => void) | null = null;

    const reader = createReader({
      fetchTimeline: async () => ({
        entries: [{ item: { type: "assistant_message", text: "a manual read reply" } }],
        startCursor: null,
        hasOlder: false,
      }),
      subscribeTimeline: (_id: string, h: (e: TimelineEntry) => void) => {
        emit = h;
        return () => {};
      },
      speak: async (text: string) => ({
        success: true,
        audioBase64: `audio:${text}`,
        mimeType: "audio/wav",
      }),
      play: async () => {
        inflight++;
        maxInflight = Math.max(maxInflight, inflight);
        // Long enough that waitFor's poll interval cannot miss the window.
        await new Promise((r) => setTimeout(r, 250));
        inflight--;
      },
      feedback: () => {},
    } as never);

    // Follow starts narrating…
    reader.follow("a1", { settleMs: 5 });
    emit!({ item: { type: "assistant_message", text: "a followed live reply" } });
    await vi.waitFor(() => expect(inflight).toBe(1), { interval: 5 });

    // …and a manual read begins while that stream is still playing. Without the
    // suspend this produced maxInflight === 2 (clipped first word).
    await reader.read("a1", "last");
    await vi.waitFor(() => expect(maxInflight).toBe(1), { timeout: 1000, interval: 5 });
    expect(maxInflight).toBe(1);
  });

  it("suspendAll keeps subscriptions alive but drops already-queued narration", async () => {
    const h = makeHarness();
    const close = h.ctl.follow("a1", { settleMs: 5 });
    // Block the first playback so a second message piles up behind it.
    let release!: () => void;
    h.play.mockImplementation(
      () =>
        new Promise<boolean>((r) => {
          release = () => r(true);
        }),
    );
    h.emit({ type: "assistant_message", text: "in flight" });
    h.settleAll();
    // Wait until the first chunk is genuinely IN FLIGHT (drain awaits `speak`
    // on a microtask, so it has not reached play() synchronously).
    await vi.waitFor(() => expect(h.play).toHaveBeenCalledTimes(1));
    h.emit({ type: "assistant_message", text: "queued behind" });
    h.settleAll();

    h.ctl.suspendAll();
    // Subscription survives (auto-read stays on)…
    expect(h.ctl.isFollowing("a1")).toBe(true);
    expect(h.unsubbed).toEqual([]);

    // Let the in-flight playback finish; the queued message must NOT be spoken.
    release();
    for (let i = 0; i < 10; i++) await Promise.resolve(); // drain the microtasks
    const spoken = h.speak.mock.calls.map((c) => c[0]);
    expect(spoken).toEqual(["in flight"]);
    expect(spoken).not.toContain("queued behind");
    close();
  });
});

describe("playback FIFO — stop must silence an already-queued chunk", () => {
  /**
   * Regression (user: "Stop worked immediately before, now it doesn't"). The
   * FIFO's `await playTail` sat BETWEEN the generation check and deps.play(), so
   * a chunk already queued behind another still played after stop(). play() now
   * takes an isCurrent() guard that is re-checked after the slot is acquired.
   */
  it("a chunk queued behind an occupied slot never plays after stop()", async () => {
    // Real timers: earlier harnesses installed a setTimeout shim that CAPTURES
    // timers (so a "settle" is explicit). This test drives createReader, whose
    // follow settle must actually elapse.
    vi.unstubAllGlobals();
    const { createReader } = await import("../client/read");

    const played: string[] = [];
    let release!: () => void;
    let occupied!: () => void;
    new Promise<void>((r) => (occupied = r));

    // The FIFO only builds with TWO play sources in flight. Within ONE read the
    // loop re-checks generation at the top of every iteration, so a chunk never
    // sits queued — a single-read test cannot reach this race at all.
    // Follow drain + manual read is the real overlap path.
    let emit!: (e: { item: { type: string; text?: string } }) => void;
    const r2 = createReader({
      fetchTimeline: async () => ({
        entries: [{ item: { type: "assistant_message", text: "MANUAL READ REPLY" } }],
        startCursor: null,
        hasOlder: false,
      }),
      subscribeTimeline: (_i: string, h: (e: { item: { type: string; text?: string } }) => void) => {
        emit = h;
        return () => {};
      },
      speak: async (text: string) => ({ success: true, audioBase64: `audio:${text}`, mimeType: "audio/wav" }),
      play: async (b64: string) => {
        played.push(b64);
        if (played.length === 1) {
          occupied(); // follow's chunk holds the slot
          return new Promise<boolean>((r) => {
            release = () => r(true);
          });
        }
        return true;
      },
      feedback: () => {},
    } as never);

    // 1. Follow narrates and occupies the playback slot.
    r2.follow("a1", { settleMs: 5 });
    emit({ item: { type: "assistant_message", text: "FOLLOWED LIVE REPLY" } });
    await vi.waitFor(() => expect(played).toHaveLength(1), { interval: 5 });

    // 2. A manual read enqueues its own chunk behind that occupied slot.
    const p = r2.read("a1", "last");
    await vi.waitFor(() => expect(played).toHaveLength(1), { interval: 5 });
    await new Promise((r) => setTimeout(r, 30)); // let the read reach the FIFO

    // 3. Stop while that chunk is queued but not yet playing.
    r2.stop();
    release(); // follow's chunk ends; the queued read chunk would play HERE
    await p;
    for (let i = 0; i < 30; i++) await Promise.resolve();

    // Only the follow chunk played. Without the post-acquire guard the queued
    // manual-read chunk plays AFTER stop() — the "dead stop button" bug.
    expect(played).toEqual(["audio:FOLLOWED LIVE REPLY"]);
  });
});

describe("follow engine — defaults", () => {
  it("exposes the documented default settle window", () => {
    expect(FOLLOW_SETTLE_MS).toBe(400);
  });

  /**
   * The default window (not an injected one) must still coalesce a growing
   * burst into ONE narration of the FINAL text. This is the property that makes
   * a shorter window safe: what we lose by shortening is reaction time, not the
   * ability to collapse streaming re-emits.
   */
  it("the default window coalesces a growing burst into one narration", () => {
    const h = makeHarness();
    h.ctl.follow("a1"); // no settleMs: uses FOLLOW_SETTLE_MS
    for (const text of ["Hel", "Hello", "Hello there", "Hello there, friend."]) {
      h.emit({ type: "assistant_message", text });
    }
    h.settleAll();
    expect(h.speak).toHaveBeenCalledTimes(1);
    expect(h.speak).toHaveBeenCalledWith("Hello there, friend.");
  });

  it("distinct messages beyond the settle window are narrated separately", async () => {
    const h = makeHarness();
    h.ctl.follow("a1");
    h.emit({ type: "assistant_message", text: "first message" });
    h.settleAll(); // window elapses -> queued
    h.emit({ type: "assistant_message", text: "second message" });
    h.settleAll();
    // The drain loop is async: it picks the second message up after the first
    // play resolves, so this cannot be asserted synchronously.
    await vi.waitFor(() => expect(h.speak).toHaveBeenCalledTimes(2));
    expect(h.speak.mock.calls.map((c) => c[0])).toEqual(["first message", "second message"]);
  });
});
/**
 * Round 3 robustness: a subscription that fails must not leave the engine
 * believing it is following. `isFollowing()` drives the pill's "Auto-read on"
 * label, so a leaked half-state is a visible lie, not just a leak.
 */
describe("follow engine — subscription failure edges", () => {
  it("a subscribe that throws leaves no half-state and rethrows to the caller", () => {
    const boom = new Error("host refused the timeline subscription");
    const ctl = createFollowController(
      {
        subscribeTimeline: () => {
          throw boom;
        },
        speak: async () => ({ success: true, audioBase64: "a", mimeType: "audio/wav" }),
        play: async () => true,
        feedback: () => {},
      },
      () => {},
    );
    expect(() => ctl.follow("a1")).toThrow(boom);
    // The bug this pins: the entry used to survive in `states` forever, so
    // isFollowing() answered true for an agent nothing was listening to.
    expect(ctl.isFollowing("a1")).toBe(false);
  });

  it("a subscribe returning a non-function is treated as not-following", () => {
    const ctl = createFollowController(
      {
        subscribeTimeline: () => undefined as unknown as () => void,
        speak: async () => ({ success: true, audioBase64: "a", mimeType: "audio/wav" }),
        play: async () => true,
        feedback: () => {},
      },
      () => {},
    );
    ctl.follow("a1");
    expect(ctl.isFollowing("a1")).toBe(false);
  });

  it("a re-follow after a failed subscribe works normally", () => {
    let fail = true;
    const ctl = createFollowController(
      {
        subscribeTimeline: () => {
          if (fail) {
            fail = false;
            throw new Error("transient");
          }
          return () => {};
        },
        speak: async () => ({ success: true, audioBase64: "a", mimeType: "audio/wav" }),
        play: async () => true,
        feedback: () => {},
      },
      () => {},
    );
    expect(() => ctl.follow("a1")).toThrow();
    ctl.follow("a1");
    expect(ctl.isFollowing("a1")).toBe(true);
  });

  it("malformed timeline entries are ignored, not crashed on", () => {
    const h = makeHarness();
    h.ctl.follow("a1", { settleMs: 5 });
    // Entries the host could plausibly deliver that carry no usable text.
    h.emit(undefined as never);
    h.emit({} as never);
    h.emit({ type: "assistant_message" }); // no text field at all
    h.emit({ type: "assistant_message", text: "   " }); // whitespace only
    h.settleAll();
    expect(h.speak).not.toHaveBeenCalled();
    expect(h.ctl.isFollowing("a1")).toBe(true); // survived the junk
  });

  it("an unsubscribe that throws still releases the follow state", () => {
    const ctl = createFollowController(
      {
        subscribeTimeline: () => () => {
          throw new Error("host already dropped the socket");
        },
        speak: async () => ({ success: true, audioBase64: "a", mimeType: "audio/wav" }),
        play: async () => true,
        feedback: () => {},
      },
      () => {},
    );
    ctl.follow("a1");
    expect(() => ctl.releaseAll()).not.toThrow();
    expect(ctl.isFollowing("a1")).toBe(false);
  });
});
/**
 * The harness mock is declared `(text: string)` — a 1-tuple — so the rate and
 * voice positions cannot be read off it directly. The ARGUMENT LIST length
 * matters as much as its contents: an unset trailing option must be absent
 * entirely, never passed as a positional `undefined`.
 */
function voiceCalls(h: ReturnType<typeof makeHarness>, call: number): unknown[] {
  return (h.speak.mock.calls[call] ?? []) as unknown[];
}

/**
 * Per-agent voice threading: `voice` is opaque to the client and forwarded
 * untouched at every synthesis in the drain, rate and voice independently.
 */
describe("follow engine — voice forwarding", () => {
  it("forwards opts.voice on every narrated message", async () => {
    const h = makeHarness();
    h.ctl.follow("a1", { voice: "amy", settleMs: 5 });
    h.emit({ type: "assistant_message", text: "first reply" });
    h.settleAll();
    expect(h.speak).toHaveBeenCalledTimes(1);
    expect(voiceCalls(h, 0)[2]).toBe("amy");
    h.emit({ type: "assistant_message", text: "second reply" });
    h.settleAll();
    // The drain is async: the second message is picked up once the first
    // playback resolves, so this cannot be asserted synchronously.
    await vi.waitFor(() => expect(h.speak).toHaveBeenCalledTimes(2));
    expect(voiceCalls(h, 1)[2]).toBe("amy");
  });

  it("forwards voice alongside an explicit lengthScale", () => {
    const h = makeHarness();
    h.ctl.follow("a1", { voice: "amy", lengthScale: 1.15, settleMs: 5 });
    h.emit({ type: "assistant_message", text: "both set" });
    h.settleAll();
    expect(voiceCalls(h, 0)[1]).toBe(1.15);
    expect(voiceCalls(h, 0)[2]).toBe("amy");
  });

  it("keeps the ONE-argument call shape when neither rate nor voice is asked for", () => {
    const h = makeHarness();
    h.ctl.follow("a1", { settleMs: 5 });
    h.emit({ type: "assistant_message", text: "plain" });
    h.settleAll();
    expect(voiceCalls(h, 0)).toHaveLength(1);
  });

  it("passes an unknown voice name through untouched", () => {
    const h = makeHarness();
    h.ctl.follow("a1", { voice: "not-a-real-voice", settleMs: 5 });
    h.emit({ type: "assistant_message", text: "opaque" });
    h.settleAll();
    expect(voiceCalls(h, 0)[2]).toBe("not-a-real-voice");
  });

  it("voice is per-session: re-following with a different voice changes it", async () => {
    const h = makeHarness();
    const unsub = h.ctl.follow("a1", { voice: "amy", settleMs: 5 });
    h.emit({ type: "assistant_message", text: "as amy" });
    h.settleAll();
    expect(voiceCalls(h, 0)[2]).toBe("amy");
    // Stop and re-follow the same agent with the default (omitted) voice.
    unsub();
    h.ctl.follow("a1", { settleMs: 5 });
    h.emit({ type: "assistant_message", text: "as default" });
    h.settleAll();
    await vi.waitFor(() => expect(h.speak).toHaveBeenCalledTimes(2));
    expect(voiceCalls(h, 1)[2]).toBeUndefined();
    expect(voiceCalls(h, 1)).toHaveLength(1);
  });
});
/**
 * PARITY: a live follow must narrate exactly what a manual read would narrate
 * from the same message. Live bug: follow spoke memory notes and system
 * reminders aloud because its candidate text never went through the manual
 * path's filter.
 *
 * These cases are asserted against extractNarrative itself rather than against
 * hand-written expectations, so the two engines cannot drift apart silently:
 * if the manual filter changes, the parity expectation changes with it.
 *
 * NOTE: the drain is async — each item is spoken, then played, then the next
 * item starts. Every assertion below therefore waits on play() (one play per
 * spoken chunk), never on the synchronous return of settleAll(). Asserting
 * immediately after a settle silently reads a HALF-DRAINED queue, which is how
 * an earlier draft of this block "passed" while the bug was still live.
 */
describe("follow engine — parity with the manual read filter", () => {
  const CASES: string[] = [
    "a plain answer",
    "Remember this: the user prefers dark mode",
    "Compaction summary: earlier turns elided",
    "  <system>injected catalog</system>and the human words after it",
    "<dcp-system-reminder>\nCompress the conversation now.\n</dcp-system-reminder>\nThe real reply",
    "<openviking-context>\nunrelated memory\n</openviking-context>\nvisible answer",
    "first human line\ndcp-system-reminder: internal bookkeeping\nlast human line",
    // Looks like a note, is not one: a message that merely READS like a
    // headline is still narratable, and both engines must agree to speak it.
    "Breaking news: stocks up",
    "<memory>{\"a\":1}</memory>",
    "Assistant: I am quoting a label, not a note",
    "   ",
  ];

  /** Emit every case, then wait until the whole queue has been narrated. */
  async function narrateAll(h: ReturnType<typeof makeHarness>, expectedCount: number) {
    for (const text of CASES) {
      h.emit({ type: "assistant_message", text });
      h.settleAll();
    }
    if (expectedCount > 0) {
      await vi.waitFor(() => expect(h.play).toHaveBeenCalledTimes(expectedCount));
    }
    return h.speak.mock.calls.map((c) => c[0]);
  }

  /** What a manual "last" read makes of each case, in order. */
  const manual = () =>
    CASES.map((text) => extractNarrative([{ item: { type: "assistant_message", text } }], "last"));

  it("skips and speaks exactly what a manual read would", async () => {
    const h = makeHarness();
    h.ctl.follow("a1", { settleMs: 5 });
    const expected = manual();
    const spoken = await narrateAll(h, expected.filter((t) => t !== "").length);
    expect(spoken).toEqual(expected.filter((t) => t !== ""));
  });

  it("never speaks a memory note or system reminder that arrived live", async () => {
    const h = makeHarness();
    h.ctl.follow("a1", { settleMs: 5 });
    const expected = manual();
    const spoken = await narrateAll(h, expected.filter((t) => t !== "").length);
    const joined = spoken.join("\n").toLowerCase();
    expect(joined).not.toContain("remember this");
    expect(joined).not.toContain("compaction summary");
    expect(joined).not.toContain("dcp-system-reminder");
    expect(joined).not.toContain("openviking-context");
    expect(joined).not.toContain("available-memories");
  });

  it("speaks only the human remainder of a message that carries a fenced block", () => {
    const h = makeHarness();
    h.ctl.follow("a1", { settleMs: 5 });
    h.emit({
      type: "assistant_message",
      text: "<dcp-system-reminder>\nCompress now.\n</dcp-system-reminder>\nHere is your answer.",
    });
    h.settleAll();
    expect(h.speak).toHaveBeenCalledTimes(1);
    expect(h.speak.mock.calls[0][0]).toBe("Here is your answer.");
  });

  it("a growing stream that begins as scaffolding still speaks its human part", () => {
    const h = makeHarness();
    h.ctl.follow("a1", { settleMs: 5 });
    // Mid-stream the fenced tag is unterminated, so the partial text is all
    // scaffolding: nothing is spoken, and crucially nothing is marked spoken.
    h.emit({ type: "assistant_message", text: "<dcp-system-reminder>\nCompress" });
    h.settleAll();
    expect(h.speak).not.toHaveBeenCalled();
    // The closing tag and the real answer arrive.
    h.emit({
      type: "assistant_message",
      text: "<dcp-system-reminder>\nCompress</dcp-system-reminder>\nHere is your answer.",
    });
    h.settleAll();
    expect(h.speak).toHaveBeenCalledTimes(1);
    expect(h.speak.mock.calls[0][0]).toBe("Here is your answer.");
  });
});
