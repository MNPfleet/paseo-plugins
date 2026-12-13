// tests/dual-writer.test.js — Dual-writer gate decision (production code).
//
// Exercises the REAL parseDualWriter() in shared/safety.ts (the pure
// decision used by checkDualWriter) against synthetic plugin lists,
// including the live-host case: paseo-wg-unified enabled instead of
// paseo-wg. No daemon call is made here.
import { describe, it } from "node:test";
import assert from "node:assert";

import { parseDualWriter, LEGACY_WRITER_PLUGIN_IDS } from "../shared/safety.ts";

const on = (id) => ({ id, enabled: true, status: "running" });
const off = (id) => ({ id, enabled: false, status: "disabled" });
const LANE_A = "tunnel-command-center";

describe("parseDualWriter (production)", () => {
  it("legacy writer ids cover paseo-wg and paseo-wg-unified", () => {
    assert.deepEqual([...LEGACY_WRITER_PLUGIN_IDS], ["paseo-wg", "paseo-wg-unified"]);
  });

  it("paseo-wg + Lane A enabled => dual writer refused", () => {
    const out = parseDualWriter([on("paseo-wg"), on(LANE_A)]);
    assert.equal(out.bothEnabled, true);
    assert.equal(out.paseoWgEnabled, true);
    assert.equal(out.laneAEnabled, true);
    assert.match(out.reason, /dual writer/);
  });

  it("paseo-wg-unified + Lane A enabled => dual writer refused (live-host case)", () => {
    const out = parseDualWriter([on("paseo-wg-unified"), on(LANE_A)]);
    assert.equal(out.bothEnabled, true);
    assert.match(out.reason, /paseo-wg-unified/);
  });

  it("unified writer alone (Lane A absent) => no conflict yet", () => {
    const out = parseDualWriter([on("paseo-wg-unified")]);
    assert.equal(out.paseoWgEnabled, true);
    assert.equal(out.laneAEnabled, false);
    assert.equal(out.bothEnabled, false);
  });

  it("both writers disabled => no conflict", () => {
    const out = parseDualWriter([off("paseo-wg"), off("paseo-wg-unified"), off(LANE_A)]);
    assert.equal(out.bothEnabled, false);
    assert.equal(out.reason, "no dual writer conflict");
  });

  it("running status alone counts as enabled even without enabled flag", () => {
    const out = parseDualWriter([{ id: "paseo-wg-unified", status: "running" }, { id: LANE_A, status: "running" }]);
    assert.equal(out.bothEnabled, true);
  });

  it("unrelated plugins do not trip the gate", () => {
    const out = parseDualWriter([on("some-other-plugin"), on(LANE_A)]);
    assert.equal(out.bothEnabled, false);
  });
});
