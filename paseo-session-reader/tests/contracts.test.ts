import { describe, expect, it } from "vitest";
import { readerSpeak } from "../shared/contracts.shared";

describe("reader.speak contract", () => {
  it("uses a 0.11-legal method name", () => {
    expect(readerSpeak.name).toBe("reader.speak");
    expect(readerSpeak.name).toMatch(/^[a-z][a-z0-9._-]*$/);
  });
  it("accepts boundary text lengths", () => {
    expect(readerSpeak.input.safeParse({ text: "x" }).success).toBe(true);
    expect(readerSpeak.input.safeParse({ text: "y".repeat(3600) }).success).toBe(true);
    expect(readerSpeak.input.safeParse({ text: "" }).success).toBe(false);      // min 1
    expect(readerSpeak.input.safeParse({ text: "y".repeat(3601) }).success).toBe(false); // max 3600
  });
  it("defaults lengthScale to 0.8 when omitted", () => {
    const parsed = readerSpeak.input.safeParse({ text: "x" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect((parsed.data as any).lengthScale).toBe(0.8);
  });
  it("clamps lengthScale into 0.5-1.5", () => {
    for (const [input, expected] of [
      [0.1, 0.5],
      [0.6, 0.6],
      [1.2, 1.2],
      [9, 1.5],
      [-3, 0.5],
    ] as const) {
      const parsed = readerSpeak.input.safeParse({ text: "x", lengthScale: input });
      expect(parsed.success).toBe(true);
      if (parsed.success) expect((parsed.data as any).lengthScale).toBe(expected);
    }
  });
  it("rejects a non-finite lengthScale", () => {
    expect(readerSpeak.input.safeParse({ text: "x", lengthScale: NaN }).success).toBe(false);
  });
  it("keeps the text length assertions green alongside lengthScale", () => {
    expect(readerSpeak.input.safeParse({ text: "y".repeat(3600), lengthScale: 1.0 }).success).toBe(true);
    expect(readerSpeak.input.safeParse({ text: "", lengthScale: 1.0 }).success).toBe(false);
    expect(readerSpeak.input.safeParse({ text: "y".repeat(3601) }).success).toBe(false);
  });
  it("output marks audio optional", () => {
    expect(readerSpeak.output.safeParse({ success: false }).success).toBe(true);
    expect(readerSpeak.output.safeParse({ success: true, audioBase64: "AA", mimeType: "audio/wav" }).success).toBe(true);
  });
});
