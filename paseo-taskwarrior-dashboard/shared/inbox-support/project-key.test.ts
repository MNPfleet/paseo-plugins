import test from "node:test";
import assert from "node:assert/strict";
import { normalizeRemoteUrl, pathProject, remoteProject } from "./project-key.ts";

test("https and ssh remotes normalize to the same key", () => {
  assert.equal(normalizeRemoteUrl("https://github.com/koinzhang/paseo-plugins.git"), "github.com/koinzhang/paseo-plugins");
  assert.equal(normalizeRemoteUrl("git@github.com:koinzhang/paseo-plugins.git"), "github.com/koinzhang/paseo-plugins");
});

test("local paths return null", () => {
  assert.equal(normalizeRemoteUrl("/home/x/repo"), null);
  assert.equal(normalizeRemoteUrl(""), null);
});

test("remoteProject and pathProject build refs", () => {
  assert.deepEqual(remoteProject("github.com/o/r"), { key: "remote:github.com/o/r", label: "r" });
  assert.deepEqual(pathProject("/home/x/repo"), { key: "path:/home/x/repo", label: "repo" });
});
