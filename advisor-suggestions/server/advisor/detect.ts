import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { countExchanges, latestOutputText } from "./inspect";

export type TriggerMode = "question-only" | "every-turn";

export interface DetectorInput {
  agentId: string;
  parentAgentId: string | null;
  outcomeKind: string;
  timeline: readonly AgentTimelineItem[];
  /** True when a `question`-kind permission is pending on this agent. */
  pendingQuestion: boolean;
}

export interface DetectorConfig {
  /** Every agent ID listed as an advisor in any enabled pair. Advisor role wins. */
  advisorIds: readonly string[];
  triggerMode: TriggerMode;
  /** Completed user+agent exchanges required. Default 2 (original plugin rule). */
  minExchanges?: number;
}

export type DetectorDecision =
  | { trigger: true; latestText: string }
  | { trigger: false; reason: string };

/**
 * Question/decision test on the latest primary text.
 * - ends with `?` (after trimming trailing whitespace/quotes), or
 * - matches a decision-verb pattern (spec §3.2, plus inflections: the bare
 *   stems `decid`/`approv` with a trailing \b could never match
 *   "decide"/"approve", so inflections are explicit), or
 * - the caller reports a pending `question` permission.
 */
const QUESTION_RE =
  /\b(should|decid(?:e|ed|ing)?|choose|approv(?:e|ed|ing|al)?|merge|ship|proceed|which|what do you think|do you want|shall|can you confirm)\b/i;

export function isQuestionLike(text: string): boolean {
  const t = text.trim().replace(/["'”’\s]+$/, "");
  if (t.endsWith("?")) return true;
  return QUESTION_RE.test(text);
}

export function shouldTriggerAdvisor(
  input: DetectorInput,
  config: DetectorConfig,
): DetectorDecision {
  if (input.outcomeKind !== "completed") {
    return { trigger: false, reason: `outcome=${input.outcomeKind}` };
  }
  if (config.advisorIds.includes(input.agentId)) {
    return { trigger: false, reason: "agent-is-advisor" };
  }
  if (input.parentAgentId != null) {
    return { trigger: false, reason: "subagent" };
  }
  const minExchanges = config.minExchanges ?? 2;
  const exchanges = countExchanges(input.timeline);
  if (exchanges < minExchanges) {
    return { trigger: false, reason: `exchanges=${exchanges}<${minExchanges}` };
  }
  const latestText = latestOutputText(input.timeline);
  if (config.triggerMode === "every-turn") {
    return { trigger: true, latestText };
  }
  if (input.pendingQuestion) {
    return { trigger: true, latestText };
  }
  if (!isQuestionLike(latestText)) {
    return { trigger: false, reason: "not-a-question" };
  }
  return { trigger: true, latestText };
}
