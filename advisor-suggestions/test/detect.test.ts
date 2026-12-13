import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import {
  isQuestionLike,
  shouldTriggerAdvisor,
} from "../server/advisor/detect";

const user = (text: string): AgentTimelineItem => ({
  type: "user_message",
  text,
});
const assistant = (text: string): AgentTimelineItem => ({
  type: "assistant_message",
  text,
});

const twoExchanges: AgentTimelineItem[] = [
  user("hello"),
  assistant("hi, how can I help?"),
  user("review this diff"),
  assistant("Looks good overall."),
];

describe("isQuestionLike", () => {
  it("matches trailing question mark", () => {
    assert.equal(isQuestionLike("Should I merge now?"), true);
  });
  it("matches trailing quote after question mark", () => {
    assert.equal(isQuestionLike('He asked "should I merge?"'), true);
  });
  it("matches decision verbs without question mark", () => {
    assert.equal(
      isQuestionLike("You should decide whether to ship today."),
      true,
    );
    assert.equal(isQuestionLike("Please approve the deploy."), true);
    assert.equal(isQuestionLike("What do you think about plan B"), true);
  });
  it("matches approve/decision inflections (bare stems never match)", () => {
    assert.equal(isQuestionLike("We need approval before Friday."), true);
    assert.equal(isQuestionLike("Have you decided on the plan?"), true);
  });
  it("rejects plain statements", () => {
    assert.equal(isQuestionLike("Done. Merged the PR."), false);
    assert.equal(isQuestionLike(""), false);
  });
});

describe("shouldTriggerAdvisor", () => {
  const base = {
    agentId: "alice",
    parentAgentId: null,
    outcomeKind: "completed",
    timeline: twoExchanges,
    pendingQuestion: false,
  };
  const cfg = { advisorIds: ["paul"], triggerMode: "question-only" as const };

  it("skips non-completed outcomes", () => {
    for (const kind of ["failed", "canceled"]) {
      const d = shouldTriggerAdvisor({ ...base, outcomeKind: kind }, cfg);
      assert.equal(d.trigger, false);
    }
  });
  it("skips advisor agents (loop-guard: advisor role wins)", () => {
    const d = shouldTriggerAdvisor(
      { ...base, agentId: "paul" },
      cfg,
    );
    assert.equal(d.trigger, false);
    assert.equal(
      (d as { reason: string }).reason,
      "agent-is-advisor",
    );
  });
  it("skips subagents", () => {
    const d = shouldTriggerAdvisor(
      { ...base, parentAgentId: "parent-1" },
      cfg,
    );
    assert.equal(d.trigger, false);
  });
  it("skips first exchange (needs >= 2)", () => {
    const d = shouldTriggerAdvisor(
      { ...base, timeline: [user("hi"), assistant("Should I proceed?")] },
      cfg,
    );
    assert.equal(d.trigger, false);
  });
  it("triggers on question text", () => {
    const d = shouldTriggerAdvisor(
      {
        ...base,
        timeline: [...twoExchanges, user("ok"), assistant("Should I merge now?")],
      },
      cfg,
    );
    assert.equal(d.trigger, true);
  });
  it("does not trigger on statements in question-only mode", () => {
    const d = shouldTriggerAdvisor(base, cfg);
    assert.equal(d.trigger, false);
  });
  it("triggers on pending question permission without question mark", () => {
    const d = shouldTriggerAdvisor(
      { ...base, pendingQuestion: true },
      cfg,
    );
    assert.equal(d.trigger, true);
  });
  it("every-turn mode triggers on statements", () => {
    const d = shouldTriggerAdvisor(base, {
      ...cfg,
      triggerMode: "every-turn",
    });
    assert.equal(d.trigger, true);
  });
});
