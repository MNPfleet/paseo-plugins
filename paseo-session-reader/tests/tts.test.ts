import { describe, expect, it, vi } from "vitest";
import { applyFadeIn, clampLengthScale, synthesize, synthesizeWithScale } from "../server/tts";
import type { PiperService } from "../server/piper_service";
import { PIPER_VOICE } from "../server/piper_cli";
import path from "node:path";

const wavBytes = Buffer.from("RIFFfake-wave-bytes");

function fakeRunMakeWave() {
  return vi.fn(async (cmd: string, _opts: { timeout: number }) => {
    // piper writes the output file the command names with -f/--output-file
    const m = cmd.match(/-f\s+(\S+)|--output-file[= ](\S+)/);
    const out = m ? (m[1] ?? m[2]) : null;
    expect(out).toBeTruthy();
    const fs = await import("node:fs");
    fs.writeFileSync(out!, wavBytes);
    return { stdout: "" };
  });
}

/** Minimal service stand-in that records what it was asked to say. */
function fakeService(audioBase64 = wavBytes.toString("base64")) {
  const calls: { text: string; lengthScale?: number }[] = [];
  const svc: PiperService = {
    async synthesize(text: string, lengthScale?: number) {
      calls.push({ text, lengthScale });
      return { audioBase64, mimeType: "audio/wav", durationMs: 1000 };
    },
    isWarm: () => true,
    async stop() {},
  };
  return { svc, calls };
}

describe("synthesize", () => {
  it("builds the pinned piper command and returns base64 WAV", async () => {
    const run = fakeRunMakeWave();
    const r = await synthesize("hello world", run);
    expect(r.mimeType).toBe("audio/wav");
    expect(r.audioBase64).toBe(wavBytes.toString("base64"));
    const cmd = run.mock.calls[0][0];
    expect(cmd).toContain("/home/x/.local/bin/piper");
    expect(cmd).toContain(path.basename(PIPER_VOICE));
    expect(cmd).toContain("length_scale");
    expect(run.mock.calls[0][1].timeout).toBe(25000);
  });
  it("rejects on exec failure (handler turns this into success:false)", async () => {
    const run = vi.fn(async () => { throw new Error("piper exploded"); });
    await expect(synthesize("x", run)).rejects.toThrow("piper exploded");
  });
  it("rejects empty/whitespace text without invoking piper", async () => {
    const run = fakeRunMakeWave();
    await expect(synthesize("   ", run)).rejects.toThrow(/empty/i);
    expect(run).not.toHaveBeenCalled();
  });
  it("cleans up its temp dir even when the CLI fails", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const before = fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith("psr-")).length;
    const run = vi.fn(async () => { throw new Error("boom"); });
    await expect(synthesize("x", run)).rejects.toThrow("boom");
    const after = fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith("psr-")).length;
    expect(after).toBe(before);
  });
});

describe("synthesize via the warm service", () => {
  it("routes through the service instead of spawning piper per call", async () => {
    const { svc, calls } = fakeService();
    const r = await synthesize("hello there", undefined, svc);
    expect(r.audioBase64).toBe(wavBytes.toString("base64"));
    expect(r.mimeType).toBe("audio/wav");
    expect(calls).toHaveLength(1);
    expect(calls[0].text).toBe("hello there");
  });

  it("preserves the existing sanitize behaviour on the service path", async () => {
    const { svc, calls } = fakeService();
    await synthesize("**bold** [link] `code`\n\n  spaced   out", undefined, svc);
    // Collapses whitespace to single spaces without trimming, exactly as the
    // original CLI path did -- byte-identical to pre-change behaviour.
    expect(calls[0].text).toBe(" bold link code spaced out");
  });

  it("still caps at 3600 chars", async () => {
    const { svc, calls } = fakeService();
    await synthesize("y".repeat(5000), undefined, svc);
    expect(calls[0].text).toHaveLength(3600);
  });

  it("rejects empty text without asking the service", async () => {
    const { svc, calls } = fakeService();
    await expect(synthesize("  \n ", undefined, svc)).rejects.toThrow(/empty/i);
    expect(calls).toHaveLength(0);
  });
});

describe("applyFadeIn — onset-anchored ramp (fixes the clipped first word)", () => {
  /**
   * Piper emits ~52-61ms of digital silence, THEN a full-scale transient. A
   * ramp at byte 0 would scale that silence and leave the transient just as
   * abrupt, so the ramp must begin AT the onset.
   */
  const SILENCE_SAMPLES = 1350; // ~61ms, the measured lead-in

  /** silence, then full scale — the real piper shape. */
  function wavWithOnset(silence = SILENCE_SAMPLES): Buffer {
    const total = 4000;
    const data = Buffer.alloc(total * 2);
    for (let i = silence; i < total; i++) data.writeInt16LE(i % 2 ? 32767 : -32767, i * 2);
    const head = Buffer.alloc(44);
    head.write("RIFF", 0, "ascii");
    head.writeUInt32LE(36 + data.length, 4);
    head.write("WAVE", 8, "ascii");
    head.write("fmt ", 12, "ascii");
    head.writeUInt32LE(16, 16);
    head.writeUInt16LE(1, 20);
    head.writeUInt16LE(1, 22);
    head.writeUInt32LE(22050, 24);
    head.writeUInt16LE(4, 28);
    head.writeUInt16LE(2, 32);
    head.writeUInt16LE(16, 34);
    head.write("data", 36, "ascii");
    head.writeUInt32LE(data.length, 40);
    return Buffer.concat([head, data]);
  }

  const samp = (b: Buffer, i: number) => b.readInt16LE(44 + i * 2);

  it("leaves the leading silence untouched and ramps FROM the onset", () => {
    const src = wavWithOnset();
    const out = applyFadeIn(src);

    // Silence before the onset is byte-identical — we do not trim it.
    for (const i of [0, 100, 500, 1000, 1349]) {
      expect(samp(out, i)).toBe(samp(src, i));
    }
    // The onset itself is ramped down to ~0 (that is the attack being softened).
    expect(Math.abs(samp(out, SILENCE_SAMPLES))).toBeLessThan(200);
    // ...and amplitude climbs over the following 15ms (331 samples).
    const a = Math.abs(samp(out, SILENCE_SAMPLES + 20));
    const b = Math.abs(samp(out, SILENCE_SAMPLES + 150));
    const c = Math.abs(samp(out, SILENCE_SAMPLES + 330));
    expect(a).toBeGreaterThan(Math.abs(samp(out, SILENCE_SAMPLES)));
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
    // ...reaching full scale after the ramp, with the rest untouched.
    expect(Math.abs(samp(out, SILENCE_SAMPLES + 400))).toBe(32767);
    expect(src.subarray(44 + (SILENCE_SAMPLES + 400) * 2).equals(out.subarray(44 + (SILENCE_SAMPLES + 400) * 2))).toBe(true);
  });

  it("ramps a chunk that starts immediately at sample 0 too", () => {
    const src = wavWithOnset(0);
    const out = applyFadeIn(src);
    expect(Math.abs(samp(out, 0))).toBeLessThan(200);
    expect(Math.abs(samp(out, 330))).toBeGreaterThan(Math.abs(samp(out, 10)));
  });

  it("returns an all-silent chunk unchanged (nothing to soften)", () => {
    const src = wavWithOnset(4000); // no onset at all
    const out = applyFadeIn(src);
    expect(out.equals(src)).toBe(true);
  });

  it("leaves the RIFF header byte-identical", () => {
    const src = wavWithOnset();
    expect(applyFadeIn(src).subarray(0, 44).equals(src.subarray(0, 44))).toBe(true);
  });

  it("does not mutate the caller's buffer", () => {
    const src = wavWithOnset();
    const before = Buffer.from(src);
    applyFadeIn(src);
    expect(src.equals(before)).toBe(true);
  });

  it("returns non-WAV / non-16-bit buffers untouched", () => {
    const junk = Buffer.from("RIFFfake-wave-bytes");
    expect(applyFadeIn(junk).equals(junk)).toBe(true);
    expect(applyFadeIn(Buffer.from("")).length).toBe(0);
  });

  it("synthesize applies the fade-in on the warm-service path", async () => {
    const svc = fakeService(wavWithOnset().toString("base64"));
    const r = await synthesize("hello", undefined, svc.svc);
    const out = Buffer.from(r.audioBase64, "base64");
    expect(Math.abs(out.readInt16LE(44 + SILENCE_SAMPLES * 2))).toBeLessThan(200);
  });
});

describe("clampLengthScale", () => {
  it("defaults to 0.8 for missing/invalid input", () => {
    expect(clampLengthScale(undefined)).toBe(0.8);
    expect(clampLengthScale(NaN)).toBe(0.8);
    expect(clampLengthScale(Infinity)).toBe(0.8);
  });
  it("clamps to the 0.5-1.5 band", () => {
    expect(clampLengthScale(0.1)).toBe(0.5);
    expect(clampLengthScale(9)).toBe(1.5);
    expect(clampLengthScale(1.1)).toBe(1.1);
  });
  it("is what synthesizeWithScale forwards", async () => {
    const { svc, calls } = fakeService();
    await synthesizeWithScale("hi", 5, svc);
    expect(calls[0].lengthScale).toBe(1.5);
  });
});
