import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { addSeat, createHarness } from "./helpers/fleet";

const DELIVERIES = 50;

async function main(): Promise<void> {
  const harness = await createHarness({
    maxConcurrent: 4,
    maxQueue: 100,
    ratePerSecond: 100,
    pollMs: 50,
    ackTimeoutMs: 2_000,
    waitTimeoutMs: 2_000,
  });

  try {
    const { service, cli, dataDir } = harness;
    const { seat } = await addSeat(service, cli, { label: "Ellis", role: "ceo" });
    cli.delayMs = 10;

    const startedAt = Date.now();
    const results = await Promise.all(
      Array.from({ length: DELIVERIES }, (_, index) =>
        service.relaySend({
          seatId: seat.seatId,
          message: `load message ${index}`,
          idempotencyKey: `load-key-${index}-${startedAt}`,
          behavior: "queue",
          urgent: false,
        }),
      ),
    );
    const elapsedMs = Date.now() - startedAt;

    assert.equal(results.length, DELIVERIES);
    assert.equal(
      results.every((result) => result.accepted && result.verification.status === "ack"),
      true,
      "every delivery must be accepted and acknowledged",
    );
    assert.equal(cli.sendCalls.length, DELIVERIES);
    assert.ok(cli.peakActive <= 4, `CLI peak concurrency ${cli.peakActive} exceeded 4`);
    assert.ok(elapsedMs < 30_000, `load smoke took ${elapsedMs}ms`);

    const receiptsRaw = await readFile(path.join(dataDir, "receipts.json"), "utf8");
    const receipts = JSON.parse(receiptsRaw) as { entries: Record<string, unknown> };
    assert.equal(Object.keys(receipts.entries).length, DELIVERIES);
    assert.equal(receiptsRaw.includes("load message"), false);

    console.log(
      JSON.stringify({
        ok: true,
        deliveries: DELIVERIES,
        elapsedMs,
        peakCliConcurrency: cli.peakActive,
        sendCalls: cli.sendCalls.length,
        receipts: Object.keys(receipts.entries).length,
      }),
    );
  } finally {
    await harness.cleanup();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
