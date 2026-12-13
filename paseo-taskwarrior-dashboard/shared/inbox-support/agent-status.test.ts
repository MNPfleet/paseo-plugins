import test from "node:test";
import assert from "node:assert/strict";
import { describeAgentLookupError, describeAgentStatus } from "./agent-status.ts";

/**
 * The user-visible half of the missing/unknown split. `missing` means the agent
 * is gone, which is worth a danger badge. `unknown` means WE could not ask, and
 * rendering that as "Unavailable" would blame the agent for our outage.
 */

test("missing still reads as a danger Unavailable", () => {
  assert.deepEqual(describeAgentStatus("missing", undefined), {
    label: "Unavailable",
    tone: "danger",
  });
});

test("unknown does NOT read as Unavailable", () => {
  const display = describeAgentStatus("unknown", undefined);
  assert.ok(display);
  assert.notEqual(display.label, "Unavailable");
  assert.notEqual(display.tone, "danger");
});

test("unknown renders even though it has no live data", () => {
  // The regression this pins: the `!live` bail-out used to swallow unknown and
  // leave a blank cell, i.e. a host outage indistinguishable from "nothing to say".
  const display = describeAgentStatus("unknown", null);
  assert.ok(display, "unknown must not fall through to null");
  assert.equal(display?.label, "Host unreachable");
});

test("active and archived are unaffected", () => {
  assert.deepEqual(describeAgentStatus("archived", undefined), { label: "Archived", tone: "warning" });
  assert.deepEqual(describeAgentStatus("active", { status: "running", attention: null }), {
    label: "Running",
    tone: "accent",
  });
});

test("live statuses still win when the state is known", () => {
  assert.deepEqual(describeAgentStatus("active", { status: "error", attention: null }), {
    label: "Error",
    tone: "danger",
  });
  assert.deepEqual(describeAgentStatus("active", { status: "idle", attention: null }), {
    label: "Idle",
    tone: "muted",
  });
});

/**
 * `agents.states.errors` ships per-agent reasons a host lookup failed. The row
 * must be able to say WHY it is retrying without ever turning a transient blip
 * into a danger state, and must say nothing at all when the server sent nothing.
 */

test("a lookup error explains the retry in a neutral tone", () => {
  assert.deepEqual(describeAgentLookupError({ "agent-1": "daemon socket closed" }, "agent-1"), {
    label: "Retrying — daemon socket closed",
    tone: "muted",
  });
});

test("a lookup error never reads as danger", () => {
  const display = describeAgentLookupError({ "agent-1": "daemon socket closed" }, "agent-1");
  assert.notEqual(display?.tone, "danger");
  assert.notEqual(display?.label, "Unavailable");
});

test("another agent's error is not this row's tooltip", () => {
  assert.equal(describeAgentLookupError({ "agent-2": "boom" }, "agent-1"), null);
});

test("no errors map means no tooltip", () => {
  assert.equal(describeAgentLookupError(undefined, "agent-1"), null);
  assert.equal(describeAgentLookupError({}, "agent-1"), null);
});

test("a blank reason is no reason at all", () => {
  assert.equal(describeAgentLookupError({ "agent-1": "   " }, "agent-1"), null);
});

test("an item with no agent id never gets a lookup tooltip", () => {
  assert.equal(describeAgentLookupError({ "agent-1": "boom" }, undefined), null);
  // `item.agentId` is `string | null` on the row, so null must behave like undefined.
  assert.equal(describeAgentLookupError({ "agent-1": "boom" }, null), null);
});