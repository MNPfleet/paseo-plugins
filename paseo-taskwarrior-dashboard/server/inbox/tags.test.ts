import test from "node:test";
import assert from "node:assert/strict";
import { resolveTags } from "./tags.ts";

const item = { projectKey: "remote:h/o/r", projectLabel: "r", workspaceId: null, workspaceLabel: null };
const directory = {
  projects: new Map([["remote:h/o/r", "r"], ["remote:h/o/other", "other"]]),
  workspaces: new Map([["w1", { label: "W1", project: { key: "remote:h/o/r", label: "r" } }]]),
};

test("archived workspace pick throws", () => {
  assert.throws(
    () => resolveTags(item, { projectKey: null, workspaceId: "gone" }, directory),
    /archived or no longer on this host/,
  );
});

test("workspace from another project throws", () => {
  assert.throws(
    () => resolveTags(item, { projectKey: "remote:h/o/other", workspaceId: "w1" }, directory),
    /belongs to another project/,
  );
});

test("workspace-alone sets its project", () => {
  assert.deepEqual(resolveTags(item, { projectKey: null, workspaceId: "w1" }, directory), {
    project: { key: "remote:h/o/r", label: "r" },
    workspace: { id: "w1", label: "W1" },
  });
});
