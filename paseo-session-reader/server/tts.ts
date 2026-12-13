import {
  cliSynthesize,
  DEFAULT_LENGTH_SCALE,
  getPiperService,
  setActiveVoice,
  type PiperService,
  type RunFn,
} from "./piper_service";

export type { RunFn } from "./piper_service";

export const MAX_CHARS = 3600;

/** Clamp an incoming length scale into the safe spoken-rate band. */
export function clampLengthScale(value?: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_LENGTH_SCALE;
  return Math.min(1.5, Math.max(0.5, value));
}

/**
 * Strip markdown-ish chars, collapse whitespace, hard cap at 3600 chars.
 * Shared by every synthesis path below, so what is spoken never drifts.
 */
export function sanitize(text: string): string {
  return (text ?? "")
    .replace(/[#*_`>\-\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .slice(0, MAX_CHARS);
}

/** Sample rate piper writes (en_US-lessac-medium.onnx is 22050 Hz mono). */
const WAV_SAMPLE_RATE = 22050;
/** Fade-in length. Long enough for a player's buffer to ramp, short enough to be inaudible as delay. */
export const FADE_IN_MS = 15;

/** Per-sample level that marks the start of speech (int16 units, ~-42 dBFS). */
const ONSET_THRESHOLD = 250;
/** How far into the chunk to hunt for that onset (ms). Beyond this we assume silence. */
const ONSET_SEARCH_MS = 250;

/**
 * Apply a raised-cosine fade-in to a 16-bit PCM mono WAV buffer.
 *
 * Piper's output begins with ~52-61ms of digital silence and then a FULL-SCALE
 * transient (measured: peak 32767/32767 within 100ms). Players need tens of
 * milliseconds to spin up their buffer, so that abrupt onset clipped the first
 * phoneme.
 *
 * The ramp is anchored ON THE ONSET, not at byte 0: a 15ms ramp starting at the
 * first sample would scale silence and leave the transient exactly as abrupt
 * (verified: speech starts at 61ms, well past a 15ms window). So we find the
 * first sample above ONSET_THRESHOLD within ONSET_SEARCH_MS and ramp from there.
 *
 * The leading silence is left intact — trimming it would risk cutting an
 * initial breath, and silence before speech is not what clips. Only the N
 * samples from the onset onward are touched; the RIFF header stays
 * byte-identical, the caller's buffer is never mutated, and anything that is not
 * a parseable 16-bit PCM WAV is returned unchanged — audio may be softened,
 * never corrupted.
 */
export function applyFadeIn(wav: Buffer, fadeInMs: number = FADE_IN_MS): Buffer {
  // Locate the chunks rather than assuming a 44-byte header.
  if (wav.length < 44 || wav.toString("ascii", 0, 4) !== "RIFF") return wav;
  const fmtIdx = wav.indexOf("fmt ", 12, "ascii");
  const dataIdx = wav.indexOf("data", 12, "ascii");
  if (fmtIdx < 0 || dataIdx < 0) return wav;
  // fmt chunk body starts 8 bytes in (FourCC + uint32 size); bits-per-sample is
  // the last uint16 of that body. Anything but 16-bit is left untouched.
  const bitsPerSample = wav.readUInt16LE(fmtIdx + 22);
  if (bitsPerSample !== 16) return wav;

  const dataStart = dataIdx + 8;
  const total = Math.floor((wav.length - dataStart) / 2);
  if (total <= 0) return wav;

  // Find the onset: first sample whose magnitude clears the threshold, searched
  // only near the head so a late quiet passage cannot move the ramp.
  const searchEnd = Math.min(
    total,
    Math.round((ONSET_SEARCH_MS / 1000) * WAV_SAMPLE_RATE),
  );
  let onset = -1;
  for (let i = 0; i < searchEnd; i++) {
    if (Math.abs(wav.readInt16LE(dataStart + i * 2)) >= ONSET_THRESHOLD) {
      onset = i;
      break;
    }
  }
  if (onset < 0) return wav; // silent chunk: nothing to soften

  const rampLen = Math.min(
    Math.round((fadeInMs / 1000) * WAV_SAMPLE_RATE),
    total - onset,
  );
  if (rampLen < 2) return wav;

  const out = Buffer.from(wav); // copy: callers' buffers are never mutated
  for (let i = 0; i < rampLen; i++) {
    // Raised cosine: 0 at the onset, 1 at the end, zero-derivative at both ends
    // so no click is introduced at either boundary.
    const gain = 0.5 * (1 - Math.cos((Math.PI * i) / (rampLen - 1)));
    const offset = dataStart + (onset + i) * 2;
    out.writeInt16LE(Math.round(out.readInt16LE(offset) * gain), offset);
  }
  return out;
}

/** Sanitize, rejecting empty input the same way on every path. */
function cleanOrThrow(text: string): string {
  const sanitized = sanitize(text);
  if (!sanitized.trim()) throw new Error("empty text");
  return sanitized;
}

/** Soften the onset transient of a synthesis result without changing its shape. */
function withFadeIn(r: { audioBase64: string; mimeType: "audio/wav" }): {
  audioBase64: string;
  mimeType: "audio/wav";
} {
  const wav = applyFadeIn(Buffer.from(r.audioBase64, "base64"));
  return { audioBase64: wav.toString("base64"), mimeType: r.mimeType };
}

/**
 * Synthesize speech for `text` with the local piper TTS engine.
 *
 * Routes through the warm piper worker (one voice load amortized across
 * chunks) and falls back to the one-shot CLI inside the service if the worker
 * cannot start. Passing an explicit `run` forces the CLI path with that runner,
 * which is how tests pin the exact command. Rejects (never returns a partial
 * result) so callers decide how to surface failures -- unchanged semantics.
 */
export async function synthesize(
  text: string,
  run?: RunFn,
  service?: PiperService,
): Promise<{ audioBase64: string; mimeType: "audio/wav" }> {
  const sanitized = cleanOrThrow(text);

  if (run) {
    // Explicit runner: the pinned CLI path, exactly as before.
    return withFadeIn(await cliSynthesize(sanitized, DEFAULT_LENGTH_SCALE, run));
  }

  const svc = service ?? getPiperService();
  return withFadeIn(await svc.synthesize(sanitized));
}

/** As `synthesize`, but honours a per-request length scale (clamped). */
export async function synthesizeWithScale(
  text: string,
  lengthScale?: number,
  service?: PiperService,
  voice?: unknown,
): Promise<{ audioBase64: string; mimeType: "audio/wav" }> {
  const sanitized = cleanOrThrow(text);

  // Voice switch drops the old worker; the synth below respawns warm.
  if (voice !== undefined) setActiveVoice(voice);
  const svc = service ?? getPiperService();
  return withFadeIn(await svc.synthesize(sanitized, clampLengthScale(lengthScale)));
}
