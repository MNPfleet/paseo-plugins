import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  ensurePrivateDir,
  resolveDataDir,
  writeFileAtomic,
  writePrivateFile,
} from "../server/fs-utils";
import { expectArfError, expectArfErrorSync } from "./helpers/assert";
import { makeTempDir, removeDir } from "./helpers/temp";

test("resolveDataDir expands ~ and accepts a safe temp path", async (t) => {
  const home = "/home/alice";
  assert.equal(resolveDataDir("~/.paseo/arf", home), path.join(home, ".paseo", "arf"));
  const temp = await makeTempDir();
  t.after(() => removeDir(temp));
  assert.equal(resolveDataDir(temp, home), temp);
});

test("resolveDataDir refuses roots, home, system directories, and relative paths", () => {
  const home = "/home/alice";
  for (const unsafe of ["/", "/tmp", "/home", home, "/etc", "relative/path"]) {
    expectArfErrorSync(() => resolveDataDir(unsafe, home), "DATA_DIR_INVALID");
  }
  expectArfErrorSync(() => resolveDataDir("", home), "DATA_DIR_INVALID");
});

test("ensurePrivateDir refuses a symlinked data directory", async (t) => {
  const root = await makeTempDir();
  t.after(() => removeDir(root));
  const target = path.join(root, "target");
  const link = path.join(root, "link");
  await fs.mkdir(target, { recursive: true });
  await fs.symlink(target, link, "dir");

  await expectArfError(ensurePrivateDir(link), "DATA_DIR_INVALID");
});

test("writeFileAtomic writes 0600 content and creates a 0700 parent", async (t) => {
  const root = await makeTempDir();
  t.after(() => removeDir(root));
  const nested = path.join(root, "private", "state");
  const file = path.join(nested, "seats.json");
  await writeFileAtomic(file, '{"ok":true}');

  assert.equal(await fs.readFile(file, "utf8"), '{"ok":true}');
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.equal((await fs.stat(nested)).mode & 0o777, 0o700);
});

test("writePrivateFile never overwrites an existing file", async (t) => {
  const root = await makeTempDir();
  t.after(() => removeDir(root));
  const file = path.join(root, "prompt.txt");
  await writePrivateFile(file, "first");
  await assert.rejects(writePrivateFile(file, "second"), (error: unknown) => {
    assert.equal((error as { code?: string }).code, "EEXIST");
    return true;
  });
  assert.equal(await fs.readFile(file, "utf8"), "first");
});
