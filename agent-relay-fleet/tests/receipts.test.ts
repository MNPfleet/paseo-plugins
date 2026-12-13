import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { ReceiptStore } from "../server/receipts";
import { expectArfError } from "./helpers/assert";
import { makeTempDir, removeDir } from "./helpers/temp";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const SEAT_ID = randomUUID();

function reserveInput(key: string, hash = HASH_A) {
  return { key, requestHash: hash, seatId: SEAT_ID, hostRef: "abcd1234", kind: "relay" as const };
}

test("ReceiptStore reserves, completes, and deduplicates by request hash", async (t) => {
  const dataDir = await makeTempDir();
  t.after(() => removeDir(dataDir));
  const store = new ReceiptStore({ dataDir, ttlMs: 60_000 });

  assert.equal((await store.reserve(reserveInput("key-1"))).status, "new");
  const pending = await store.get("key-1");
  assert.equal(pending?.state, "pending");

  await expectArfError(store.reserve(reserveInput("key-1")), "DELIVERY_IN_PROGRESS");
  await expectArfError(store.reserve(reserveInput("key-1", HASH_B)), "IDEMPOTENCY_CONFLICT");

  const completed = await store.complete("key-1", HASH_A, {
    accepted: true,
    messageId: "msg-1",
    verificationStatus: "ack",
    latencyMs: 12,
    newItems: 1,
    ackMatched: true,
  });
  assert.equal(completed.state, "complete");
  assert.equal(completed.messageId, "msg-1");

  const replay = await store.reserve(reserveInput("key-1"));
  assert.equal(replay.status, "complete");
  if (replay.status === "complete") {
    assert.equal(replay.receipt.verificationStatus, "ack");
    assert.equal(replay.receipt.ackMatched, true);
  }
});

test("ReceiptStore expires entries and enforces the entry cap", async (t) => {
  const dataDir = await makeTempDir();
  t.after(() => removeDir(dataDir));
  let nowMs = Date.parse("2026-01-01T00:00:00Z");
  const now = () => new Date(nowMs);
  const store = new ReceiptStore({ dataDir, ttlMs: 1_000, maxEntries: 2, now });

  await store.reserve(reserveInput("key-1"));
  await store.reserve(reserveInput("key-2"));
  await store.reserve(reserveInput("key-3"));

  assert.equal(await store.count(), 2);
  assert.equal(await store.get("key-1"), null);
  assert.ok(await store.get("key-3"));

  nowMs += 2_000;
  assert.equal(await store.get("key-3"), null);
  assert.equal((await store.reserve(reserveInput("key-3"))).status, "new");
});

test("ReceiptStore refuses to reset a corrupt file", async (t) => {
  const dataDir = await makeTempDir();
  t.after(() => removeDir(dataDir));
  const store = new ReceiptStore({ dataDir, ttlMs: 60_000 });
  await writeFile(path.join(dataDir, "receipts.json"), "{bad", { mode: 0o600 });

  await expectArfError(store.get("key-1"), "RECEIPTS_CORRUPT");
});
