/**
 * The one filter that decides what a session actually says out loud.
 *
 * It lives in its own leaf module because BOTH engines need it and one of them
 * imports the other: read.ts imports createFollowController from follow.ts at
 * runtime, so a follow.ts -> read.ts import for a live function would be a real
 * module cycle. read.ts re-exports the public names, so existing importers are
 * unaffected.
 *
 * The invariant this file exists to protect: a live follow and a manual read
 * must narrate the SAME text from the same message. Before this module the two
 * paths had drifted -- manual reads filtered, follow spoke memory notes and
 * system reminders aloud -- because the filter lived inside one caller.
 */

export const SKIPPED_PREFIXES = [
  "remember:",
  "remember that",
  "remember this",
  "memory:",
  "memory updated",
  "note to self",
  "compaction",
  "<memory",
  "<system",
];

export const SKIPPED_CONTAINS = [
  "dcp-system-reminder",
  "openviking-context",
  "compressed block context",
  "evaluate the conversation for compressible",
  "keep active context uncompressed",
  "available-memories",
  "available-skills",
];

/** Fenced system blocks with contents (unterminated included): stripped, and a
 * message is only fully skipped when nothing narratable survives outside. */
const FENCED_BLOCKS =
  /<(dcp-system-reminder|openviking-context)\b[\s\S]*?(?:<\/\1>|$)/gi;

export function isSkippedNote(text: string): boolean {
  const t = text.trimStart().toLowerCase();
  if (SKIPPED_PREFIXES.some((p) => t.startsWith(p))) return true;
  const full = text.toLowerCase();
  return SKIPPED_CONTAINS.some((p) => full.includes(p));
}

export function stripScaffolding(text: string): string {
  const unfenced = text.replace(
    new RegExp(FENCED_BLOCKS.source, FENCED_BLOCKS.flags),
    "\n",
  );
  const lines = unfenced.split("\n");
  const kept = lines.filter((line) => {
    const lower = line.toLowerCase();
    return !SKIPPED_CONTAINS.some((p) => lower.includes(p));
  });
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function narratableText(text: string): string {
  const t = text.trimStart().toLowerCase();
  if (SKIPPED_PREFIXES.some((p) => t.startsWith(p))) return "";
  return stripScaffolding(text);
}
