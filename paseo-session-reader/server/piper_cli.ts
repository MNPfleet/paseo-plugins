import { exec } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execAsync = promisify(exec);

/**
 * One-shot piper invocation: spawn the binary, synthesize, return the WAV.
 *
 * This is the fallback the warm worker degrades to, so the plugin is never
 * slower or less capable than it was before the worker existed. Split out of
 * piper_service.ts so that module is only the warm-worker supervisor and this
 * one owns "how do we shell out to piper".
 */

// Pinned by plan (global constraints) -- identical to the pre-existing CLI path.
export const PIPER_BIN = "/home/x/.local/bin/piper";
/** The two user-picked voices (allowlist — the server never takes a raw path). */
export const VOICES = {
  norman: "en_US-norman-medium.onnx",
  amy: "en_US-amy-medium.onnx",
} as const;
export type VoiceName = keyof typeof VOICES;
export const DEFAULT_VOICE: VoiceName = "norman";
export function isVoiceName(value: unknown): value is VoiceName {
  return value === "norman" || value === "amy";
}
export function voicePathFor(name: unknown): string {
  const file = VOICES[isVoiceName(name) ? name : DEFAULT_VOICE];
  return path.join(os.homedir(), ".piper-voices", file);
}
export const PIPER_VOICE = voicePathFor(DEFAULT_VOICE);
export const DEFAULT_LENGTH_SCALE = 0.8;
/** Shell timeout for a one-shot run, and the warm service's default request timeout. */
export const EXEC_TIMEOUT_MS = 25_000;

export type RunFn = (cmd: string, opts: { timeout: number }) => Promise<{ stdout: string }>;

const defaultRun: RunFn = (cmd, opts) => execAsync(cmd, opts);

export interface PiperResult {
  audioBase64: string;
  mimeType: "audio/wav";
  durationMs: number;
}

/** Decode a WAV's audio duration in ms; null when the header is unusable. */
export function wavDurationMs(wav: Buffer): number | null {
  if (wav.length < 12) return null;
  if (wav.subarray(0, 4).toString("ascii") !== "RIFF") return null;
  if (wav.subarray(8, 12).toString("ascii") !== "WAVE") return null;
  try {
    // Walk the chunk list rather than assuming a 44-byte canonical header.
    let off = 12;
    let byteRate = 0;
    let dataLen = 0;
    while (off + 8 <= wav.length) {
      const id = wav.subarray(off, off + 4).toString("ascii");
      const size = wav.readUInt32LE(off + 4);
      if (id === "fmt " && off + 8 + 2 <= wav.length) byteRate = wav.readUInt32LE(off + 8 + 4);
      else if (id === "data") {
        dataLen = size;
        break;
      }
      off += 8 + size + (size % 2);
    }
    if (!byteRate || !dataLen) return null;
    return Math.round((dataLen / byteRate) * 1000);
  } catch {
    return null;
  }
}

/**
 * One-shot CLI synthesis -- the exact pre-existing behaviour, kept as the
 * fallback so the plugin is never worse than it was before the warm worker.
 */
export async function cliSynthesize(
  text: string,
  lengthScale: number = DEFAULT_LENGTH_SCALE,
  run: RunFn = defaultRun,
): Promise<PiperResult> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "psr-"));
  try {
    const txtFile = path.join(tmpDir, "text.txt");
    const wavFile = path.join(tmpDir, "out.wav");
    fs.writeFileSync(txtFile, text, "utf-8");
    const cmd = `cat ${txtFile} | ${PIPER_BIN} --model ${PIPER_VOICE} -f ${wavFile} --length_scale ${lengthScale.toFixed(3)}`;
    const started = Date.now();
    await run(cmd, { timeout: EXEC_TIMEOUT_MS });
    const wav = fs.readFileSync(wavFile);
    return {
      audioBase64: wav.toString("base64"),
      mimeType: "audio/wav" as const,
      durationMs: wavDurationMs(wav) ?? Date.now() - started,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}