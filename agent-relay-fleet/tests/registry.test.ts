import assert from "node:assert/strict";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { SeatRegistry } from "../server/registry";
import { expectArfError } from "./helpers/assert";
import { sampleSeat } from "./helpers/seat";
import { makeTempDir, removeDir } from "./helpers/temp";

test("SeatRegistry persists atomically with private permissions and a backup", async (t) => {
  const dataDir = await makeTempDir();
  t.after(() => removeDir(dataDir));
  const registry = new SeatRegistry({ dataDir });
  const seat = sampleSeat();

  await registry.update((doc) => {
    doc.seats.push(seat);
  });
  assert.equal((await registry.read()).seats.length, 1);
  assert.equal((await stat(path.join(dataDir, "seats.json"))).mode & 0o777, 0o600);
  assert.equal((await stat(dataDir)).mode & 0o777, 0o700);

  const firstRaw = await readFile(path.join(dataDir, "seats.json"), "utf8");
  await registry.update((doc) => {
    doc.seats.push(
      sampleSeat({
        label: "Relay West",
        normalizedLabel: "relay west",
        role: "relay",
        protocol: "relay-only",
      }),
    );
  });

  assert.equal(await readFile(path.join(dataDir, "seats.json.bak"), "utf8"), firstRaw);
  assert.equal((await registry.read()).seats.length, 2);
});

test("SeatRegistry serializes concurrent updates", async (t) => {
  const dataDir = await makeTempDir();
  t.after(() => removeDir(dataDir));
  const registry = new SeatRegistry({ dataDir });

  await Promise.all(
    Array.from({ length: 10 }, (_, index) =>
      registry.update((doc) => {
        doc.seats.push(
          sampleSeat({
            label: `Seat ${index}`,
            normalizedLabel: `seat ${index}`,
          }),
        );
      }),
    ),
  );

  assert.equal((await registry.read()).seats.length, 10);
});

test("SeatRegistry refuses to reset corrupt or schema-invalid files", async (t) => {
  const dataDir = await makeTempDir();
  t.after(() => removeDir(dataDir));
  const registry = new SeatRegistry({ dataDir });

  await writeFile(path.join(dataDir, "seats.json"), "{not json", { mode: 0o600 });
  await expectArfError(registry.read(), "REGISTRY_CORRUPT");
  assert.equal(await readFile(path.join(dataDir, "seats.json"), "utf8"), "{not json");

  await writeFile(path.join(dataDir, "seats.json"), '{"version":2,"seats":[]}', {
    mode: 0o600,
  });
  await expectArfError(registry.read(), "REGISTRY_CORRUPT");
});
