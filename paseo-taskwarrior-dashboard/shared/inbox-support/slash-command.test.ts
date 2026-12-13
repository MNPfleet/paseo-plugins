import test from "node:test";
import assert from "node:assert/strict";
import { parseInboxCommand } from "./slash-command.ts";

test("whitespace-only args trim to empty (stars agent)", () => {
  assert.equal(parseInboxCommand("   ").text, "");
});

test("scratch text preserved trimmed as typed", () => {
  assert.equal(parseInboxCommand("  buy milk ").text, "buy milk");
});
