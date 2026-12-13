import test from "node:test";
import assert from "node:assert/strict";
import { isReadOnlyCommand, readLive, readApprovals } from "./lanes-live.ts";

/**
 * Read-only by construction. Spec 4 forbids sends, dispatches, approvals and
 * mode switches from this dashboard, so the only thing that can run is an
 * argv on an allowlist -- there is no code path that reaches a write command.
 */

type Run = (cmd: string, args: string[]) => Promise<{ ok: boolean; stdout: string; stderr: string }>;

const ok = (stdout: string): Run => async () => ({ ok: true, stdout, stderr: "" });
const boom = (message = "socket closed"): Run => async () => ({ ok: false, stdout: "", stderr: message });

const AGENTS = JSON.stringify([
  { id: "893a290b-311b-4e5f-96b7-172de5755705", shortId: "893a290", name: "Ellis successor restored", status: "idle" },
]);

test("the allowlist permits only the two documented read commands", () => {
  assert.equal(isReadOnlyCommand("paseo", ["ls", "--format", "json"]), true);
  assert.equal(isReadOnlyCommand("paseo", ["permit", "ls", "--format", "json"]), true);
});

test("the allowlist refuses every write-shaped command", () => {
  for (const args of [
    ["send", "abc", "do it"],
    ["run", "prompt"],
    ["delete", "abc"],
    ["archive", "abc"],
    ["stop", "abc"],
    ["permit", "allow", "abc"],
    ["plugin", "reload", "x"],
  ]) {
    assert.equal(isReadOnlyCommand("paseo", args), false, `${args.join(" ")} must be refused`);
  }
  assert.equal(isReadOnlyCommand("rm", ["-rf", "/"]), false);
  assert.equal(isReadOnlyCommand("bd", ["list"]), false);
});

test("readLive returns parsed agents", async () => {
  const result = await readLive(ok(AGENTS));
  assert.equal(result.degraded, false);
  assert.equal(result.agents.length, 1);
  assert.equal(result.agents[0]?.shortId, "893a290");
});

test("readLive never throws when the daemon is unreachable", async () => {
  const result = await readLive(boom());
  assert.equal(result.degraded, true);
  assert.deepEqual(result.agents, []);
  assert.ok(result.error);
});

test("readLive never throws on malformed output", async () => {
  const result = await readLive(ok("{not json"));
  assert.equal(result.degraded, true);
  assert.deepEqual(result.agents, []);
});

test("rows that fail validation are dropped, not fatal", async () => {
  const mixed = JSON.stringify([{ id: "a", shortId: "a", name: "ok", status: "idle" }, { nope: true }]);
  const result = await readLive(ok(mixed));
  assert.equal(result.degraded, false);
  assert.equal(result.agents.length, 1);
});

test("readApprovals reports pending approvals and degrades safely", async () => {
  const good = await readApprovals(ok(JSON.stringify([{ id: "p1", agentId: "a" }])));
  assert.equal(good.degraded, false);
  assert.equal(good.approvals.length, 1);
  const bad = await readApprovals(boom());
  assert.equal(bad.degraded, true);
  assert.deepEqual(bad.approvals, []);
});

test("a row is never interpreted as a permission to act", async () => {
  const result = await readApprovals(ok(JSON.stringify([{ id: "p1", agentId: "a", toolName: "bash" }])));
  // Read-only surface: we surface what is pending, and expose no way to answer it.
  assert.deepEqual(Object.keys(result).sort(), ["approvals", "degraded", "error", "polledAt"]);
  assert.equal("respond" in result, false);
  assert.equal("allow" in result, false);
});