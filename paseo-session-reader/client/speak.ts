/**
 * One place where an optional synthesis argument becomes a call.
 *
 * Both the reader (`read.ts`) and the follow engine (`follow.ts`) forward a
 * speech rate and a voice name to the same `speak` dep. Keeping the
 * "omit what the caller did not set" rule here is what makes it enforceable:
 * the one-argument call shape is part of the pinned contract, so a voice must
 * never be passed as a positional `undefined` when no rate was requested.
 *
 * This module deliberately imports nothing at runtime — `read.ts` already
 * depends on `follow.ts`, so a back-edge from follow to read would be a genuine
 * module cycle in the client bundle.
 */
import type { SpeakResult } from "./read";

/** The structural slice of the reader deps this module needs. */
export interface SpeakFn {
  speak(text: string, lengthScale?: number, voice?: string): Promise<SpeakResult>;
}

/**
 * Issue one synthesis. Trailing arguments are omitted entirely when unset:
 * no args -> `speak(text)`; rate only -> `speak(text, rate)`; voice present ->
 * `speak(text, rate, voice)`.
 */
export function speakWith(
  deps: SpeakFn,
  text: string,
  lengthScale?: number,
  voice?: string,
): Promise<SpeakResult> {
  if (lengthScale === undefined && voice === undefined) return deps.speak(text);
  if (voice === undefined) return deps.speak(text, lengthScale);
  return deps.speak(text, lengthScale, voice);
}