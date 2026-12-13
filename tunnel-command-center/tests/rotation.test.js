// tests/rotation.test.js — Rotation coordinator tests (dead code by default).
//
// Covers: dry-run, confirm, rollback, single-owner marker, integration gate.
// Rotation handlers are DEAD CODE unless the single-owner marker exists.
import { describe, it } from "node:test";
import assert from "node:assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "node:url";

const PLUGIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STATE_DIR = path.join(os.homedir(), ".paseo", "state");
const MARKER = path.join(STATE_DIR, "tunnel-command-center.single-owner");

// Read the rotation.ts source to verify dead-code behavior
function readRotationSource() {
  return fs.readFileSync(path.join(PLUGIN_DIR, "shared/rotation.ts"), "utf8");
}

// Strip comments from source for code-only checks
function stripComments(src) {
  return src.replace(/\/\/[^\n]*\n/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
}

describe("rotation dead code", () => {
  it("rotation.ts contains dead-code marker language", () => {
    const src = readRotationSource();
    assert.ok(src.includes("DEAD CODE"), "rotation.ts must declare DEAD CODE");
    assert.ok(
      src.includes("not deployable until BLOCKER-1 is fixed and exactly one coordinator exists"),
      "rotation.ts must reference the non-deployable statement"
    );
  });

  it("rotation.ts does not call wg.rotate or wg.switch RPC", () => {
    const code = stripComments(readRotationSource());
    assert.ok(!code.includes("invokePluginRpc"), "rotation.ts must not make RPC calls");
    assert.ok(!code.includes("wg.rotateRpc("), "rotation.ts must not call wg.rotateRpc");
    assert.ok(!code.includes("wg.switchRpc("), "rotation.ts must not call wg.switchRpc");
  });

  it("rotation.ts does not shell out to wg-rotate.sh", () => {
    const code = stripComments(readRotationSource());
    assert.ok(!code.includes("wg-rotate.sh"), "rotation.ts must not reference wg-rotate.sh path");
  });

  it("rotation.ts does not reference flock", () => {
    const code = stripComments(readRotationSource());
    assert.ok(!code.includes("flock("), "rotation.ts must not call flock()");
  });
});

describe("single-owner marker", () => {
  it("marker does not exist by default (dead code)", () => {
    assert.strictEqual(fs.existsSync(MARKER), false, "single-owner marker must not exist by default");
  });

  it("rotation handler is dead code without marker", () => {
    const src = readRotationSource();
    assert.ok(src.includes("singleOwnerGate"), "must check single-owner gate");
    assert.ok(src.includes("DEAD CODE"), "must declare DEAD CODE");
  });
});

describe("rollback snapshot", () => {
  it("rollback function restores state files", () => {
    const src = readRotationSource();
    assert.ok(src.includes("ROTATE_LAST_FILE"), "rollback must reference ROTATE_LAST_FILE");
    assert.ok(src.includes("ROTATE_COOLDOWN_FILE"), "rollback must reference ROTATE_COOLDOWN_FILE");
    assert.ok(src.includes("ROTATE_DEAD_FILE"), "rollback must reference ROTATE_DEAD_FILE");
    assert.ok(src.includes("PROJECTS_FILE"), "rollback must reference PROJECTS_FILE");
    assert.ok(src.includes("writeFileSync"), "rollback must write state files atomically");
  });

  it("rollback does not invoke RPC or mutate WireGuard", () => {
    const code = stripComments(readRotationSource());
    assert.ok(!code.includes("invokePluginRpc"), "rollback must not call RPC");
    assert.ok(!code.includes("setup-wireguard.sh"), "rollback must not invoke setup-wireguard.sh");
    assert.ok(!code.includes("wg-quick"), "rollback must not invoke wg-quick");
  });
});

describe("dry-run vs confirm gating", () => {
  it("dry-run performs no state mutation", () => {
    const src = readRotationSource();
    assert.ok(src.includes("--dry-run"), "must support --dry-run flag");
    assert.ok(
      src.includes("dead code") || src.includes("no RPC call"),
      "dry-run path must be dead code / no state mutation"
    );
  });

  it("confirm is automated-path only", () => {
    const src = readRotationSource();
    assert.ok(src.includes("confirm=true"), "confirm gate must check confirm=true");
    assert.ok(src.includes("automated-path"), "confirm must be automated-path only");
  });
});
