import { promises as fs } from "node:fs";
import path from "node:path";
import { ArfError } from "./errors";
import { ensurePrivateSubdir, isErrno } from "./fs-utils";

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Serialize work inside one plugin process without blocking the event loop. */
export class Mutex {
  private tail: Promise<void> = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn, fn);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

export interface DirLockOptions {
  staleMs?: number;
  timeoutMs?: number;
  pollMs?: number;
}

/**
 * A cross-process lock built from an exclusive directory. The lock is held only for short file
 * operations, never while a CLI call is running. A crashed process leaves a stale lock that is
 * removed after `staleMs`.
 */
export async function withDirLock<T>(
  lockDir: string,
  fn: () => Promise<T>,
  options: DirLockOptions = {},
): Promise<T> {
  const staleMs = options.staleMs ?? 30_000;
  const timeoutMs = options.timeoutMs ?? 5_000;
  const pollMs = options.pollMs ?? 50;
  await ensurePrivateSubdir(path.dirname(lockDir));
  const started = Date.now();

  for (;;) {
    try {
      await fs.mkdir(lockDir, { mode: 0o700 });
      break;
    } catch (error) {
      if (!isErrno(error, "EEXIST")) throw error;
      let stale = false;
      try {
        const stat = await fs.stat(lockDir);
        stale = Date.now() - stat.mtimeMs > staleMs;
      } catch (statError) {
        if (isErrno(statError, "ENOENT")) continue;
        throw statError;
      }
      if (stale) {
        await fs.rm(lockDir, { recursive: true, force: true }).catch(() => undefined);
        continue;
      }
      if (Date.now() - started >= timeoutMs) {
        throw new ArfError("REGISTRY_LOCK_TIMEOUT", "Timed out waiting for the plugin data lock");
      }
      await sleep(pollMs);
    }
  }

  try {
    await fs
      .writeFile(
        path.join(lockDir, "owner"),
        JSON.stringify({ pid: process.pid, at: new Date().toISOString() }),
        { mode: 0o600 },
      )
      .catch(() => undefined);
    return await fn();
  } finally {
    await fs.rm(lockDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
