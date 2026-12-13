import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  RealPaseoCli,
  assertAllowedInvocation,
  buildInvocation,
} from "../server/cli";
import { expectArfError, expectArfErrorSync } from "./helpers/assert";
import { makeTempDir, removeDir } from "./helpers/temp";

const AGENT_ID = "11111111-1111-4111-8111-111111111111";

test("the CLI allowlist accepts only read and contact commands", () => {
  assert.doesNotThrow(() => assertAllowedInvocation(["ls", "--json"]));
  assert.doesNotThrow(() => assertAllowedInvocation(["status", "--json"]));
  assert.doesNotThrow(() => assertAllowedInvocation(["inspect", AGENT_ID, "--json"]));
  assert.doesNotThrow(() =>
    assertAllowedInvocation(["logs", AGENT_ID, "--json", "--tail", "50"]),
  );
  assert.doesNotThrow(() =>
    assertAllowedInvocation(["wait", AGENT_ID, "--timeout", "30", "--json"]),
  );
  assert.doesNotThrow(() =>
    assertAllowedInvocation([
      "send",
      AGENT_ID,
      "--prompt-file",
      "/tmp/prompt.txt",
      "--no-wait",
      "--behavior",
      "queue",
      "--json",
    ]),
  );
});

test("the CLI allowlist rejects destructive and malformed invocations", () => {
  for (const command of ["archive", "stop", "delete", "kill", "create"]) {
    expectArfErrorSync(() => assertAllowedInvocation([command, AGENT_ID]), "INVALID_INPUT");
  }
  expectArfErrorSync(() => assertAllowedInvocation(["ls"]), "INVALID_INPUT");
  expectArfErrorSync(
    () => assertAllowedInvocation(["inspect", "not-a-uuid", "--json"]),
    "INVALID_INPUT",
  );
  expectArfErrorSync(
    () => assertAllowedInvocation(["logs", AGENT_ID, "--json"]),
    "INVALID_INPUT",
  );
  expectArfErrorSync(
    () =>
      assertAllowedInvocation([
        "send",
        AGENT_ID,
        "--prompt-file",
        "/tmp/prompt.txt",
        "--json",
        "--behavior",
        "queue",
      ]),
    "INVALID_INPUT",
  );
  expectArfErrorSync(
    () =>
      assertAllowedInvocation([
        "send",
        AGENT_ID,
        "--prompt-file",
        "relative.txt",
        "--no-wait",
        "--behavior",
        "queue",
        "--json",
      ]),
    "INVALID_INPUT",
  );
  expectArfErrorSync(
    () =>
      assertAllowedInvocation([
        "send",
        AGENT_ID,
        "--prompt-file",
        "/tmp/prompt.txt",
        "--no-wait",
        "--behavior",
        "queue",
        "--json",
        "--extra",
        "x",
      ]),
    "INVALID_INPUT",
  );
});

test("buildInvocation prefixes remote hosts and rejects option-like hosts", () => {
  assert.deepEqual(buildInvocation(["ls", "--json"], "remote:7777"), [
    "--host",
    "remote:7777",
    "ls",
    "--json",
  ]);
  assert.deepEqual(buildInvocation(["ls", "--json"], "local"), ["ls", "--json"]);
  assert.deepEqual(buildInvocation(["ls", "--json"]), ["ls", "--json"]);
  expectArfErrorSync(() => buildInvocation(["ls", "--json"], "-bad"), "HOST_INVALID");
});

test("RealPaseoCli reports a missing executable", async (t) => {
  const root = await makeTempDir();
  t.after(() => removeDir(root));
  const cli = new RealPaseoCli({ cliPath: path.join(root, "missing-paseo") });
  await expectArfError(cli.run(["ls", "--json"], { timeoutMs: 1_000 }), "PASEO_CLI_NOT_FOUND");
});

test("RealPaseoCli enforces a timeout", async (t) => {
  const root = await makeTempDir();
  t.after(() => removeDir(root));
  const script = path.join(root, "slow-paseo");
  await fs.writeFile(script, "#!/bin/sh\nsleep 5\n", { mode: 0o755 });
  const cli = new RealPaseoCli({ cliPath: script });
  await expectArfError(cli.run(["ls", "--json"], { timeoutMs: 300 }), "PASEO_CLI_TIMEOUT");
});

test("RealPaseoCli reads the CLI version", async (t) => {
  const root = await makeTempDir();
  t.after(() => removeDir(root));
  const script = path.join(root, "version-paseo");
  await fs.writeFile(script, "#!/bin/sh\necho 0.20.0\n", { mode: 0o755 });
  const cli = new RealPaseoCli({ cliPath: script });
  assert.equal(await cli.version({ timeoutMs: 1_000 }), "0.20.0");
});

test("a random agent id still validates as a UUID", () => {
  assert.doesNotThrow(() => assertAllowedInvocation(["inspect", randomUUID(), "--json"]));
});
