import assert from "node:assert/strict";
import { test } from "node:test";
import { atLeast, compareSemver, evaluateVersion, parseSemver } from "../server/version";

test("parseSemver reads stable, prefixed, and prerelease versions", () => {
  assert.deepEqual(parseSemver("0.20.0"), [0, 20, 0]);
  assert.deepEqual(parseSemver("v1.2.3"), [1, 2, 3]);
  assert.deepEqual(parseSemver("1.2.3-beta.4"), [1, 2, 3]);
  assert.equal(parseSemver("garbage"), null);
  assert.equal(parseSemver(""), null);
  assert.equal(parseSemver(null), null);
});

test("compareSemver orders versions numerically", () => {
  assert.equal(compareSemver([0, 20, 0], [0, 19, 9]), 1);
  assert.equal(compareSemver([0, 18, 2], [0, 18, 2]), 0);
  assert.equal(compareSemver([0, 18, 1], [0, 18, 2]), -1);
});

test("evaluateVersion gates the fleet UI at 0.20.0 and the CLI at 0.18.2", () => {
  const basic = evaluateVersion("0.19.9", "0.20.0");
  assert.equal(basic.mode, "basic");
  assert.equal(basic.basicCli, true);
  assert.equal(basic.fleetUi, false);
  assert.equal(basic.source, "daemon");

  const full = evaluateVersion("0.20.0", "0.20.0");
  assert.equal(full.mode, "full");
  assert.equal(full.fleetUi, true);

  const unsupported = evaluateVersion("0.18.1", null);
  assert.equal(unsupported.mode, "unsupported");
  assert.equal(unsupported.basicCli, false);
});

test("evaluateVersion falls back to the CLI only when the daemon version is absent", () => {
  const fallback = evaluateVersion(null, "0.20.0");
  assert.equal(fallback.source, "cli");
  assert.equal(fallback.mode, "full");
  assert.equal(fallback.daemonVersion, null);
});

test("evaluateVersion fails closed when the daemon version is unparsable", () => {
  const result = evaluateVersion("not-a-version", "0.20.0");
  assert.equal(result.source, "daemon");
  assert.equal(result.mode, "unsupported");
  assert.equal(result.fleetUi, false);
});

test("atLeast handles a missing version", () => {
  assert.equal(atLeast(null, [0, 18, 2]), false);
  assert.equal(atLeast([0, 18, 2], [0, 18, 2]), true);
});
