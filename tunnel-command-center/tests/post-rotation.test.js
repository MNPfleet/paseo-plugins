// tests/post-rotation.test.js — Post-rotation health check + auto-revert.
//
// Mandatory lane criterion (A-rollback-auto-revert): after a rotation the
// plugin must (1) take a pre-rotation snapshot, (2) run a health check,
// and (3) auto-revert to the snapshot when the check fails. These tests
// exercise the REAL production functions in shared/rotation.ts
// (verifyPostRotationHealth + runRotationWithAutoRevert, the latter being
// the exact path rotateConfirm takes when a rotate primitive is injected)
// with stubbed health/rollback/rotate primitives. No RPC, no WireGuard
// state, and no single-owner marker are touched: production injects no
// rotate primitive, so rotateConfirm remains dead code (see rotation.ts).
import { describe, it } from "node:test";
import assert from "node:assert";

import {
  verifyPostRotationHealth,
  runRotationWithAutoRevert,
} from "../shared/rotation.ts";

const HEALTHY = { status: "HEALTHY" };
const UNKNOWN = { status: "UNKNOWN" };
const DEGRADED = { status: "DEGRADED" };
const UNHEALTHY = { status: "UNHEALTHY" };

function rollbackStub(calls) {
  return (snapshotName) => {
    calls.push(snapshotName);
    return { ok: true, output: "restored", revertedTo: snapshotName, snapshotPath: snapshotName, timestamp: "t" };
  };
}

describe("verifyPostRotationHealth (production)", () => {
  it("healthy rotation: no rollback, healthy=true", () => {
    const calls = [];
    const out = verifyPostRotationHealth("snap-1.json", true, {
      health: () => HEALTHY,
      rollback: rollbackStub(calls),
    });
    assert.equal(calls.length, 0);
    assert.equal(out.rolledBack, false);
    assert.equal(out.healthy, true);
    assert.equal(out.postRotationHealth.status, "HEALTHY");
  });

  it("UNHEALTHY after rotation: auto-reverts to the pre-rotation snapshot", () => {
    const calls = [];
    const out = verifyPostRotationHealth("snap-1.json", true, {
      health: () => UNHEALTHY,
      rollback: rollbackStub(calls),
    });
    assert.deepEqual(calls, ["snap-1.json"]);
    assert.equal(out.rolledBack, true);
    assert.equal(out.healthy, false);
    assert.match(out.output, /auto-reverted to snap-1\.json/);
  });

  it("UNKNOWN after rotation: check failed to determine state, auto-reverts", () => {
    const calls = [];
    const out = verifyPostRotationHealth("snap-1.json", true, {
      health: () => UNKNOWN,
      rollback: rollbackStub(calls),
    });
    assert.deepEqual(calls, ["snap-1.json"]);
    assert.equal(out.rolledBack, true);
    assert.equal(out.healthy, false);
    assert.match(out.output, /post-rotation health UNKNOWN; auto-reverted/);
  });

  it("DEGRADED after rotation: no revert, still treated as usable", () => {
    const calls = [];
    const out = verifyPostRotationHealth("snap-1.json", true, {
      health: () => DEGRADED,
      rollback: rollbackStub(calls),
    });
    assert.equal(calls.length, 0);
    assert.equal(out.healthy, true);
  });

  it("rotate failed: reverts immediately without probing health", () => {
    const calls = [];
    let healthCalled = false;
    const out = verifyPostRotationHealth("snap-1.json", false, {
      health: () => { healthCalled = true; return HEALTHY; },
      rollback: rollbackStub(calls),
    });
    assert.equal(healthCalled, false);
    assert.deepEqual(calls, ["snap-1.json"]);
    assert.equal(out.rolledBack, true);
    assert.equal(out.postRotationHealth, null);
  });

  it("UNHEALTHY with no snapshot: reports failure, cannot revert", () => {
    const calls = [];
    const out = verifyPostRotationHealth(null, true, {
      health: () => UNHEALTHY,
      rollback: rollbackStub(calls),
    });
    assert.equal(calls.length, 0);
    assert.equal(out.rolledBack, false);
    assert.equal(out.healthy, false);
    assert.match(out.output, /no snapshot to revert to/);
  });

  it("revert failure is surfaced, not swallowed", () => {
    const out = verifyPostRotationHealth("snap-1.json", true, {
      health: () => UNHEALTHY,
      rollback: () => ({ ok: false, output: "boom", revertedTo: null, snapshotPath: null, timestamp: "t" }),
    });
    assert.equal(out.rolledBack, false);
    assert.equal(out.healthy, false);
    assert.match(out.output, /auto-revert failed: boom/);
  });
});

describe("runRotationWithAutoRevert (rotateConfirm wiring)", () => {
  it("snapshots BEFORE rotate, then auto-reverts on UNHEALTHY", async () => {
    const order = [];
    const out = await runRotationWithAutoRevert(true, {
      snapshot: () => { order.push("snapshot"); return "snap-2.json"; },
      rotate: async () => { order.push("rotate"); return { ok: true, output: "rotated" }; },
      health: () => { order.push("health"); return UNHEALTHY; },
      rollback: (name) => { order.push(`rollback:${name}`); return { ok: true, output: "restored", revertedTo: name, snapshotPath: name, timestamp: "t" }; },
    });
    assert.deepEqual(order, ["snapshot", "rotate", "health", "rollback:snap-2.json"]);
    assert.equal(out.ok, false);
    assert.equal(out.rolledBack, true);
    assert.equal(out.rollbackSnapshot, "snap-2.json");
    assert.equal(out.postRotationHealth.status, "UNHEALTHY");
  });

  it("healthy rotation: snapshot+rotate+health, no rollback, ok=true", async () => {
    const order = [];
    const out = await runRotationWithAutoRevert(true, {
      snapshot: () => { order.push("snapshot"); return "snap-3.json"; },
      rotate: async () => { order.push("rotate"); return { ok: true }; },
      health: () => { order.push("health"); return HEALTHY; },
      rollback: () => { order.push("rollback"); return { ok: true, output: "", revertedTo: null, snapshotPath: null, timestamp: "t" }; },
    });
    assert.deepEqual(order, ["snapshot", "rotate", "health"]);
    assert.equal(out.ok, true);
    assert.equal(out.rolledBack, false);
  });

  it("rotate reports failure: auto-reverts, health never probed", async () => {
    let healthCalled = false;
    const calls = [];
    const out = await runRotationWithAutoRevert(true, {
      snapshot: () => "snap-4.json",
      rotate: async () => ({ ok: false, output: "rpc refused" }),
      health: () => { healthCalled = true; return HEALTHY; },
      rollback: rollbackStub(calls),
    });
    assert.equal(healthCalled, false);
    assert.deepEqual(calls, ["snap-4.json"]);
    assert.equal(out.ok, false);
    assert.match(out.output, /rpc refused/);
  });

  it("autoRollback=false: no snapshot, no health check, no revert", async () => {
    const order = [];
    const out = await runRotationWithAutoRevert(false, {
      snapshot: () => { order.push("snapshot"); return "snap-5.json"; },
      rotate: async () => { order.push("rotate"); return { ok: true, output: "rotated" }; },
      health: () => { order.push("health"); return UNHEALTHY; },
      rollback: () => { order.push("rollback"); return { ok: true, output: "", revertedTo: null, snapshotPath: null, timestamp: "t" }; },
    });
    assert.deepEqual(order, ["rotate"]);
    assert.equal(out.ok, true);
    assert.equal(out.rolledBack, false);
    assert.equal(out.postRotationHealth, null);
  });
});
