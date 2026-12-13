import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";

// Resolve the real proxy script before HOME is redirected.
const REAL_PROXY_SCRIPT = join(
  homedir(),
  ".hermes",
  "profiles",
  "opencode-bot",
  "bin",
  "opencode-proxy.py"
);

// Every test file gets its own HOME so STATE_FILE / PROXY_SCRIPT resolve off the real tree.
const root = mkdtempSync(join(tmpdir(), "rol-mgr-"));
const home = join(root, "home");
process.env.HOME = home;

mkdirSync(join(home, ".paseo"), { recursive: true });
mkdirSync(join(home, ".hermes", "profiles", "opencode-bot", "bin"), { recursive: true });
assert.ok(existsSync(REAL_PROXY_SCRIPT), `proxy script missing: ${REAL_PROXY_SCRIPT}`);
copyFileSync(
  REAL_PROXY_SCRIPT,
  join(home, ".hermes", "profiles", "opencode-bot", "bin", "opencode-proxy.py")
);

const STATE_FILE = join(home, ".paseo", "opencode-rate-limit-state.json");
const { manager } = await import("../server/manager.ts");

const PROJECTS = ["t-ports-1", "t-ports-2", "t-ports-3", "t-dup", "t-list", "t-auto", "t-life", "t-re", "t-persist"];

function stopListed(ids: string[]) {
  for (const id of ids) {
    try {
      manager.stopProxy(id);
    } catch {
      // unknown / already stopped is fine
    }
  }
}

async function waitForStatus(projectId: string, expected: string, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let last: { status: string; url?: string } | null = null;
  while (Date.now() < deadline) {
    last = manager.getProxyUrl(projectId);
    if (last.status === expected) return last;
    await new Promise((r) => setTimeout(r, 30));
  }
  return last as { status: string; url?: string };
}

test("opencode-rate-limit.manager: allocates ports starting at 49600 and increments", () => {
  const a = manager.assignProject("t-ports-1", { autoStart: false });
  assert.equal(a.port, 49600);
  assert.equal(a.ip, "0.0.0.0");
  assert.equal(a.url, "http://127.0.0.1:49600");
  assert.equal(a.status, "stopped");

  const b = manager.assignProject("t-ports-2", { port: 50030, ip: "10.0.0.1", autoStart: false });
  assert.equal(b.port, 50030);
  assert.equal(b.ip, "10.0.0.1");
  assert.equal(b.url, "http://10.0.0.1:50030");

  const c = manager.assignProject("t-ports-3", { autoStart: false });
  assert.equal(c.port, 49601); // an explicit port does not advance the auto-allocating counter

  stopListed(["t-ports-1", "t-ports-2", "t-ports-3"]);
});

test("opencode-rate-limit.manager: rejects duplicate project assignment", () => {
  manager.assignProject("t-dup", { autoStart: false });
  assert.throws(() => manager.assignProject("t-dup", { autoStart: false }), /already has a proxy assigned/);
  manager.stopProxy("t-dup");
});

test("opencode-rate-limit.manager: unknown project errors and unknown url", () => {
  assert.throws(() => manager.startProxy("no-such-project"), /not found/);
  assert.throws(() => manager.stopProxy("no-such-project"), /not found/);
  const unknown = manager.getProxyUrl("no-such-project");
  assert.equal(unknown.status, "unknown");
  assert.equal(unknown.url, undefined);
});

test("opencode-rate-limit.manager: listProjects reports stopped with no url until started", () => {
  manager.assignProject("t-list", { autoStart: false });
  const listed = manager.listProjects().find((p) => p.projectId === "t-list");
  assert.ok(listed, "t-list should appear in listProjects");
  assert.equal(listed.status, "stopped");
  assert.equal(listed.url, undefined);
  manager.stopProxy("t-list");
});

test("opencode-rate-limit.manager: autoStart: false spawns no process", () => {
  const p = manager.assignProject("t-auto", { autoStart: false });
  assert.equal(p.status, "stopped");
  assert.equal(manager.getProxyUrl("t-auto").status, "stopped");
  manager.stopProxy("t-auto");
});

test("opencode-rate-limit.manager: startProxy spawns the proxy and flips status to running", async () => {
  const cfg = manager.assignProject("t-life", { autoStart: false });
  const started = manager.startProxy("t-life");
  assert.equal(started.status, "running");

  const info = await waitForStatus("t-life", "running");
  assert.equal(info.status, "running");
  assert.equal(info.url, `http://127.0.0.1:${cfg.port}`);

  manager.stopProxy("t-life");
  const stopped = await waitForStatus("t-life", "stopped");
  assert.equal(stopped.status, "stopped");
});

test("opencode-rate-limit.manager: startProxy on an already running project stays running", async () => {
  manager.assignProject("t-re", { autoStart: true });
  await waitForStatus("t-re", "running");
  const again = manager.startProxy("t-re");
  assert.equal(again.status, "running");
  manager.stopProxy("t-re");
});

test("opencode-rate-limit.manager: state persists to disk and reloads into a new manager instance", () => {
  manager.assignProject("t-persist", { port: 49999, autoStart: false });
  assert.ok(existsSync(STATE_FILE), "state file should be written on assign");
  const persisted = JSON.parse(readFileSync(STATE_FILE, "utf-8"));
  assert.equal(persisted.projects["t-persist"].port, 49999);
  assert.equal(persisted.projects["t-persist"].ip, "0.0.0.0");

  const reloaded = new manager.constructor();
  const found = reloaded.listProjects().find((p) => p.projectId === "t-persist");
  assert.ok(found, "t-persist should survive reload");
  assert.equal(found.port, 49999);
  assert.equal(found.status, "stopped");

  // Corrupt state is tolerated rather than fatal.
  writeFileSync(STATE_FILE, "{ not valid json {");
  const tolerant = new manager.constructor();
  assert.ok(Array.isArray(tolerant.listProjects()));

  // Missing state file is tolerated too.
  rmSync(STATE_FILE, { force: true });
  const fresh = new manager.constructor();
  assert.deepEqual(fresh.listProjects(), []);

  manager.stopProxy("t-persist");
});

test("opencode-rate-limit.manager: cleans up temp home tree", () => {
  stopListed(PROJECTS);
  rmSync(root, { recursive: true, force: true });
  assert.ok(!existsSync(root));
});
