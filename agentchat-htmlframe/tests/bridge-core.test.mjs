import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import * as core from "../shared/bridge-core.ts";
import { frameMessageSchema } from "../shared/bridge.ts";
import { FRAME_HTML } from "../client/frame-html.ts";

const {
  MAX_MESSAGE_BYTES,
  MAX_PROMPT_CHARS,
  BridgeError,
  assertWithinLimit,
  codeOf,
  createTelemetry,
  displayText,
  isSafeDomain,
  normalizeSubmission,
  safeErrorMessage,
  utf8ByteLength,
  validateCspDomains,
  withTimeout,
  TokenBucket,
  BoundedIdSet,
} = core;

const hasCode = (code) => (error) => error instanceof BridgeError && error.code === code;

test("utf8ByteLength counts 1/2/3/4-byte characters without TextEncoder", () => {
  assert.equal(utf8ByteLength("a"), 1);
  assert.equal(utf8ByteLength("é"), 2);
  assert.equal(utf8ByteLength("中"), 3);
  assert.equal(utf8ByteLength("😀"), 4);
  assert.equal(utf8ByteLength("a😀b"), 6);
});

test("4 MiB cap is enforced in both directions", () => {
  const under = "x".repeat(MAX_MESSAGE_BYTES - 4);
  const over = "x".repeat(MAX_MESSAGE_BYTES + 8);
  assert.ok(assertWithinLimit(under, "in") < MAX_MESSAGE_BYTES);
  assert.ok(assertWithinLimit(under, "out") < MAX_MESSAGE_BYTES);
  assert.throws(() => assertWithinLimit(over, "in"), hasCode("MSG_TOO_LARGE"));
  assert.throws(() => assertWithinLimit(over, "out"), hasCode("MSG_TOO_LARGE"));
  assert.equal(codeOf(new BridgeError("MSG_TOO_LARGE", "too big")), "MSG_TOO_LARGE");
});

test("CSP allows only explicit https/wss origins with hostnames", () => {
  for (const value of ["https://example.com", "https://cdn.example.com:443", "wss://socket.example.com"]) {
    assert.equal(isSafeDomain(value, "connect"), true, value);
  }
  assert.equal(isSafeDomain("https://example.com", "resource"), true);
  assert.equal(isSafeDomain("wss://socket.example.com", "resource"), false);
  for (const bad of [
    "http://example.com",
    "*.example.com",
    "https://127.0.0.1",
    "https://[::1]:443",
    "https://example.com/npm/",
    "https://example.com?x=1",
    "https://",
    " https://example.com",
    '"https://example.com"',
    "ws://example.com",
    "https://localhost",
  ]) {
    assert.equal(isSafeDomain(bad, "connect"), false, bad);
  }
  assert.deepEqual(validateCspDomains([], []), { resourceDomains: [], connectDomains: [] });
  assert.throws(
    () => validateCspDomains(["https://evil.example.com/a/"], []),
    hasCode("CSP_VIOLATION"),
  );
  try {
    validateCspDomains(["https://secret.internal/"], []);
    assert.fail("expected a violation");
  } catch (error) {
    assert.ok(!String(error.message).includes("secret.internal"), "rejected entry must not be logged");
  }
});

test("token bucket is bounded and refills predictably", () => {
  const bucket = new TokenBucket(3, 1, 0);
  assert.equal(bucket.tryTake(0), true);
  assert.equal(bucket.tryTake(0), true);
  assert.equal(bucket.tryTake(0), true);
  assert.equal(bucket.tryTake(0), false);
  assert.equal(bucket.retryAfterMs(0), 1000);
  assert.equal(bucket.tryTake(500), false);
  assert.equal(bucket.tryTake(1000), true);
  assert.ok(bucket.available <= 3);
});

test("dedupe set is bounded and evicts least-recently-used ids", () => {
  const seen = new BoundedIdSet(2);
  seen.add("a");
  seen.add("b");
  assert.equal(seen.has("a"), true);
  seen.add("c");
  assert.equal(seen.has("b"), false);
  assert.equal(seen.has("a"), true);
  assert.equal(seen.size, 2);
  seen.delete("a");
  assert.equal(seen.has("a"), false);
});

test("submission normalization builds a bounded, sanitized checklist prompt", () => {
  const result = normalizeSubmission({
    messageId: "submit-1",
    platform: "web",
    items: [
      { id: "scope", label: "Scope\nconfirmed", checked: true },
      { id: "tests", label: "Tests added", checked: false },
    ],
    note: "line1\u0000line2",
  });
  assert.equal(result.itemCount, 2);
  assert.equal(result.checkedCount, 1);
  assert.match(result.prompt, /- \[x\] Scope confirmed/);
  assert.match(result.prompt, /- \[ \] Tests added/);
  assert.match(result.prompt, /Note: line1 line2/);
  // Newlines between checklist lines are intentional; other controls are not.
  assert.ok(!/[\u0000-\u0009\u000b-\u001f\u007f]/.test(result.prompt));
  assert.ok(result.byteCount > 0);

  assert.throws(
    () => normalizeSubmission({ messageId: "../bad", platform: "web", items: [] }),
    hasCode("INVALID_PAYLOAD"),
  );
  assert.throws(
    () =>
      normalizeSubmission({
        messageId: "dup",
        platform: "web",
        items: [
          { id: "x", label: "A", checked: true },
          { id: "x", label: "B", checked: false },
        ],
      }),
    hasCode("INVALID_PAYLOAD"),
  );

  const large = normalizeSubmission({
    messageId: "large",
    platform: "web",
    items: Array.from({ length: 64 }, (_, index) => ({
      id: `i${index}`,
      label: "L".repeat(200),
      checked: false,
    })),
    note: "N".repeat(2000),
  });
  assert.ok(large.prompt.length <= MAX_PROMPT_CHARS);
  assert.equal(large.prompt.includes("N".repeat(2000)), true);
  assert.equal(large.prompt.split("\n").length, 67); // header + 64 items + blank + note
});

test("RPC timeouts produce a structured, retryable error", async () => {
  await assert.rejects(
    withTimeout(new Promise(() => {}), 5),
    (error) => error.code === "RPC_TIMEOUT" && error.retryable === true,
  );
  assert.match(safeErrorMessage(new BridgeError("RATE_LIMITED", "Backpressure")), /^RATE_LIMITED:/);
  assert.equal(safeErrorMessage(new Error("user payload secret")), "UPSTREAM_ERROR: operation failed");
  assert.equal(displayText("a\u0000b", 3), "a b");
});

test("telemetry records aggregates only, never payloads or ids", () => {
  const telemetry = createTelemetry();
  telemetry.begin();
  telemetry.record("received");
  telemetry.noteBytes("in", 120);
  telemetry.record("rejected", { code: "RATE_LIMITED", bytesIn: 10, latencyMs: 4 });
  telemetry.record("accepted", { bytesOut: 80, latencyMs: 2 });
  telemetry.end();
  const snapshot = telemetry.snapshot();
  assert.equal(snapshot.received, 1);
  assert.equal(snapshot.accepted, 1);
  assert.equal(snapshot.rejected, 1);
  assert.equal(snapshot.rateLimited, 1);
  assert.equal(snapshot.maxInFlight, 1);
  assert.equal(snapshot.byCode.RATE_LIMITED, 1);
  const text = JSON.stringify(snapshot);
  assert.ok(!text.includes("submit-1"));
  assert.ok(!text.includes("prompt"));
  assert.deepEqual(Object.keys(snapshot).sort(), [
    "accepted",
    "byCode",
    "bytesIn",
    "bytesOut",
    "duplicates",
    "maxInFlight",
    "rateLimited",
    "received",
    "rejected",
    "rpcFailures",
    "tooLarge",
    "totalLatencyMs",
  ]);
});

test("frame onMessage allowlist rejects anything but the narrow set", () => {
  const valid = {
    type: "checklist.submit",
    messageId: "submit-1",
    platform: "web",
    items: [{ id: "a", label: "A", checked: true }],
    note: "ok",
  };
  const parsed = frameMessageSchema.safeParse(valid);
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.type, "checklist.submit");

  const rejects = [
    { ...valid, type: "agent.prompt", prompt: "auto send" },
    { ...valid, extra: "field" },
    { ...valid, platform: "windows" },
    { ...valid, items: Array.from({ length: 65 }, (_, i) => ({ id: `i${i}`, label: "A", checked: false })) },
    { type: "frame.ping", messageId: "p1", data: "hidden" },
  ];
  for (const value of rejects) {
    assert.equal(frameMessageSchema.safeParse(value).success, false, JSON.stringify(value.type));
  }
  assert.equal(frameMessageSchema.safeParse({ type: "frame.ping", messageId: "p1" }).success, true);
});

test("frame document honors the safety contract", () => {
  assert.ok(FRAME_HTML.includes("dataset.paseoPlatform"));
  assert.ok(FRAME_HTML.includes("window.parent.postMessage"));
  assert.ok(FRAME_HTML.includes("checklist.submit"));
  assert.ok(!FRAME_HTML.includes("${"), "no runtime interpolation into html");
  assert.doesNotMatch(FRAME_HTML, /localStorage|document\.cookie|window\.open|<form\b|href=|fetch\(|XMLHttpRequest|download|location\./i);
  for (const path of ["client/bridge-client.ts", "client/chat-screen.tsx"]) {
    const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /\.send\(|\.prompt\(|sendPrompt|submitPrompt|sendMessage/i, path);
    assert.doesNotMatch(source, /process\.env|localStorage|document\./, path);
  }
});

test("manifest requires Paseo 0.20.0 or newer", () => {
  const manifest = JSON.parse(readFileSync(new URL("../paseo-plugin.json", import.meta.url), "utf8"));
  assert.equal(manifest.id, "agentchat-htmlframe");
  assert.equal(manifest.requirements.paseo, ">=0.20.0");
});
