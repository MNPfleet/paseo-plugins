import { describe, it, expect } from "vitest";
import path from "node:path";
import { readRegistry } from "../server/registry";
import { isForwardType, resolveForwardType } from "../server/resolve";

const fixture = path.join(__dirname, "fixtures", "registry.v3.json");

describe("resolve", () => {
  it("recognizes all 10 forward types", () => {
    const types = [
      "default-chat", "deep-reasoning", "fast-path", "background-tasks",
      "voice-assistant", "code-review", "security-scan", "data-analysis",
      "creative-writing", "legacy-fallback",
    ];
    for (const t of types) expect(isForwardType(t)).toBe(true);
    expect(isForwardType("nope")).toBe(false);
    expect(isForwardType(undefined)).toBe(false);
  });

  it("resolves each of 10 types", () => {
    readRegistry(fixture);
    const types = [
      "default-chat", "deep-reasoning", "fast-path", "background-tasks",
      "voice-assistant", "code-review", "security-scan", "data-analysis",
      "creative-writing", "legacy-fallback",
    ];
    for (const t of types) {
      const r = resolveForwardType(t);
      expect(r).not.toBeNull();
      expect(typeof r?.provider).toBe("string");
      expect((r?.provider ?? "").length).toBeGreaterThan(0);
      expect(typeof r?.model).toBe("string");
    }
  });

  it("returns null for unknown type", () => {
    expect(resolveForwardType("not-a-type")).toBeNull();
  });
});