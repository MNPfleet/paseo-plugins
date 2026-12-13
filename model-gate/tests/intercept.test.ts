import { describe, it, expect, beforeEach } from "vitest";
import path from "node:path";
import { readRegistry } from "../server/registry";
import { resetCounts, getResolvedCount } from "../server/intercept";
import { interceptAgentCreate } from "../server/intercept";

const fixture = path.join(__dirname, "fixtures", "registry.v3.json");

describe("intercept", () => {
  beforeEach(() => {
    resetCounts();
    readRegistry(fixture);
  });

  it("passes through non-model-gate provider unchanged", async () => {
    const req = { config: { provider: "opencode", model: "opencode/beam-free", title: "t" } } as any;
    const out = await interceptAgentCreate({ request: req }, {} as any);
    expect(out).toBe(req);
  });

  it("resolves model-gate with type", async () => {
    const req = { config: { provider: "model-gate", model: "deep-reasoning", title: "t" } } as any;
    const out = await interceptAgentCreate({ request: req }, {} as any) as any;
    expect(out.config.provider).toBe("opencode");
    expect(out.config.model).toBe("opencode/beam-free");
    expect(getResolvedCount()).toBe(1);
  });

  it("passes through model-gate with concrete model", async () => {
    const req = { config: { provider: "model-gate", model: "opencode/beam-free", title: "t" } } as any;
    const out = await interceptAgentCreate({ request: req }, {} as any);
    expect(out).toBe(req);
  });

  it("preserves other config fields", async () => {
    const req = { config: { provider: "model-gate", model: "deep-reasoning", title: "t", systemPrompt: "hi", modeId: "build" } } as any;
    const out = await interceptAgentCreate({ request: req }, {} as any) as any;
    expect(out.config.systemPrompt).toBe("hi");
    expect(out.config.modeId).toBe("build");
  });

  it("fail-opens on unknown type (counts unresolved? unknown type passes through without count)", async () => {
    const req = { config: { provider: "model-gate", model: "not-a-type", title: "t" } } as any;
    const out = await interceptAgentCreate({ request: req }, {} as any);
    expect(out).toBe(req);
  });
});