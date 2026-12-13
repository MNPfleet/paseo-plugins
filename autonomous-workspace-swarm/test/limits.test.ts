import { describe, expect, it } from "vitest";
import { BoundedQueue, Semaphore, TokenBucket, mapLimited, withTimeout } from "../server/limits";
import { assertNoSecretValues, clampUtf8, resolveWithinRoots } from "../server/guard";
import { redactText, redactValue } from "../server/redact";

describe("limits", () => {
  it("times out and cleans up its abort listener", async () => {
    const controller = new AbortController();
    for (let i = 0; i < 50; i += 1) {
      await expect(withTimeout(new Promise(() => {}), 10, controller.signal, "probe")).rejects.toMatchObject({ code: "E_TIMEOUT" });
    }
    // Node warns at 11 listeners; a leak would show up here.
    expect((controller.signal as unknown as { _events?: { abort?: unknown[] } })._events?.abort?.length ?? 0).toBeLessThanOrEqual(10);
  });

  it("aborts promptly", async () => {
    const controller = new AbortController();
    const pending = withTimeout(new Promise(() => {}), 10_000, controller.signal, "probe");
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "E_ABORTED" });
  });

  it("maps with bounded concurrency and preserves order", async () => {
    let active = 0;
    let peak = 0;
    const results = await mapLimited([1, 2, 3, 4, 5, 6, 7, 8], 3, async (value) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return value * 2;
    });
    expect(results).toEqual([2, 4, 6, 8, 10, 12, 14, 16]);
    expect(peak).toBeLessThanOrEqual(3);
  });

  it("bounds a queue with explicit backpressure", () => {
    const queue = new BoundedQueue<number>(2);
    queue.push(1);
    queue.push(2);
    expect(() => queue.push(3)).toThrowError(/queue is full/);
    expect(queue.drain()).toEqual([1, 2]);
  });

  it("refills a token bucket over time", () => {
    let now = 0;
    const bucket = new TokenBucket(2, 1 / 1000, () => now);
    expect(bucket.take("a").ok).toBe(true);
    expect(bucket.take("a").ok).toBe(true);
    expect(bucket.take("a").ok).toBe(false);
    now = 1000;
    expect(bucket.take("a").ok).toBe(true);
  });

  it("limits semaphore permits and honors abort", async () => {
    const semaphore = new Semaphore(1);
    const release = await semaphore.acquire();
    const controller = new AbortController();
    const waiting = semaphore.acquire(controller.signal);
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ code: "E_ABORTED" });
    release();
    const second = await semaphore.acquire();
    second();
  });
});

describe("guard", () => {
  it("accepts paths inside a root and rejects traversal or outside paths", async () => {
    const root = "/tmp/opencode/swarm-root";
    await expect(resolveWithinRoots(`${root}/a/b`, [root])).resolves.toBe(`${root}/a/b`);
    await expect(resolveWithinRoots(`${root}/../etc/passwd`, [root])).rejects.toMatchObject({ code: "E_FORBIDDEN_PATH" });
    await expect(resolveWithinRoots("/etc/passwd", [root])).rejects.toMatchObject({ code: "E_FORBIDDEN_PATH" });
    await expect(resolveWithinRoots(`${root}/x\0y`, [root])).rejects.toMatchObject({ code: "E_FORBIDDEN_PATH" });
  });

  it("rejects with no configured roots", async () => {
    await expect(resolveWithinRoots("/tmp/x", [])).rejects.toMatchObject({ code: "E_FORBIDDEN_PATH" });
  });

  it("rejects secret values but allows absolute paths", () => {
    expect(() => assertNoSecretValues({ note: "sk-abcdefghijklmnopqrstuvwxyz123456" })).toThrowError(/secret/);
    expect(() => assertNoSecretValues({ tokenPath: "/run/secrets/token" })).not.toThrow();
    expect(() => assertNoSecretValues({ token: "abc123" })).toThrowError(/absolute path/);
    expect(() => assertNoSecretValues({ nested: [{ ok: "hello" }] })).not.toThrow();
  });

  it("clamps utf-8 without splitting code points", () => {
    const clamped = clampUtf8("héllo wörld", 8);
    expect(Buffer.byteLength(clamped.split("…")[0]!, "utf8")).toBeLessThanOrEqual(8);
  });
});

describe("redaction", () => {
  it("scrubs common secret shapes", () => {
    expect(redactText("key sk-abcdefghijklmnopqrstuvwxyz123456 here")).not.toContain("sk-abcdefghijklmnopqrstuvwxyz123456");
    expect(redactText("token=ghp_abcdefghijklmnopqrstuvwxyz0123456789")).toContain("[REDACTED");
    expect(redactText("Authorization: Bearer abcdefghijklmnop")).toBe("Authorization: Bearer [REDACTED]");
    expect(redactText("AWS AKIAIOSFODNN7EXAMPLE")).toContain("[REDACTED:AWS]");
    expect(redactText("-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----")).toBe("[REDACTED:PEM]");
  });

  it("redacts object keys by name and bounds depth", () => {
    const redacted = redactValue({ apiKey: "value", nested: { password: "p", note: "ok" } }) as Record<string, unknown>;
    expect(redacted.apiKey).toBe("[REDACTED]");
    expect((redacted.nested as Record<string, unknown>).password).toBe("[REDACTED]");
    expect((redacted.nested as Record<string, unknown>).note).toBe("ok");
    let deep: unknown = "bottom";
    for (let i = 0; i < 20; i += 1) deep = { deep };
    expect(JSON.stringify(redactValue(deep))).toContain("TRUNCATED");
  });
});
