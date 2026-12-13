import { describe, expect, it, vi } from "vitest";
import { createReader, type ReaderDeps, type TimelinePage } from "../client/read";

const cur = (seq: number) => ({ epoch: 7, seq });
const page = (entries: any[], startSeq: number | null, hasOlder: boolean): TimelinePage => ({
  entries,
  startCursor: startSeq === null ? null : cur(startSeq),
  hasOlder,
});
const um = (t: string) => ({ item: { type: "user_message", text: t } });
const am = (t: string) => ({ item: { type: "assistant_message", text: t } });

function makeDeps(overrides: Partial<ReaderDeps> = {}) {
  const fetchTimeline = vi.fn();
  const speak = vi.fn().mockResolvedValue({ success: true, audioBase64: "AA", mimeType: "audio/wav" });
  const play = vi.fn().mockResolvedValue(undefined);
  const feedback = vi.fn();
  const deps: ReaderDeps = { fetchTimeline, speak, play, feedback, ...overrides };
  return { deps, fetchTimeline, speak, play, feedback };
}

describe("createReader pagination", () => {
  it("fetches tail first, then before with the previous startCursor; merges chronologically", async () => {
    const { deps, fetchTimeline, speak, play } = makeDeps();
    fetchTimeline
      .mockResolvedValueOnce(page([um("older-of-tail"), am("first reply")], 10, true))
      .mockResolvedValueOnce(page([um("very old question")], 1, false));
    const r = createReader(deps);
    await r.read("agent-1", "all");
    expect(fetchTimeline.mock.calls).toEqual([
      ["agent-1", { direction: "tail", limit: 50 }],
      ["agent-1", { direction: "before", limit: 50, cursor: { epoch: 7, seq: 10 } }],
    ]);
    expect(speak).toHaveBeenCalledTimes(1);
    const text = speak.mock.calls[0][0];
    expect(text.indexOf("very old question")).toBeLessThan(text.indexOf("older-of-tail"));
    expect(text).toContain("You: very old question");
    expect(text).toContain("Assistant: first reply");
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("stops at 10 pages even if hasOlder never goes false", async () => {
    const { deps, fetchTimeline } = makeDeps();
    fetchTimeline.mockResolvedValue(page([um("x")], 100, true));
    await createReader(deps).read("a", "all");
    expect(fetchTimeline).toHaveBeenCalledTimes(10);
  });

  it("reads only the newest assistant message for scope last", async () => {
    const { deps, fetchTimeline, speak } = makeDeps();
    fetchTimeline.mockResolvedValue(page([um("q"), am("the answer")], null, false));
    await createReader(deps).read("a", "last");
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledWith("the answer");
  });

  it("empty timeline → feedback, no speak", async () => {
    const { deps, fetchTimeline, speak, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(page([], null, false));
    await createReader(deps).read("a", "last");
    expect(speak).not.toHaveBeenCalled();
    expect(feedback).toHaveBeenCalledWith("a", "Nothing to read yet");
  });

  it("truncation feedback still plays", async () => {
    const { deps, fetchTimeline, speak, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("x".repeat(40000))], null, false));
    await createReader(deps).read("a", "last");
    expect(feedback).toHaveBeenCalledWith("a", "Session truncated for reading");
    expect(speak).toHaveBeenCalled();
    for (const [t] of speak.mock.calls) expect(t.length).toBeLessThanOrEqual(3600);
  });

  it("speak success:false → feedback(message), stop", async () => {
    const { deps, fetchTimeline, speak, play, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("x".repeat(40000))], null, false));
    speak.mockResolvedValue({ success: false, message: "piper missing" });
    await createReader(deps).read("a", "last");
    expect(speak).toHaveBeenCalledTimes(1);
    expect(feedback).toHaveBeenCalledWith("a", "piper missing");
    expect(play).not.toHaveBeenCalled();
  });

  it("play rejects → feedback and stop, no unhandled rejection", async () => {
    const { deps, fetchTimeline, play, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("x".repeat(40000))], null, false));
    play.mockRejectedValue(new Error("denied"));
    const r = createReader(deps);
    await expect(r.read("a", "last")).resolves.toBeUndefined();
    expect(feedback).toHaveBeenCalledTimes(1);
    expect(String(feedback.mock.calls[0][1])).toContain("Audio play failed");
  });
});

describe("createReader generation/abort", () => {
  it("a second read aborts the first before its next speak", async () => {
    const { deps, fetchTimeline, speak, play } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("long reply here")], null, false));
    let releasePlay!: () => void;
    play.mockImplementation(() => new Promise<void>((res) => { releasePlay = res; }));
    const r = createReader(deps);
    const first = r.read("a", "last");          // speaks, then awaits play
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    r.read("b", "last");          // new generation
    releasePlay();
    await first;
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
    expect(fetchTimeline).toHaveBeenCalledTimes(2);
    expect(speak).toHaveBeenCalledTimes(2);      // first read never spoke again
  });

  it("stop() prevents any further speak", async () => {
    const { deps, fetchTimeline, speak, play } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("x".repeat(40000))], null, false));
    let release!: () => void;
    play.mockImplementationOnce(() => new Promise<void>((res) => { release = res; }));
    const r = createReader(deps);
    const run = r.read("a", "last");
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    // Task C AMENDMENT — the only change inside the originally pinned block,
    // forced and provable: the count at this instant used to be asserted as
    // exactly 1. Depth-1 prefetch makes exactly 2 unavoidable here,
    // because overlap *means* chunk 2's `speak` is issued while chunk 1's `play`
    // is still pending — the very state this test creates. A count of 1 and a
    // prefetch are mutually exclusive. The test's intent ("stop() prevents any
    // FURTHER speak") is unchanged and is asserted exactly: the speak log must
    // not grow after stop(). The 2 is also asserted so the depth-1 property
    // stays pinned here too.
    expect(speak).toHaveBeenCalledTimes(2);
    const speaksAtStop = speak.mock.calls.length;
    r.stop();
    release();
    await run;
    expect(speak).toHaveBeenCalledTimes(speaksAtStop); // nothing spoke after stop()
    expect(speaksAtStop).toBeLessThan(3);              // remaining chunks aborted
  });
});

// Appended AFTER the originally pinned brief block above. That block is
// byte-exact except the one forced amendment documented in-place above.
// extractNarrative / TimelineEntry are only needed by the supplemental tests.
import {
  extractNarrative,
  truncateNarration,
  chunkForSpeech,
  chunkForPlayback,
  FIRST_CHUNK_CHARS,
  LAST_SCOPE_LIMIT,
  SPEECH_CHUNK_LIMIT,
  type TimelineEntry,
} from "../client/read";

// ---------------------------------------------------------------------------
// Task 2c75039 relocated here (was inserted inside the pinned pagination block,
// which breaks the mechanical byte-exact check). Content unchanged.
//
// The last-scope fast path: when the newest page already carries an assistant
// message, there is no reason to walk older pages before speaking. The fixture
// sets hasOlder true with a live cursor on purpose — that is exactly the state
// in which the pre-2c75039 code would have walked older pages anyway.
describe("createReader last-scope single-page fast path (supplemental)", () => {
  it("last scope with assistant text in tail fetches only one page", async () => {
    const { deps, fetchTimeline, speak } = makeDeps();
    fetchTimeline.mockResolvedValue(page([um("q"), am("the answer")], 100, true));
    await createReader(deps).read("a", "last");
    expect(fetchTimeline).toHaveBeenCalledTimes(1);
    // Narrow tail for "last" (LAST_SCOPE_LIMIT, not the 50 of "all"): the
    // fetch is the slowest link on fat sessions — see LAST_SCOPE_LIMIT.
    expect(fetchTimeline.mock.calls[0]).toEqual(["a", { direction: "tail", limit: LAST_SCOPE_LIMIT }]);
    expect(speak).toHaveBeenCalledTimes(1);
  });

  it("last scope walks older pages narrowly; all scope keeps full pages", async () => {
    // Tail with no assistant text forces the walk: every page stays narrow.
    const last = makeDeps();
    last.fetchTimeline
      .mockResolvedValueOnce(page([um("q1"), um("q2")], 90, true))
      .mockResolvedValueOnce(page([am("old answer")], 80, false));
    await createReader(last.deps).read("a", "last");
    expect(last.fetchTimeline.mock.calls).toEqual([
      ["a", { direction: "tail", limit: LAST_SCOPE_LIMIT }],
      ["a", { direction: "before", limit: LAST_SCOPE_LIMIT, cursor: { epoch: 7, seq: 90 } }],
    ]);
    expect(LAST_SCOPE_LIMIT).toBeLessThan(50);
    // ...and the walk still finds the older reply (narrower pages, no loss).
    expect(last.speak).toHaveBeenCalledWith("old answer");
    // "all" still pages full width (pinned pagination test above asserts 50).
    const all = makeDeps();
    all.fetchTimeline.mockResolvedValue(page([am("x")], null, false));
    await createReader(all.deps).read("a", "all");
    expect(all.fetchTimeline.mock.calls[0]).toEqual(["a", { direction: "tail", limit: 50 }]);
  });

  it("lastN scope walks narrow pages until N collected, then stops early", async () => {
    const { deps, fetchTimeline, speak } = makeDeps();
    fetchTimeline
      .mockResolvedValueOnce(page([um("q1")], 90, true)) // 1 of 3
      .mockResolvedValueOnce(page([am("old"), um("q0")], 80, true)) // +2 = 3 → stop
      .mockResolvedValue(page([am("ancient")], null, false)); // must never be read
    await createReader(deps).read("a", { lastN: 3 });
    expect(fetchTimeline).toHaveBeenCalledTimes(2);
    expect(fetchTimeline.mock.calls).toEqual([
      ["a", { direction: "tail", limit: LAST_SCOPE_LIMIT }],
      ["a", { direction: "before", limit: LAST_SCOPE_LIMIT, cursor: { epoch: 7, seq: 90 } }],
    ]);
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak.mock.calls[0][0]).toBe("Assistant: old\nYou: q0\nYou: q1");
  });
});

// ---------------------------------------------------------------------------
// Supplemental tests (controller-authorized review fix 3 — NOT part of the
// pinned brief block above, which stays byte-exact). Every user-facing
// feedback site must be generation-gated: a read invalidated by stop() (or by
// cleanup() on reload) must not keep asserting things about the session.
describe("createReader feedback generation gates (supplemental)", () => {
  // A deferred `page` lets us invalidate *while pagination is in flight* —
  // i.e. exactly the Press-Stop-mid-fetch scenario that produced a stale
  // "Nothing to read yet" before these gates existed.
  function deferred<T>() {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((res) => { resolve = res; });
    return { promise, resolve };
  }

  it("stop() during pagination suppresses the empty-extraction 'Nothing to read yet'", async () => {
    const { deps, fetchTimeline, speak, feedback } = makeDeps();
    const gate = deferred<TimelinePage>();
    fetchTimeline.mockReturnValue(gate.promise);
    const r = createReader(deps);
    const run = r.read("a", "last");
    await vi.waitFor(() => expect(fetchTimeline).toHaveBeenCalledTimes(1));
    r.stop();
    gate.resolve(page([], null, false)); // session really is empty — but we're stale
    await run;
    expect(feedback).not.toHaveBeenCalled();
    expect(speak).not.toHaveBeenCalled();
  });

  it("stop() during pagination suppresses the empty-chunk 'Nothing to read yet'", async () => {
    const { deps, fetchTimeline, speak, feedback } = makeDeps();
    const gate = deferred<TimelinePage>();
    fetchTimeline.mockReturnValue(gate.promise);
    const r = createReader(deps);
    const run = r.read("a", "last");
    await vi.waitFor(() => expect(fetchTimeline).toHaveBeenCalledTimes(1));
    r.stop();
    // Non-empty narrative, but chunkForSpeech yields nothing (all whitespace).
    gate.resolve(page([am("   ")], null, false));
    await run;
    expect(feedback).not.toHaveBeenCalled();
    expect(speak).not.toHaveBeenCalled();
  });

  it("stop() while play is pending suppresses 'Audio play failed'", async () => {
    const { deps, fetchTimeline, speak, play, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("one reply")], null, false));
    let rejectPlay!: (err: unknown) => void;
    play.mockReturnValue(new Promise<void>((_res, rej) => { rejectPlay = rej; }));
    const r = createReader(deps);
    const run = r.read("a", "last");
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    r.stop();
    rejectPlay(new Error("denied"));
    await run;
    expect(feedback).not.toHaveBeenCalled();
    expect(speak).toHaveBeenCalledTimes(1);
  });

  // Pins that the gates do NOT suppress feedback for the *current* read:
  // a genuine live failure must still be reported.
  it("a live (non-invalidated) play rejection still reports 'Audio play failed'", async () => {
    const { deps, fetchTimeline, play, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("one reply")], null, false));
    play.mockRejectedValue(new Error("denied"));
    await createReader(deps).read("a", "last");
    expect(feedback).toHaveBeenCalledTimes(1);
    expect(String(feedback.mock.calls[0][1])).toContain("Audio play failed");
  });
});

// ---------------------------------------------------------------------------
// Supplemental test (controller-authorized review fix 4 — appended after the
// pinned block, which stays byte-exact). `last` must skip empty-text assistant
// messages for parity with `all`, so an empty newest reply falls back to the
// previous non-empty one instead of reporting "Nothing to read yet".
describe("extractNarrative last-scope empty-text parity (supplemental)", () => {
  it("last: skips an empty-text newest assistant message and returns the previous reply", () => {
    const entries = [am("real reply"), um("a question"), am("")];
    expect(extractNarrative(entries, "last")).toBe("real reply");
  });

  it("last: skips an assistant message whose text is absent entirely", () => {
    const entries: TimelineEntry[] = [
      { item: { type: "assistant_message", text: "real reply" } },
      { item: { type: "assistant_message" } },
    ];
    expect(extractNarrative(entries, "last")).toBe("real reply");
  });

  it("last: still returns '' when every assistant message is empty", () => {
    expect(extractNarrative([am(""), { item: { type: "assistant_message" } }], "last")).toBe("");
  });

  it("last: agrees with the all-scope assistant filter over empty-text messages", () => {
    const entries = [am("real reply"), um("q"), am("")];
    const allAssistants = extractNarrative(entries, "all")
      .split("\n")
      .filter((l) => l.startsWith("Assistant: "))
      .map((l) => l.slice("Assistant: ".length));
    expect(allAssistants).toEqual(["real reply"]); // the empty newest reply is skipped by `all`
    expect(extractNarrative(entries, "last")).toBe("real reply");
  });

  it("reader end-to-end: empty newest reply speaks the previous reply, not 'Nothing to read yet'", async () => {
    const { deps, fetchTimeline, speak, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(
      page([am("earlier reply"), um("question"), am("")], null, false),
    );
    await createReader(deps).read("a", "last");
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledWith("earlier reply");
    expect(feedback).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Supplemental tests (controller-authorized review fix 1 — NOT part of the
// pinned brief block above, which stays byte-exact). They pin the generation
// gate on the post-loop truncation notice: invalidation (stop() / a second
// read) while the FINAL chunk is awaiting play must not let the stale read
// emit "Session truncated for reading" — there is no next top-of-loop
// generation check to catch it.
// ---------------------------------------------------------------------------
describe("createReader truncation notice generation gate (supplemental)", () => {
  // Derived from the real chunker instead of a hand-written ceil() formula: the
  // playback chunker gives the FIRST chunk the smaller FIRST_CHUNK_CHARS cap, so
  // a 30,000-char unbroken token is 50 chunks at the 600-char cap. These
  // tests must keep counting the chunks the reader actually speaks.
  const nChunks = chunkForPlayback(truncateNarration("x".repeat(40000)).text).length;

  it("stop() during the final chunk's play suppresses the stale truncation notice", async () => {
    const { deps, fetchTimeline, speak, play, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("x".repeat(40000))], null, false));
    let release!: () => void;
    let plays = 0;
    play.mockImplementation(() => {
      plays += 1;
      if (plays === nChunks) return new Promise<void>((res) => { release = res; });
      return Promise.resolve();
    });
    const r = createReader(deps);
    const run = r.read("a", "last");
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(nChunks));
    r.stop();   // invalidates while the final chunk's play is pending
    release();
    await run;
    expect(feedback).not.toHaveBeenCalled();
    expect(speak).toHaveBeenCalledTimes(nChunks);
  });

  it("a second read starting during the final chunk's play emits no stale notice", async () => {
    const { deps, fetchTimeline, speak, play, feedback } = makeDeps();
    fetchTimeline
      .mockResolvedValueOnce(page([am("x".repeat(40000))], null, false))
      .mockResolvedValueOnce(page([am("short reply")], null, false));
    let release!: () => void;
    let plays = 0;
    play.mockImplementation(() => {
      plays += 1;
      if (plays === nChunks) return new Promise<void>((res) => { release = res; });
      return Promise.resolve();
    });
    const r = createReader(deps);
    const first = r.read("a", "last");
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(nChunks));
    const second = r.read("b", "last"); // new generation while first awaits its final play
    release();
    await first;
    expect(feedback).not.toHaveBeenCalled(); // stale read emits no truncation notice
    await second;
    expect(feedback).not.toHaveBeenCalled(); // second read: untruncated input, no notice either
    expect(speak).toHaveBeenCalledTimes(nChunks + 1);
  });
});

// ---------------------------------------------------------------------------
// Task C — depth-1 prefetch pipeline.
//
// The host's playAudio resolves when playback ENDS, so a strictly serial loop
// pays one full synthesis at every chunk boundary. The reader must therefore
// ISSUE chunk N+1's `speak` before chunk N's `play` resolves. The overlap test
// below is the tripwire for that property: it deliberately asserts on the call
// windows (not just "both eventually ran"), and it fails against the serial
// loop with `expected 1 to be 2` speaks.
// ---------------------------------------------------------------------------
describe("createReader depth-1 prefetch (Task C)", () => {
  /** Whitespace-delimited narration long enough to yield several chunks. */
  const longText = () =>
    Array.from({ length: 900 }, (_, i) => "w" + String(i).padStart(4, "0")).join(" ");

  it("synthesizes chunk N+1 while chunk N is still playing", async () => {
    const { deps, fetchTimeline, speak, play } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am(longText())], null, false));

    const events: string[] = [];
    let speakSeq = 0;
    speak.mockImplementation(async () => {
      speakSeq += 1;
      events.push(`speak#${speakSeq}`);
      return { success: true, audioBase64: `A${speakSeq}`, mimeType: "audio/wav" };
    });
    let releasePlay!: () => void;
    let plays = 0;
    play.mockImplementation(() => {
      plays += 1;
      const id = plays;
      events.push(`play#${id}:start`);
      if (id === 1) {
        return new Promise<void>((res) => {
          releasePlay = () => {
            events.push("play#1:end");
            res();
          };
        });
      }
      return Promise.resolve();
    });

    const r = createReader(deps);
    const run = r.read("a", "last");
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));

    // THE TRIPWIRE: play#1 is still pending, yet chunk 2 is already synthesized.
    expect(events).toEqual(["speak#1", "speak#2", "play#1:start"]);
    expect(speak).toHaveBeenCalledTimes(2);

    releasePlay();
    await run;

    // And the prefetch really did overlap: chunk 2's synth was issued inside
    // chunk 1's playback window, not after it.
    expect(events.indexOf("speak#2")).toBeLessThan(events.indexOf("play#1:end"));
    expect(plays).toBeGreaterThan(1);
  });

  it("does not prefetch past the last chunk (depth stays exactly 1)", async () => {
    const text = longText();
    const expected = chunkForPlayback(text);
    expect(expected.length).toBeGreaterThan(2);
    const { deps, fetchTimeline, speak, play } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am(text)], null, false));
    await createReader(deps).read("a", "last");
    // Exactly one synth per chunk: the pipeline never runs ahead by more than
    // the single depth-1 slot, and never issues a phantom final chunk.
    expect(speak).toHaveBeenCalledTimes(expected.length);
    expect(play).toHaveBeenCalledTimes(expected.length);
    expect(speak.mock.calls.map((c) => c[0])).toEqual(expected);
  });
});

// ---------------------------------------------------------------------------
// Task C — small first chunk. The first word waits for the first synthesis, so
// only the FIRST chunk is capped smaller (FIRST_CHUNK_CHARS); every later chunk
// is already overlapped with the previous chunk's playback and keeps the
// SPEECH_CHUNK_LIMIT cap.
// ---------------------------------------------------------------------------
describe("small first chunk (Task C)", () => {
  const longNarration = "x".repeat(40_000); // > NARRATION_LIMIT, so truncation applies too

  it("caps the first spoken chunk at FIRST_CHUNK_CHARS and every chunk at SPEECH_CHUNK_LIMIT", async () => {
    const { deps, fetchTimeline, speak } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am(longNarration)], null, false));
    await createReader(deps).read("a", "last");
    const lens = speak.mock.calls.map((c: string[]) => c[0].length);
    expect(lens.length).toBeGreaterThan(1);
    expect(lens[0]).toBeLessThanOrEqual(FIRST_CHUNK_CHARS);
    for (const l of lens) expect(l).toBeLessThanOrEqual(SPEECH_CHUNK_LIMIT);
    // The later chunks really do use the full cap — otherwise the small first
    // chunk would have leaked into every chunk. (Unbroken text has no space to
    // cut at, so each later chunk hard-slices at exactly SPEECH_CHUNK_LIMIT.)
    expect(Math.max(...lens.slice(1))).toBe(SPEECH_CHUNK_LIMIT);
  });

  it("chunkForPlayback: first chunk is small, the rest are full-size, no text lost", () => {
    const text = Array.from({ length: 1500 }, (_, i) => "word" + i).join(" ");
    const chunks = chunkForPlayback(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0].length).toBeLessThanOrEqual(FIRST_CHUNK_CHARS);
    for (const c of chunks.slice(1)) expect(c.length).toBeLessThanOrEqual(SPEECH_CHUNK_LIMIT);
    // …and they really do use the full cap (the greedy cut trims to the last
    // space inside the window, hence "close to" rather than exactly 600).
    expect(Math.max(...chunks.slice(1).map((c) => c.length))).toBeGreaterThan(500);
    expect(chunks.join(" ").replace(/\s+/g, " ")).toBe(text.replace(/\s+/g, " "));
    // The default-capped splitter is unchanged (pinned in read.test.ts); the
    // playback variant differs only by the smaller first chunk.
    expect(chunks.length).toBeGreaterThan(chunkForSpeech(text).length);
  });

  it("chunkForPlayback: first chunk prefers a sentence boundary", () => {
    const head =
      "First sentence here with enough words to pass the threshold easily. " +
      "Second one follows with even more words reliably inside the window. " +
      "Third sentence lands well past the halfway mark of the first window! " +
      "Fourth sentence keeps going so the boundary sits deep in the window. " +
      "Fifth sentence pushes the final boundary well past the threshold! ";
    const text = head + Array.from({ length: 1500 }, (_, i) => "word" + i).join(" ");
    const chunks = chunkForPlayback(text);
    expect(chunks[0].length).toBeLessThanOrEqual(FIRST_CHUNK_CHARS);
    // Ends at a sentence boundary instead of mid-sentence.
    expect(chunks[0].endsWith("!") || chunks[0].endsWith(".")).toBe(true);
    expect(chunks.join(" ").replace(/\s+/g, " ")).toBe(text.replace(/\s+/g, " "));
  });

  it("narration shorter than the first-chunk cap stays a single chunk", async () => {
    const { deps, fetchTimeline, speak, play } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("a short reply")], null, false));
    await createReader(deps).read("a", "last");
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledWith("a short reply");
    expect(play).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Task C — abort semantics under the prefetch pipeline. A prefetch is work the
// serial loop never had to abandon, so these pin that abandoning it is inert:
// nothing stale is played, nothing stale is reported, and nothing escapes as
// an unhandled rejection.
// ---------------------------------------------------------------------------
describe("prefetch + abort semantics (Task C)", () => {
  const longText = () =>
    Array.from({ length: 900 }, (_, i) => "w" + String(i).padStart(4, "0")).join(" ");

  /** speak() that labels each call so play() can be matched to its chunk. */
  function labelledSpeak(speak: ReturnType<typeof vi.fn>, fail: { on: number; message?: string } | null = null) {
    let seq = 0;
    speak.mockImplementation(async () => {
      seq += 1;
      if (fail && seq === fail.on) return { success: false, message: fail.message };
      return { success: true, audioBase64: `A${seq}`, mimeType: "audio/wav" };
    });
    return () => seq;
  }

  it("a prefetched chunk from a stale generation is discarded, never played", async () => {
    const { deps, fetchTimeline, speak, play, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am(longText())], null, false));
    labelledSpeak(speak);
    let release!: () => void;
    play.mockImplementationOnce(() => new Promise<void>((res) => { release = res; }));
    const r = createReader(deps);
    const run = r.read("a", "last");
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect(speak).toHaveBeenCalledTimes(2); // chunk 2 already synthesized (prefetched)

    r.stop();
    release();
    await expect(run).resolves.toBeUndefined();

    expect(play).toHaveBeenCalledTimes(1);              // the prefetched audio never played
    expect(play.mock.calls[0][0]).toBe("A1");           // only chunk 1's audio
    expect(speak).toHaveBeenCalledTimes(2);             // no third speak after stop()
    expect(feedback).not.toHaveBeenCalled();            // a stale read asserts nothing
  });

  it("a second read invalidating a prefetch discards that prefetched audio", async () => {
    const { deps, fetchTimeline, speak, play, feedback } = makeDeps();
    fetchTimeline
      .mockResolvedValueOnce(page([am(longText())], null, false))
      .mockResolvedValueOnce(page([am("second read")], null, false));
    labelledSpeak(speak);
    let release!: () => void;
    play.mockImplementationOnce(() => new Promise<void>((res) => { release = res; }));
    const r = createReader(deps);
    const first = r.read("a", "last");
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect(speak).toHaveBeenCalledTimes(2);              // chunk 2 prefetched
    const second = r.read("b", "last");                 // new generation wins
    release();
    await first;

    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
    expect(speak).toHaveBeenCalledTimes(3);              // + the second read's only chunk
    // The stale read played only its own chunk 1 audio (A1); its prefetched
    // A2 was discarded, and the new read spoke as A3.
    expect(play.mock.calls[0][0]).toBe("A1");
    expect(play.mock.calls[1][0]).toBe("A3");
    await second;
    expect(feedback).not.toHaveBeenCalled();
  });

  it("speak failing on a prefetched chunk reports exactly once and never plays it", async () => {
    const { deps, fetchTimeline, speak, play, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am(longText())], null, false));
    labelledSpeak(speak, { on: 2, message: "piper missing" });
    let release!: () => void;
    let plays = 0;
    play.mockImplementation(() => {
      plays += 1;
      if (plays === 1) return new Promise<void>((res) => { release = res; });
      return Promise.resolve();
    });
    const r = createReader(deps);
    const run = r.read("a", "last");
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    release();
    await run;

    expect(feedback).toHaveBeenCalledTimes(1);
    expect(feedback).toHaveBeenCalledWith("a", "piper missing");
    expect(play).toHaveBeenCalledTimes(1); // the failed prefetch was never played
    expect(speak).toHaveBeenCalledTimes(2);
  });

  it("a prefetched speak that rejects is reported once, and the loop still stops", async () => {
    const { deps, fetchTimeline, speak, play, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am(longText())], null, false));
    let seq = 0;
    speak.mockImplementation(async () => {
      seq += 1;
      if (seq === 2) throw new Error("rpc transport died");
      return { success: true, audioBase64: `A${seq}`, mimeType: "audio/wav" };
    });
    let release!: () => void;
    let plays = 0;
    play.mockImplementation(() => {
      plays += 1;
      if (plays === 1) return new Promise<void>((res) => { release = res; });
      return Promise.resolve();
    });
    const r = createReader(deps);
    const run = r.read("a", "last");
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    release();
    await expect(run).resolves.toBeUndefined();

    expect(feedback).toHaveBeenCalledTimes(1);
    expect(String(feedback.mock.calls[0][1])).toContain("rpc transport died");
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("no unhandled rejection when a read is invalidated while a prefetch speak is pending", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on("unhandledRejection", onUnhandled);
    try {
      const { deps, fetchTimeline, speak, play, feedback } = makeDeps();
      fetchTimeline.mockResolvedValue(page([am(longText())], null, false));
      let rejectPrefetch!: (err: unknown) => void;
      let seq = 0;
      speak.mockImplementation(() => {
        seq += 1;
        if (seq === 1) return Promise.resolve({ success: true, audioBase64: "A1", mimeType: "audio/wav" });
        // Chunk 2's prefetch hangs until we decide to fail it.
        return new Promise((_res, rej) => { rejectPrefetch = rej; });
      });
      let release!: () => void;
      play.mockImplementationOnce(() => new Promise<void>((res) => { release = res; }));
      const r = createReader(deps);
      const run = r.read("a", "last");
      await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
      expect(speak).toHaveBeenCalledTimes(2);

      r.stop();
      release();                                       // loop resumes, drops the prefetch
      await expect(run).resolves.toBeUndefined();      // …and returns without awaiting it
      rejectPrefetch(new Error("abandoned prefetch"));  // …which only fails afterwards
      await new Promise((res) => setTimeout(res, 20)); // let the rejection be observed

      expect(unhandled).toEqual([]);
      expect(feedback).not.toHaveBeenCalled();
      expect(play).toHaveBeenCalledTimes(1);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("no unhandled rejection when play fails while a prefetch is still in flight", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on("unhandledRejection", onUnhandled);
    try {
      const { deps, fetchTimeline, speak, play, feedback } = makeDeps();
      fetchTimeline.mockResolvedValue(page([am(longText())], null, false));
      let rejectPrefetch!: (err: unknown) => void;
      let seq = 0;
      speak.mockImplementation(() => {
        seq += 1;
        if (seq === 1) return Promise.resolve({ success: true, audioBase64: "A1", mimeType: "audio/wav" });
        return new Promise((_res, rej) => { rejectPrefetch = rej; });
      });
      play.mockRejectedValue(new Error("denied")); // loop exits while chunk 2's synth hangs
      const r = createReader(deps);
      await expect(r.read("a", "last")).resolves.toBeUndefined();
      expect(feedback).toHaveBeenCalledTimes(1);
      expect(String(feedback.mock.calls[0][1])).toContain("Audio play failed");

      // The read is already finished; the abandoned prefetch fails now, with
      // nobody awaiting it. It must not become an unhandled rejection.
      rejectPrefetch(new Error("abandoned prefetch"));
      await new Promise((res) => setTimeout(res, 20));
      expect(unhandled).toEqual([]);
      expect(play).toHaveBeenCalledTimes(1);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});

// ---------------------------------------------------------------------------
// Task C — pinned read/speak interface: `ReadOptions.lengthScale` is forwarded
// to every synthesis (the contract clamps it server-side, so the client passes
// it through untouched) and is scoped to one read.
// ---------------------------------------------------------------------------
describe("ReadOptions.lengthScale pass-through (Task C)", () => {
  const longText = () =>
    Array.from({ length: 900 }, (_, i) => "w" + String(i).padStart(4, "0")).join(" ");

  it("forwards opts.lengthScale to every speak call — first chunk and prefetches alike", async () => {
    const { deps, fetchTimeline, speak } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am(longText())], null, false));
    await createReader(deps).read("a", "last", { lengthScale: 1.4 });
    expect(speak.mock.calls.length).toBeGreaterThan(1); // the scale reaches prefetches too
    for (const call of speak.mock.calls) expect(call[1]).toBe(1.4);
  });

  it("a read with no lengthScale issues the historical one-argument speak call", async () => {
    const { deps, fetchTimeline, speak } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am(longText())], null, false));
    await createReader(deps).read("a", "last");
    expect(speak.mock.calls.length).toBeGreaterThan(1);
    for (const call of speak.mock.calls) expect(call).toHaveLength(1);
  });

  it("lengthScale is per-read: a later read's call shape does not inherit the earlier scale", async () => {
    const { deps, fetchTimeline, speak } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("one chunk only")], null, false));
    const r = createReader(deps);
    await r.read("a", "last", { lengthScale: 0.5 });
    await r.read("b", "last");
    expect(speak.mock.calls).toEqual([["one chunk only", 0.5], ["one chunk only"]]);
  });
});

// ---------------------------------------------------------------------------
// Per-agent voice threading (supplemental). `voice` is OPAQUE to the client:
// it is forwarded untouched, never validated or defaulted here. The allowlist
// lives in the server contract (shared/contracts.shared.ts) and in
// voicePathFor() (server/piper_cli.ts), so a bogus name reaches the server and
// is rejected/ignored THERE. These tests pin the FORWARDING, not the policy.
describe("createReader voice forwarding (supplemental)", () => {
  it("forwards opts.voice as the third argument, with lengthScale undefined", async () => {
    const { deps, fetchTimeline, speak } = makeDeps();
    fetchTimeline.mockResolvedValue(page([um("q"), am("the answer")], 100, false));
    await createReader(deps).read("a", "last", { voice: "amy" });
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak.mock.calls[0][2]).toBe("amy");
    expect(speak.mock.calls[0][1]).toBeUndefined();
  });

  it("forwards voice alongside an explicit lengthScale", async () => {
    const { deps, fetchTimeline, speak } = makeDeps();
    fetchTimeline.mockResolvedValue(page([um("q"), am("the answer")], 100, false));
    await createReader(deps).read("a", "last", { voice: "amy", lengthScale: 1.2 });
    expect(speak.mock.calls[0][1]).toBe(1.2);
    expect(speak.mock.calls[0][2]).toBe("amy");
  });

  it("keeps the ONE-argument call shape when no voice and no rate are asked for", async () => {
    const { deps, fetchTimeline, speak } = makeDeps();
    fetchTimeline.mockResolvedValue(page([um("q"), am("the answer")], 100, false));
    await createReader(deps).read("a", "last");
    // Not just an undefined third arg: the argument LIST must stay length 1,
    // because that shape is part of the pinned contract.
    expect(speak.mock.calls[0]).toHaveLength(1);
  });

  it("omits the voice entirely when only a rate is given", async () => {
    const { deps, fetchTimeline, speak } = makeDeps();
    fetchTimeline.mockResolvedValue(page([um("q"), am("the answer")], 100, false));
    await createReader(deps).read("a", "last", { lengthScale: 0.9 });
    expect(speak.mock.calls[0]).toHaveLength(2);
    expect(speak.mock.calls[0][1]).toBe(0.9);
  });

  it("carries the voice on EVERY chunk, prefetched ones included", async () => {
    const { deps, fetchTimeline, speak, play } = makeDeps();
    // Long enough to chunk several times, so the depth-1 prefetch pipeline
    // synthesizes ahead of playback: every one of those calls must carry it.
    const long = "sentence number " + Array.from({ length: 400 }, (_, i) => i).join(" ");
    fetchTimeline.mockResolvedValue(page([um("q"), am(long)], 100, false));
    await createReader(deps).read("a", "last", { voice: "amy" });
    expect(speak.mock.calls.length).toBeGreaterThan(2); // genuinely multi-chunk
    for (const call of speak.mock.calls) {
      expect(call[2], "prefetched chunk lost the voice").toBe("amy");
    }
    expect(play).toHaveBeenCalled();
  });

  it("passes an unknown voice name through untouched (no client-side validation)", async () => {
    const { deps, fetchTimeline, speak } = makeDeps();
    fetchTimeline.mockResolvedValue(page([um("q"), am("the answer")], 100, false));
    await createReader(deps).read("a", "last", { voice: "not-a-real-voice" });
    // The client does not sanitize: rejecting here would duplicate the
    // server's allowlist and could disagree with it.
    expect(speak.mock.calls[0][2]).toBe("not-a-real-voice");
  });

  it("stops narrating when a Stop lands mid-read, without speaking a later chunk in another voice", async () => {
    const { deps, fetchTimeline, speak } = makeDeps();
    const long = "sentence number " + Array.from({ length: 400 }, (_, i) => i).join(" ");
    fetchTimeline.mockResolvedValue(page([um("q"), am(long)], 100, false));
    const r = createReader(deps);
    const run = r.read("a", "last", { voice: "amy" });
    await vi.waitFor(() => expect(speak.mock.calls.length).toBeGreaterThan(0));
    const atStop = speak.mock.calls.length;
    r.stop();
    await run;
    expect(speak.mock.calls.length).toBe(atStop);
    for (const call of speak.mock.calls) expect(call[2]).toBe("amy");
  });
});
