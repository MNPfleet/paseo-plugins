import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { latestOutputText, stripHarnessNoise, toolCallLine } from "./inspect";

/** No single message may consume more than this share of the budget. */
export const MAX_MESSAGE_CHARS = 1500;
/** Cap for the extracted last-question line in the advisor prompt. */
export const MAX_QUESTION_CHARS = 280;

export interface CondensedTranscript {
  /** Chronological (oldest first), newest last — fits condensedCharLimit. */
  text: string;
  lastQuestion: string;
}

/**
 * Budgeted transcript, newest-first collection then reversed to chronological.
 * Keeps user + assistant text and one line per tool call; reasoning, todos,
 * errors, plugin rows and compaction markers are dropped (noise for advice).
 */
export function condenseTranscript(
  timeline: readonly AgentTimelineItem[] | undefined | null,
  charLimit: number,
): CondensedTranscript {
  const latest = latestOutputText(timeline);
  const lastQuestion = extractLastQuestion(stripHarnessNoise(latest));
  if (!timeline || timeline.length === 0 || charLimit <= 0) {
    return { text: "", lastQuestion };
  }
  const keptNewestFirst: string[] = [];
  let used = 0;
  for (let i = timeline.length - 1; i >= 0; i--) {
    const item = timeline[i];
    let line: string | null = null;
    if (item.type === "user_message") {
      line = `User: ${stripHarnessNoise(item.text)}`;
    } else if (item.type === "assistant_message") {
      line = `Assistant: ${stripHarnessNoise(item.text)}`;
    } else if (item.type === "tool_call") {
      line = toolCallLine(item);
    } else {
      continue;
    }
    if (line.length > MAX_MESSAGE_CHARS) {
      line = line.slice(0, MAX_MESSAGE_CHARS) + " …[truncated]";
    }
    if (used + line.length > charLimit) break;
    keptNewestFirst.push(line);
    used += line.length;
  }
  keptNewestFirst.reverse();
  return { text: keptNewestFirst.join("\n"), lastQuestion };
}

/** Last `?`-terminated sentence, else the tail of the latest text. */
export function extractLastQuestion(latestText: string): string {
  const t = latestText.trim();
  if (t === "") return "";
  const sentences = t.match(/[^.!?\n]+[.!?]+/g);
  if (sentences) {
    for (let i = sentences.length - 1; i >= 0; i--) {
      const s = sentences[i].trim();
      if (s.endsWith("?")) return clip(s, MAX_QUESTION_CHARS);
    }
  } else if (t.endsWith("?")) {
    return clip(t, MAX_QUESTION_CHARS);
  }
  return clip(t.slice(-MAX_QUESTION_CHARS), MAX_QUESTION_CHARS);
}

function clip(s: string, max: number): string {
  return s.length <= max ? s : "…" + s.slice(-(max - 1));
}

const ADVISOR_PROMPT_TEMPLATE = (
  advisorTitle: string,
  primaryTitle: string,
  condensed: string,
  lastQuestion: string,
) =>
  `You are ${advisorTitle}, drafting the user's next message to ${primaryTitle}.\n` +
  `Conversation (newest last):\n${condensed}\n` +
  `${primaryTitle}'s last message asked: "${lastQuestion}".\n` +
  `Write the user's reply in one or two sentences, first person, ready to send as-is. ` +
  `Do not describe what to do and do not address the user — write the message itself. ` +
  `Do not act, do not call tools.`;

/** Full prompt sent to the advisor agent (live path). */
export function buildAdvisorPrompt(args: {
  advisorTitle: string;
  primaryTitle: string;
  condensed: CondensedTranscript;
}): string {
  return ADVISOR_PROMPT_TEMPLATE(
    args.advisorTitle,
    args.primaryTitle,
    args.condensed.text,
    args.condensed.lastQuestion,
  );
}
