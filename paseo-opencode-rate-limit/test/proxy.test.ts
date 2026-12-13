import { strict as assert } from "node:assert";
import { test } from "node:test";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";

const root = mkdtempSync(join(tmpdir(), "rol-proxy-"));
const bindir = join(root, "bin");
mkdirSync(bindir, { recursive: true });

// Fake OpenCode CLI: ignores args, emits a fixed response, exits 0.
writeFileSync(join(bindir, "opencode"), "#!/bin/sh\necho MODEL_TEST_OK\n", { mode: 0o755 });
chmodSync(join(bindir, "opencode"), 0o755);

const proxyPy = join(root, "proxy.py");
copyFileSync(join(process.cwd(), "bin", "opencode-proxy.py"), proxyPy);

const env = {
  ...process.env,
  PATH: `${bindir}:${process.env.PATH ?? ""}`,
  OPENAI_PROXY_PORT: "49900",
  OPENAI_PROXY_IP: "127.0.0.1",
  OPENAI_PROXY_OPCODE: "opencode",
  OPENAI_PROXY_MODEL: "opencode/nemotron-3.5-lightning-free",
};

const proxy = spawn("python3", [proxyPy], { env, stdio: ["ignore", "pipe", "pipe"] });

async function waitForListening(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch("http://127.0.0.1:49900/v1/models", { signal: AbortSignal.timeout(1000) });
      if (res.ok) return await res.json();
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("proxy did not start listening on http://127.0.0.1:49900");
}

const models = await waitForListening();

test("opencode-rate-limit.proxy: GET /v1/models advertises all known free models", () => {
  assert.equal(models.object, "list");
  assert.ok(Array.isArray(models.data));
  assert.equal(models.data.length, 12);
  const ids = models.data.map((m: { id: string }) => m.id);
  assert.ok(ids.includes("opencode/nemotron-3.5-lightning-free"));
  assert.ok(ids.includes("opencode/big-pickle"));
  assert.ok(ids.every((id: string) => typeof id === "string" && id.startsWith("opencode/")));
  for (const m of models.data) {
    assert.equal(m.object, "model");
    assert.equal(m.owned_by, "opencode-free");
  }
});

test("opencode-rate-limit.proxy: POST /v1/chat/completions (non-stream) returns opencode output", async () => {
  const res = await fetch("http://127.0.0.1:49900/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "opencode/nemotron-3.5-lightning-free",
      stream: false,
      messages: [{ role: "user", content: "say something" }],
    }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/json");
  const body = await res.json();
  assert.equal(body.object, "chat.completion");
  assert.equal(body.choices[0].message.role, "assistant");
  assert.equal(body.choices[0].message.content, "MODEL_TEST_OK");
  assert.equal(body.choices[0].finish_reason, "stop");
});

test("opencode-rate-limit.proxy: POST /v1/chat/completions (stream) emits SSE with [DONE]", async () => {
  const res = await fetch("http://127.0.0.1:49900/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "opencode/big-pickle",
      stream: true,
      messages: [{ role: "user", content: "stream this" }],
    }),
  });
  assert.equal(res.status, 200);
  assert.ok(String(res.headers.get("content-type")).includes("text/event-stream"));
  const text = await res.text();
  assert.ok(text.includes("MODEL_TEST_OK"));
  assert.ok(text.includes("data: [DONE]"));
});

test("opencode-rate-limit.proxy: invalid JSON body returns 400", async () => {
  const res = await fetch("http://127.0.0.1:49900/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{ not valid json",
  });
  assert.equal(res.status, 400);
});

test("opencode-rate-limit.proxy: unknown routes return 404", async () => {
  const getRes = await fetch("http://127.0.0.1:49900/nope");
  assert.equal(getRes.status, 404);
  const postRes = await fetch("http://127.0.0.1:49900/nope", { method: "POST" });
  assert.equal(postRes.status, 404);
});

test("opencode-rate-limit.proxy: stops the proxy process and cleans up", () => {
  proxy.kill();
  rmSync(root, { recursive: true, force: true });
  assert.ok(!existsSync(root));
});
