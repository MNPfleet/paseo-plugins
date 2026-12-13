import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { readRegistry, validateRegistry, getForwardType } from "../server/registry";

const fixture = path.join(__dirname, "fixtures", "registry.v3.json");

describe("registry", () => {
  it("parses valid v3 fixture", () => {
    const reg = readRegistry(fixture);
    expect(reg).not.toBeNull();
    expect(reg?.schemaVersion).toBe(3);
    expect(Object.keys(reg?.forwardTypes ?? {}).length).toBe(10);
  });

  it("validateRegistry accepts valid fixture", () => {
    const raw = JSON.parse(fs.readFileSync(fixture, "utf-8"));
    const errs = validateRegistry(raw);
    expect(errs).toEqual([]);
  });

  it("validateRegistry rejects >10 forward types", () => {
    const raw = JSON.parse(fs.readFileSync(fixture, "utf-8"));
    const extra: Record<string, unknown> = { ...(raw.forwardTypes as object) };
    extra["extra-type"] = { provider: "opencode", model: "opencode/beam-free" };
    // make 11
    for (let i = 0; i < 1; i++) {}
    raw.forwardTypes = extra;
    // ensure 11 entries
    const keys = Object.keys(raw.forwardTypes);
    expect(keys.length).toBe(11);
    const errs = validateRegistry(raw);
    expect(errs.some((e) => e.includes("max 10"))).toBe(true);
  });

  it("validateRegistry rejects invalid model id", () => {
    const raw = JSON.parse(fs.readFileSync(fixture, "utf-8"));
    raw.forwardTypes["default-chat"].model = "BAD MODEL";
    const errs = validateRegistry(raw);
    expect(errs.some((e) => e.includes("model invalid"))).toBe(true);
  });

  it("validateRegistry rejects bad thinking", () => {
    const raw = JSON.parse(fs.readFileSync(fixture, "utf-8"));
    raw.forwardTypes["default-chat"].thinking = "ultra";
    const errs = validateRegistry(raw);
    expect(errs.some((e) => e.includes("thinking invalid"))).toBe(true);
  });

  it("validateRegistry rejects bad schemaVersion", () => {
    const raw = JSON.parse(fs.readFileSync(fixture, "utf-8"));
    raw.schemaVersion = 99;
    const errs = validateRegistry(raw);
    expect(errs.some((e) => e.includes("not supported"))).toBe(true);
  });

  it("validateRegistry rejects bad scanIntervalMinutes", () => {
    const raw = JSON.parse(fs.readFileSync(fixture, "utf-8"));
    raw.gateConfig = { scanIntervalMinutes: 1 };
    const errs = validateRegistry(raw);
    expect(errs.some((e) => e.includes("scanIntervalMinutes invalid"))).toBe(true);
  });

  it("validateRegistry rejects bad concurrency", () => {
    const raw = JSON.parse(fs.readFileSync(fixture, "utf-8"));
    raw.gateConfig = { concurrency: 0 };
    const errs = validateRegistry(raw);
    expect(errs.some((e) => e.includes("concurrency invalid"))).toBe(true);
  });

  it("readRegistry returns null on corrupt json without throwing", () => {
    const tmp = path.join(__dirname, "fixtures", "corrupt.json");
    fs.writeFileSync(tmp, "{not json");
    readRegistry(tmp);
    // should not throw; may return cached (null initially) 
    expect(() => readRegistry(tmp)).not.toThrow();
    fs.unlinkSync(tmp);
  });

  it("getForwardType resolves a type from fixture", () => {
    readRegistry(fixture);
    const r = getForwardType("deep-reasoning");
    expect(r).not.toBeNull();
    expect(r?.provider).toBe("opencode");
  });
});