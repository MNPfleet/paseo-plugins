import { describe, expect, it } from "vitest";
import { chunkForSpeech, countNarratable, extractNarrative, isSkippedNote, truncateNarration, type TimelineEntry } from "../client/read";

const msg = (type: string, text?: string): TimelineEntry => ({ item: { type, text } });
const u = (t: string) => msg("user_message", t);
const a = (t: string) => msg("assistant_message", t);

describe("extractNarrative", () => {
  const chron = [u("one"), a("reply one"), u("two"), a("reply two")];
  it("last: returns the newest assistant message", () => {
    expect(extractNarrative(chron, "last")).toBe("reply two");
  });
  it("last: empty string when no assistant message", () => {
    expect(extractNarrative([u("only")], "last")).toBe("");
  });
  it("all: labels messages chronologically, skips non-narratable types", () => {
    const entries = [u("q1"), a("a1"), msg("reasoning", "hidden"), msg("tool_call"), u("q2"), a("a2")];
    expect(extractNarrative(entries, "all")).toBe(
      "You: q1\nAssistant: a1\nYou: q2\nAssistant: a2",
    );
  });
  it("all: empty when nothing narratable", () => {
    expect(extractNarrative([msg("todo", "x")], "all")).toBe("");
  });
  it("last: skips memory notes, falls back to the previous real reply", () => {
    expect(extractNarrative([a("real answer"), a("Remember: user likes tea")], "last")).toBe("real answer");
  });
  it("all: skips leaked system scaffolding", () => {
    const entries = [
      a("real answer"),
      a("<dcp-system-reminder>do not compress</dcp-system-reminder>"),
      u("thanks"),
    ];
    expect(extractNarrative(entries, "all")).toBe("Assistant: real answer\nYou: thanks");
  });
  it("last: strips scaffolding lines but keeps the real reply", () => {
    const entries = [
      a("previous reply"),
      a("Here is the fix.\nEvaluate the conversation for compressible ranges.\nIt is deployed."),
    ];
    expect(extractNarrative(entries, "last")).toBe("Here is the fix.\nIt is deployed.");
  });
  it("lastN: returns the N most recent messages, chronological, labeled like all", () => {
    const entries = [u("one"), a("reply one"), u("two"), a("reply two"), u("three")];
    expect(extractNarrative(entries, { lastN: 2 })).toBe("Assistant: reply two\nYou: three");
    expect(extractNarrative(entries, { lastN: 9 })).toBe(
      "You: one\nAssistant: reply one\nYou: two\nAssistant: reply two\nYou: three",
    );
  });
  it("lastN: skips non-narratable types without consuming the count", () => {
    const entries = [a("old"), msg("reasoning", "hidden"), msg("tool_call"), u("q"), a("new")];
    expect(extractNarrative(entries, { lastN: 2 })).toBe("You: q\nAssistant: new");
  });
  it("lastN: clamps to at least one and stays empty when nothing narratable", () => {
    expect(extractNarrative([u("q"), a("a")], { lastN: 0 })).toBe("Assistant: a");
    expect(extractNarrative([msg("todo", "x")], { lastN: 3 })).toBe("");
  });
});

describe("countNarratable", () => {
  it("counts what the all/lastN paths would narrate, nothing else", () => {
    expect(countNarratable([u("q"), a("a1"), msg("reasoning", "x"), a(""), a("Remember: this")])).toBe(2);
    expect(countNarratable([])).toBe(0);
  });
});

describe("fenced blocks are stripped, human text survives", () => {
  it("strips a reminder block embedded in a real reply", () => {
    const entries = [
      a("previous reply"),
      a(
        "Here is the fix.\n<dcp-system-reminder>\nEvaluate the conversation.\n</dcp-system-reminder>\nIt is deployed.",
      ),
    ];
    // Block removed, paragraph break kept (speech collapses it anyway).
    expect(extractNarrative(entries, "last")).toBe("Here is the fix.\n\nIt is deployed.");
  });
  it("skips a message that is only a fenced block", () => {
    const entries = [
      a("previous reply"),
      a("<dcp-system-reminder>\nEvaluate the conversation.\n</dcp-system-reminder>"),
    ];
    expect(extractNarrative(entries, "last")).toBe("previous reply");
  });
});

describe("isSkippedNote", () => {
  it("matches memory prefixes case-insensitively", () => {
    expect(isSkippedNote("Remember this: x")).toBe(true);
    expect(isSkippedNote("  <memory>dump")).toBe(true);
    expect(isSkippedNote("Compaction summary: ...")).toBe(true);
    expect(isSkippedNote("Just a normal reply")).toBe(false);
  });
  it("matches scaffolding substrings anywhere", () => {
    expect(isSkippedNote("x <dcp-system-reminder> y")).toBe(true);
    expect(isSkippedNote("see available-memories below")).toBe(true);
    expect(isSkippedNote("hello there")).toBe(false);
  });
});

describe("truncateNarration", () => {
  it("flags truncation at 30000", () => {
    const r = truncateNarration("x".repeat(30001));
    expect(r.truncated).toBe(true);
    expect(r.text.length).toBe(30000);
    expect(truncateNarration("x".repeat(30000)).truncated).toBe(false);
  });
});

describe("chunkForSpeech", () => {
  it("splits long text at whitespace, every chunk <= 600", () => {
    const text = Array.from({ length: 1500 }, (_, i) => "word" + i).join(" ");
    const chunks = chunkForSpeech(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(600);
    expect(chunks.join(" ").replace(/\s+/g, " ")).toBe(text.replace(/\s+/g, " "));
  });
  it("short text is a single chunk", () => {
    expect(chunkForSpeech("hello world")).toEqual(["hello world"]);
  });
  it("hard-splits when no whitespace boundary fits", () => {
    const chunks = chunkForSpeech("z".repeat(4000));
    expect(chunks.length).toBe(7);
    expect(chunks[0].length).toBe(600);
    expect(chunks[6].length).toBe(400);
  });
});
