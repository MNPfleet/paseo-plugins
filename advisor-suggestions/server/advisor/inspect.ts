import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";

/**
 * Latest primary output text, newest-first scan.
 * Same pattern as plugin-examples/lifecycle-actions/server/inspect.ts:
 * prefer the newest assistant_message with non-blank text; fall back to
 * reasoning text so a question hidden in reasoning still triggers.
 */
export function latestOutputText(
  timeline: readonly AgentTimelineItem[] | undefined | null,
): string {
  if (!timeline) return "";
  for (let i = timeline.length - 1; i >= 0; i--) {
    const item = timeline[i];
    if (item.type === "assistant_message" && item.text.trim() !== "") {
      return item.text;
    }
  }
  for (let i = timeline.length - 1; i >= 0; i--) {
    const item = timeline[i];
    if (item.type === "reasoning" && item.text.trim() !== "") {
      return item.text;
    }
  }
  return "";
}

/** Count user/assistant exchanges: min(user messages, assistant messages). */
export function countExchanges(
  timeline: readonly AgentTimelineItem[] | undefined | null,
): number {
  if (!timeline) return 0;
  let users = 0;
  let assistants = 0;
  for (const item of timeline) {
    if (item.type === "user_message") users++;
    else if (item.type === "assistant_message") assistants++;
  }
  return Math.min(users, assistants);
}

/** One compact line per tool call, for the condenser budget. */
export function toolCallLine(
  item: Extract<AgentTimelineItem, { type: "tool_call" }>,
): string {
  return `• ${item.name}: ${item.status}`;
}

/** Question-card text for the advisor prompt (title + description). */
export function permissionQuestionText(
  title: string | undefined,
  description: string | undefined,
): string {
  return [title, description]
    .filter((s): s is string => !!s && s.trim() !== "")
    .map((s) => stripHarnessNoise(s))
    .filter((s) => s !== "")
    .join(" — ");
}

/**
 * Strip harness/machine protocol that sometimes leaks into message text
 * (and would otherwise end up quoted on the advisor card or sent to the
 * advisor as if it were conversation):
 * - `<dcp-system-reminder>…</dcp-system-reminder>` blocks (or orphan closers)
 * - compression/message tokens like `@b1@`, `@1209@`
 * Everything else passes through untouched.
 */
export function stripHarnessNoise(text: string): string {
  return text
    .replace(/<dcp-system-reminder>[\s\S]*?(<\/dcp-system-reminder>|$)/g, " ")
    .replace(/<\/dcp-system-reminder>/g, " ")
    .replace(/@(b\d+|\d+)@/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
