import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SwarmEngine } from "../server/engine";
import { swarmTools } from "../server/tools";
import { ManualClock } from "../server/clock";
import type { AgentToolContext } from "@getpaseo/plugin/server";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "swarm-tools-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function context(agentId: string, signal = new AbortController().signal): AgentToolContext {
  return {
    agent: {
      id: agentId,
      workspaceId: "ws-1",
      parentAgentId: null,
      provider: "opencode",
      cwd: "/tmp/opencode/swarm-workspace",
      title: agentId,
      background: false,
      metadata: {},
    },
    paseo: {} as AgentToolContext["paseo"],
    signal,
  };
}

async function setup(overrides: Record<string, unknown> = {}) {
  const dataRoot = await tmp();
  const engine = await SwarmEngine.create({ dataRoot, clock: new ManualClock(), installationId: "tools-test", settings: { rateLimitPerMinute: 1000, ...overrides } });
  const meta = await engine.createSwarm({ name: "main", createdBy: "test" });
  const tools = new Map(swarmTools(engine).map((tool) => [tool.name, tool]));
  const call = async (name: string, input: unknown, ctx = context("agent-a")) => {
    const tool = tools.get(name)!;
    // The daemon validates tool input against the schema before execute; mirror that.
    const result = await tool.execute(tool.input.parse(input), ctx);
    return result;
  };
  return { engine, meta, tools, call };
}

describe("swarm agent tools", () => {
  it("exposes the full toolset", async () => {
    const { tools, engine } = await setup();
    expect([...tools.keys()].sort()).toEqual(
      [
        "swarm_join",
        "swarm_status",
        "swarm_mail_send",
        "swarm_mail_read",
        "swarm_mail_ack",
        "swarm_task_create",
        "swarm_task_claim",
        "swarm_task_complete",
        "swarm_task_fail",
        "swarm_propose",
        "swarm_vote",
        "swarm_heartbeat",
        "swarm_stop",
        "swarm_report",
      ].sort(),
    );
    await engine.close();
  });

  it("joins, mails and acknowledges end to end", async () => {
    const { call, engine, meta } = await setup();
    const joined = await call("swarm_join", { swarmId: meta.id, seat: "builder" });
    expect(joined.isError).toBeUndefined();
    const sent = await call("swarm_mail_send", { swarmId: meta.id, to: "seat:ellis", body: "built it" });
    expect(sent.isError).toBeUndefined();
    const read = await call("swarm_mail_read", { swarmId: meta.id }, context("agent-b"));
    expect(read.isError).toBe(true); // not joined
    await call("swarm_join", { swarmId: meta.id, seat: "ellis" }, context("agent-b"));
    const inbox = await call("swarm_mail_read", { swarmId: meta.id }, context("agent-b"));
    expect(inbox.isError).toBeUndefined();
    expect(String(inbox.text)).toContain("built it");
    await engine.close();
  });

  it("refuses a second agent in a live seat", async () => {
    const { call, engine, meta } = await setup();
    await call("swarm_join", { swarmId: meta.id, seat: "ellis" });
    const second = await call("swarm_join", { swarmId: meta.id, seat: "ellis" }, context("agent-b"));
    expect(second.isError).toBe(true);
    expect(String(second.text)).toContain("E_SEAT_TAKEN");
    await engine.close();
  });

  it("claims and completes a task", async () => {
    const { call, engine, meta } = await setup();
    await call("swarm_join", { swarmId: meta.id, seat: "builder" });
    const created = await call("swarm_task_create", { swarmId: meta.id, title: "do the thing" });
    expect(created.isError).toBeUndefined();
    const claimed = await call("swarm_task_claim", { swarmId: meta.id });
    const nonce = String((claimed.structuredContent as { claimNonce: string }).claimNonce);
    const taskId = String((claimed.structuredContent as { id: string }).id);
    const done = await call("swarm_task_complete", { swarmId: meta.id, taskId, claimNonce: nonce, result: "done" });
    expect(done.isError).toBeUndefined();
    await engine.close();
  });

  it("rejects secret-looking payloads", async () => {
    const { call, engine, meta } = await setup();
    await call("swarm_join", { swarmId: meta.id, seat: "builder" });
    const result = await call("swarm_mail_send", { swarmId: meta.id, to: "seat:ellis", body: "token=ghp_abcdefghijklmnopqrstuvwxyz0123456789" });
    expect(result.isError).toBe(true);
    expect(String(result.text)).toContain("E_INVALID_INPUT");
    await engine.close();
  });

  it("rate limits a hot agent with a retry hint", async () => {
    const { call, engine, meta } = await setup({ rateLimitPerMinute: 2 });
    await call("swarm_join", { swarmId: meta.id, seat: "builder" });
    await call("swarm_status", { swarmId: meta.id });
    await call("swarm_status", { swarmId: meta.id });
    const limited = await call("swarm_status", { swarmId: meta.id });
    expect(limited.isError).toBe(true);
    expect(String(limited.text)).toContain("E_RATE_LIMITED");
    await engine.close();
  });

  it("reports an aborted turn instead of running", async () => {
    const { call, engine, meta } = await setup();
    const controller = new AbortController();
    controller.abort();
    const result = await call("swarm_join", { swarmId: meta.id, seat: "builder" }, context("agent-a", controller.signal));
    expect(result.isError).toBe(true);
    expect(String(result.text)).toContain("E_ABORTED");
    await engine.close();
  });
});
