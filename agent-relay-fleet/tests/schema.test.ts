import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  HostSchema,
  SeatLabelSchema,
  UuidSchema,
  isEllisLabel,
  normalizeLabel,
  normalizeRuntimeStatus,
} from "../shared/schema";

test("normalizeLabel collapses whitespace and lowercases", () => {
  assert.equal(normalizeLabel("  Ellis   Prime  "), "ellis prime");
  assert.equal(normalizeLabel("Relay\tWest"), "relay west");
});

test("isEllisLabel catches exact, spaced, hyphenated, and underscored Ellis labels", () => {
  assert.equal(isEllisLabel("ellis"), true);
  assert.equal(isEllisLabel("ellis prime"), true);
  assert.equal(isEllisLabel("ellis-2"), true);
  assert.equal(isEllisLabel("ellis_2"), true);
  assert.equal(isEllisLabel("ellisian"), false);
  assert.equal(isEllisLabel("not ellis"), false);
});

test("HostSchema accepts local, host:port, and http(s) endpoints", () => {
  for (const host of ["local", "host:7777", "https://example.com:8443", "10.0.0.5:9000"]) {
    assert.equal(HostSchema.safeParse(host).success, true, host);
  }
});

test("HostSchema rejects option-like, whitespace, and control-character hosts", () => {
  for (const host of ["-evil", "host name", "host\nname", "", "   "]) {
    assert.equal(HostSchema.safeParse(host).success, false, JSON.stringify(host));
  }
});

test("SeatLabelSchema bounds labels and rejects control characters", () => {
  assert.equal(SeatLabelSchema.safeParse("Ellis").success, true);
  assert.equal(SeatLabelSchema.safeParse("").success, false);
  assert.equal(SeatLabelSchema.safeParse("x".repeat(81)).success, false);
  assert.equal(SeatLabelSchema.safeParse("bad\u0000label").success, false);
});

test("UuidSchema requires a canonical UUID", () => {
  assert.equal(UuidSchema.safeParse(randomUUID()).success, true);
  assert.equal(UuidSchema.safeParse("not-a-uuid").success, false);
});

test("normalizeRuntimeStatus maps known statuses and falls back to unknown", () => {
  assert.equal(normalizeRuntimeStatus(" RUNNING "), "running");
  assert.equal(normalizeRuntimeStatus("idle"), "idle");
  assert.equal(normalizeRuntimeStatus("weird"), "unknown");
  assert.equal(normalizeRuntimeStatus(null), "unknown");
  assert.equal(normalizeRuntimeStatus(42), "unknown");
});
