import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import {
  MAX_MESSAGE_CHARS,
  buildAdvisorPrompt,
  condenseTranscript,
  extractLastQuestion,
} from "../server/advisor/condense";

const user = (text: string): AgentTimelineItem => ({
  type: "user_message",
  text,
});
const assistant = (text: string): AgentTimelineItem => ({
  type: "assistant_message",
  text,
});
const tool = (name: string, status: "completed" | "failed" = "completed"): AgentTimelineItem => ({
  type: "tool_call",
  callId: `call-${name}`,
  name,
  status,
  error: null,
  detail: { type: "read", filePath: "/tmp/x" },
});

describe("condenseTranscript", () => {
  it("keeps user + assistant text in chronological order", () => {
    const { text } = condenseTranscript(
      [user("hello"), assistant("hi there"), user("ship it?"), assistant("Should I merge now?")],
      6000,
    );
    assert.match(text, /^User: hello\nAssistant: hi there\nUser: ship it\?\nAssistant: Should I merge now\?$/);
  });

  it("collapses each tool call to one line", () => {
    const { text } = condenseTranscript([user("a"), tool("read"), assistant("b")], 6000);
    assert.ok(text.includes("• read: completed"));
    assert.ok(!text.includes("filePath"));
  });

  it("truncates to the char limit, newest first", () => {
    const big = "x".repeat(2000); // clipped to MAX_MESSAGE_CHARS each
    const timeline = [
      user("oldest-marker"),
      assistant(big),
      assistant(big),
      assistant(big),
      assistant(big),
      user("q?"),
      assistant("Should I proceed?"),
    ];
    const { text } = condenseTranscript(timeline, 6000);
    assert.ok(text.length <= 6000);
    // Newest content survives; oldest is dropped first.
    assert.ok(text.includes("Should I proceed?"));
    assert.ok(!text.includes("oldest-marker"));
  });

  it("clips a single oversized message instead of dropping the budget", () => {
    const huge = "y".repeat(MAX_MESSAGE_CHARS + 500);
    const { text } = condenseTranscript([user("keep me"), assistant(huge)], 6000);
    assert.ok(text.includes("keep me"));
    assert.ok(text.includes("[truncated]"));
    assert.ok(text.length < huge.length);
  });

  it("drops noise rows (reasoning, error, plugin, compaction)", () => {
    const timeline: AgentTimelineItem[] = [
      user("a"),
      { type: "reasoning", text: "hmm" },
      { type: "error", message: "boom" },
      assistant("Should I merge?"),
    ];
    const { text } = condenseTranscript(timeline, 6000);
    assert.ok(!text.includes("hmm"));
    assert.ok(!text.includes("boom"));
    assert.ok(text.includes("Should I merge?"));
  });

  it("returns empty text for empty timeline but still extracts a question", () => {
    const { text, lastQuestion } = condenseTranscript([], 6000);
    assert.equal(text, "");
    assert.equal(lastQuestion, "");
  });

  it("strips harness noise from lines and the extracted question", () => {
    const noisy =
      'Should we ship? <dcp-system-reminder>keep @b1@ blocks @1209@</dcp-system-reminder>';
    const { text, lastQuestion } = condenseTranscript(
      [user("hi"), assistant(noisy)],
      6000,
    );
    assert.ok(!text.includes("dcp-system-reminder"));
    assert.ok(!text.includes("@b1@"));
    assert.ok(!text.includes("@1209@"));
    assert.ok(lastQuestion.includes("Should we ship?"));
    assert.ok(!lastQuestion.includes("dcp-system-reminder"));
  });
});

describe("extractLastQuestion", () => {
  it("returns the last ?-terminated sentence", () => {
    assert.equal(
      extractLastQuestion("CI is green. Should I merge now? Let me know."),
      "Should I merge now?",
    );
  });

  it("falls back to the tail when there is no question", () => {
    assert.equal(extractLastQuestion("Done. Merged the PR."), "Done. Merged the PR.");
  });

  it("returns empty string for blank input", () => {
    assert.equal(extractLastQuestion("   "), "");
  });
});

describe("buildAdvisorPrompt", () => {
  it("names advisor, primary, conversation and last question", () => {
    const prompt = buildAdvisorPrompt({
      advisorTitle: "Paul",
      primaryTitle: "Alice",
      condensed: { text: "User: hi\nAssistant: Should I merge?", lastQuestion: "Should I merge?" },
    });
    assert.ok(prompt.includes("Paul"));
    assert.ok(prompt.includes("Alice"));
    assert.ok(prompt.includes("User: hi"));
    assert.ok(prompt.includes('"Should I merge?"'));
    assert.ok(prompt.includes("Do not act, do not call tools"));
    assert.ok(prompt.includes("ready to send as-is"));
    assert.ok(!prompt.includes("Start with the recommendation"));
  });

  it("asks for the message itself, not meta-advice", () => {
    const prompt = buildAdvisorPrompt({
      advisorTitle: "Paul",
      primaryTitle: "Alice",
      condensed: { text: "User: hi", lastQuestion: "hi" },
    });
    assert.ok(prompt.includes("first person"));
    assert.ok(prompt.includes("write the message itself"));
  });
});
