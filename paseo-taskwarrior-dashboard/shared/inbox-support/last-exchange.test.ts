import test from "node:test";
import assert from "node:assert/strict";
import { exchangeFailureReason } from "./last-exchange.ts";

/**
 * `agents.last-exchange.errors` carries a per-agent reason for a failed read. The
 * detail pane used to render a flat "Couldn't load the latest messages." and throw
 * the cause away, so a host outage and an agent with nothing to say looked identical.
 */

test("the host's reason survives to the user", () => {
  assert.equal(exchangeFailureReason(new Error("daemon socket closed")), "daemon socket closed");
});

test("a thrown string is a reason too", () => {
  assert.equal(exchangeFailureReason("daemon socket closed"), "daemon socket closed");
});

test("no usable reason means no detail", () => {
  assert.equal(exchangeFailureReason(null), null);
  assert.equal(exchangeFailureReason(undefined), null);
  assert.equal(exchangeFailureReason(new Error("   ")), null);
  // String(null) is the word "null": a missing error must never render that.
  assert.equal(exchangeFailureReason({ nope: true }), null);
});

test("a runaway reason is bounded like any other detail text", () => {
  const reason = exchangeFailureReason(new Error("x".repeat(5000)));
  assert.ok(reason, "a long reason is still a reason");
  assert.ok((reason as string).length <= 201);
  assert.ok((reason as string).endsWith("…"));
});