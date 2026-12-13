import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  listProjectsRpc,
  assignProjectRpc,
  startProxyRpc,
  stopProxyRpc,
  getProxyUrlRpc,
  testModelRpc,
  secretsListRpc,
  secretsUseRpc,
  secretsRevokeRpc,
} from "../shared/rpc.ts";

test("opencode-rate-limit.rpc.contracts: all six RPCs registered with expected names", () => {
  const rpcs = [
    listProjectsRpc,
    assignProjectRpc,
    startProxyRpc,
    stopProxyRpc,
    getProxyUrlRpc,
    testModelRpc,
  ];
  const names = rpcs.map((rpc) => rpc.name).sort();
  assert.deepEqual(names, [
    "opencode-rate-limit.assign-project",
    "opencode-rate-limit.get-proxy-url",
    "opencode-rate-limit.list-projects",
    "opencode-rate-limit.start-proxy",
    "opencode-rate-limit.stop-proxy",
    "opencode-rate-limit.test-model",
  ]);
});

test("opencode-rate-limit.rpc.contracts: listProjects input accepts empty object", () => {
  assert.ok(listProjectsRpc.input.safeParse({}).success);
  const out = {
    projects: [
      {
        projectId: "p1",
        port: 49600,
        ip: "0.0.0.0",
        status: "running" as const,
        url: "http://127.0.0.1:49600",
        model: "opencode/nemotron-3.5-lightning-free",
      },
      { projectId: "p2", status: "stopped" as const },
    ],
  };
  assert.ok(listProjectsRpc.output.safeParse(out).success);
  assert.ok(
    !listProjectsRpc.output.safeParse({ projects: [{ projectId: "p1", status: "weird" }] }).success
  );
  assert.ok(!listProjectsRpc.output.safeParse({ projects: "nope" }).success);
});

test("opencode-rate-limit.rpc.contracts: assign-project input/output validation", () => {
  assert.ok(assignProjectRpc.input.safeParse({ projectId: "p1" }).success);
  assert.ok(
    assignProjectRpc.input.safeParse({
      projectId: "p1",
      port: 50000,
      ip: "10.0.0.1",
      model: "opencode/big-pickle",
      autoStart: false,
    }).success
  );
  assert.ok(!assignProjectRpc.input.safeParse({}).success);
  assert.ok(
    !assignProjectRpc.input.safeParse({ projectId: "p1", port: "not-a-port" }).success
  );
  assert.ok(!assignProjectRpc.input.safeParse({ projectId: "p1", autoStart: "yes" }).success);

  const out = {
    projectId: "p1",
    port: 49600,
    ip: "0.0.0.0",
    status: "stopped" as const,
    url: "http://127.0.0.1:49600",
  };
  assert.ok(assignProjectRpc.output.safeParse(out).success);
  assert.ok(
    assignProjectRpc.output.safeParse({ ...out, status: "running" }).success
  ); // running is a valid freshly-started status
  assert.ok(!assignProjectRpc.output.safeParse({ ...out, status: "idle" }).success);
});

test("opencode-rate-limit.rpc.contracts: start-proxy contract", () => {
  assert.ok(startProxyRpc.input.safeParse({ projectId: "p1" }).success);
  assert.ok(!startProxyRpc.input.safeParse({}).success);
  assert.ok(!startProxyRpc.input.safeParse({ projectId: 123 }).success);

  const out = { projectId: "p1", status: "running" as const, url: "http://127.0.0.1:49600" };
  assert.ok(startProxyRpc.output.safeParse(out).success);
  assert.ok(!startProxyRpc.output.safeParse({ ...out, status: "idle" }).success);
});

test("opencode-rate-limit.rpc.contracts: stop-proxy contract", () => {
  assert.ok(stopProxyRpc.input.safeParse({ projectId: "p1" }).success);
  assert.ok(!stopProxyRpc.input.safeParse({}).success);

  const out = { projectId: "p1", status: "stopped" as const };
  assert.ok(stopProxyRpc.output.safeParse(out).success);
  assert.ok(!stopProxyRpc.output.safeParse({ ...out, status: "idle" }).success);
});

test("opencode-rate-limit.rpc.contracts: get-proxy-url contract", () => {
  assert.ok(getProxyUrlRpc.input.safeParse({ projectId: "p1" }).success);
  assert.ok(!getProxyUrlRpc.input.safeParse({}).success);

  const running = { projectId: "p1", url: "http://127.0.0.1:49600", status: "running" as const };
  assert.ok(getProxyUrlRpc.output.safeParse(running).success);
  const stopped = { projectId: "p2", status: "stopped" as const };
  assert.ok(getProxyUrlRpc.output.safeParse(stopped).success);
  const unknown = { projectId: "p3", status: "unknown" as const };
  assert.ok(getProxyUrlRpc.output.safeParse(unknown).success);
  assert.ok(!getProxyUrlRpc.output.safeParse({ projectId: "p3", status: "idle" }).success);
});

test("opencode-rate-limit.rpc.contracts: test-model contract", () => {
  assert.ok(testModelRpc.input.safeParse({ projectId: "p1", model: "opencode/big-pickle" }).success);
  assert.ok(
    testModelRpc.input.safeParse({
      projectId: "p1",
      model: "opencode/nemotron-3.5-super-vl-free",
      message: "say hi",
    }).success
  );
  assert.ok(!testModelRpc.input.safeParse({ projectId: "p1" }).success);
  assert.ok(!testModelRpc.input.safeParse({}).success);

  const out = { projectId: "p1", model: "opencode/big-pickle", response: "ok", status: "ok" as const };
  assert.ok(testModelRpc.output.safeParse(out).success);
  assert.ok(
    testModelRpc.output.safeParse({
      ...out,
      response: "Error: proxy down",
      status: "error" as const,
    }).success
  );
  assert.ok(!testModelRpc.output.safeParse({ ...out, status: "unknown" }).success);
});

test("opencode-rate-limit.rpc.contracts: secrets-list contract", () => {
  assert.ok(secretsListRpc.input.safeParse({}).success);
  assert.ok(secretsListRpc.input.safeParse({ agentId: "agent-1" }).success);
  const out = { secrets: [{ name: "OPENCODE_KEY", projectId: "p1" }] };
  assert.ok(secretsListRpc.output.safeParse(out).success);
  assert.ok(secretsListRpc.output.safeParse({ secrets: [] }).success);
  assert.ok(!secretsListRpc.output.safeParse({ secrets: "nope" }).success);
});

test("opencode-rate-limit.rpc.contracts: secrets-use contract", () => {
  assert.ok(secretsUseRpc.input.safeParse({ projectId: "p1", secretName: "OPENCODE_KEY" }).success);
  assert.ok(!secretsUseRpc.input.safeParse({ projectId: "p1" }).success);
  assert.ok(!secretsUseRpc.input.safeParse({ secretName: "OPENCODE_KEY" }).success);
  assert.ok(!secretsUseRpc.input.safeParse({}).success);
  const out = { projectId: "p1", secretName: "OPENCODE_KEY" };
  assert.ok(secretsUseRpc.output.safeParse(out).success);
});

test("opencode-rate-limit.rpc.contracts: secrets-revoke contract", () => {
  assert.ok(secretsRevokeRpc.input.safeParse({ projectId: "p1" }).success);
  assert.ok(!secretsRevokeRpc.input.safeParse({}).success);
  const out = { projectId: "p1", revoked: true };
  assert.ok(secretsRevokeRpc.output.safeParse(out).success);
  assert.ok(secretsRevokeRpc.output.safeParse({ ...out, revoked: false }).success);
});

test("opencode-rate-limit.rpc.contracts: index.server wires up all six RPCs", async () => {
  const mod = await import("../index.server.ts");
  assert.equal(typeof mod.default, "function");
  const handleCalls: string[] = [];
  const server = { handle: (_rpc: unknown, _handler: unknown) => handleCalls.push("ok") };
  const cleanup = mod.default(server);
  assert.equal(typeof cleanup, "function");
  assert.equal(handleCalls.length, 9);
});
