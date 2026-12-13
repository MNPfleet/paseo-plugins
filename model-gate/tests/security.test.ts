import { describe, it, expect } from "vitest";
import { isPinned, corroboratedModels, suspectedModels, redactLogLine, PINNED_MODELS } from "../server/security";

describe("security", () => {
  it("pinned models are never flagged as corroborated", () => {
    const errs = [
      { agentId: "a1", model: "opencode/beam-free", lastError: "model opencode/beam-free has been deprecated" },
      { agentId: "a2", model: "opencode/beam-free", lastError: "model opencode/beam-free has been deprecated" },
    ];
    const corr = corroboratedModels(errs);
    expect(corr).not.toContain("opencode/beam-free");
  });

  it("corroboration requires >=2 distinct agents", () => {
    const errs = [
      { agentId: "a1", model: "opencode/some-model", lastError: "model opencode/some-model has been deprecated" },
    ];
    expect(corroboratedModels(errs)).toEqual([]);
    expect(suspectedModels(errs)).toContain("opencode/some-model");
  });

  it("two distinct agents corroborate", () => {
    const errs = [
      { agentId: "a1", model: "opencode/some-model", lastError: "model opencode/some-model has been deprecated" },
      { agentId: "a2", model: "opencode/some-model", lastError: "model opencode/some-model has been deprecated" },
    ];
    expect(corroboratedModels(errs)).toContain("opencode/some-model");
  });

  it("single agent does not corroborate even with repeated reports", () => {
    const errs = [
      { agentId: "a1", model: "opencode/some-model", lastError: "model opencode/some-model has been deprecated" },
      { agentId: "a1", model: "opencode/some-model", lastError: "model opencode/some-model has been deprecated" },
    ];
    expect(corroboratedModels(errs)).toEqual([]);
  });

  it("PINNED_MODELS contains expected", () => {
    expect(isPinned("opencode/beam-free")).toBe(true);
    expect(isPinned("opencode/not-pinned")).toBe(false);
    expect(PINNED_MODELS.size).toBeGreaterThanOrEqual(4);
  });

  it("redactLogLine redacts secret-ish lines", () => {
    const line = "PAPERCLIP_API_KEY=SECRET_TOKEN_123";
    const out = redactLogLine(line);
    expect(out).not.toContain("SECRET_TOKEN_123");
  });
});