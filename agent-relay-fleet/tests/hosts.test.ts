import assert from "node:assert/strict";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { HostStore } from "../server/hosts";
import { expectArfError } from "./helpers/assert";
import { makeTempDir, removeDir } from "./helpers/temp";

test("HostStore always approves local and persists remote approvals", async (t) => {
  const dataDir = await makeTempDir();
  t.after(() => removeDir(dataDir));
  const store = new HostStore({ dataDir });

  assert.equal(await store.isApproved("local"), true);
  assert.deepEqual(await store.list(), []);
  assert.deepEqual(await store.add("remote:7777"), ["remote:7777"]);
  assert.deepEqual(await store.add("remote:7777"), ["remote:7777"]);
  assert.equal(await store.isApproved("remote:7777"), true);

  const raw = await readFile(path.join(dataDir, "hosts.json"), "utf8");
  assert.ok(raw.includes("remote:7777"));
  assert.equal((await stat(path.join(dataDir, "hosts.json"))).mode & 0o777, 0o600);

  assert.deepEqual(await store.remove("remote:7777"), []);
  assert.equal(await store.isApproved("remote:7777"), false);
});

test("HostStore refuses invalid hosts and local revocation", async (t) => {
  const dataDir = await makeTempDir();
  t.after(() => removeDir(dataDir));
  const store = new HostStore({ dataDir });

  await expectArfError(store.add("-bad"), "HOST_INVALID");
  await expectArfError(store.add("bad host"), "HOST_INVALID");
  await expectArfError(store.remove("local"), "HOST_INVALID");
});

test("HostStore refuses to reset a corrupt approval file", async (t) => {
  const dataDir = await makeTempDir();
  t.after(() => removeDir(dataDir));
  const store = new HostStore({ dataDir });
  await writeFile(path.join(dataDir, "hosts.json"), "{not json", { mode: 0o600 });

  await expectArfError(store.list(), "HOSTS_CORRUPT");
  assert.equal(await readFile(path.join(dataDir, "hosts.json"), "utf8"), "{not json");
});
