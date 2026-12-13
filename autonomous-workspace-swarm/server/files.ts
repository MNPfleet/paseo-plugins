import { randomBytes } from "node:crypto";
import { open, mkdir, readFile, rename, unlink, readdir, stat, rmdir } from "node:fs/promises";
import path from "node:path";
import { systemClock, type Clock } from "./clock";
import { ErrorCode, SwarmError } from "./errors";

/** Serializes async work in-process. Every shared-state mutation runs through one. */
export class Queue {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

async function fsyncDir(dir: string): Promise<void> {
  try {
    const handle = await open(dir, "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // Directory fsync is best-effort on platforms that refuse it.
  }
}

/**
 * Durably replaces a file: write temp, fsync, rename, fsync the directory.
 * A crash leaves either the old or the new content, never a torn file.
 */
export async function writeAtomic(file: string, data: string | Uint8Array): Promise<void> {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.tmp.${process.pid}.${randomBytes(4).toString("hex")}`;
  const handle = await open(tmp, "w");
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(tmp, file);
  await fsyncDir(path.dirname(file));
}

/** Appends one line with O_APPEND and fsyncs it before resolving. */
export async function appendLineDurable(file: string, line: string): Promise<void> {
  await ensureDir(path.dirname(file));
  const handle = await open(file, "a");
  try {
    await handle.write(`${line.replace(/\n+$/, "")}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}

export async function readJsonMaybe<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Reads a JSONL file, skipping a torn final line (a crash during append).
 * Every other malformed line is surfaced as corruption.
 */
export async function readJsonl<T>(file: string): Promise<T[]> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const lines = raw.split("\n");
  const out: T[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!.trim();
    if (line === "") continue;
    try {
      out.push(JSON.parse(line) as T);
    } catch {
      const isLast = i === lines.length - 1 || lines.slice(i + 1).every((rest) => rest.trim() === "");
      if (isLast) break; // torn tail from a crash mid-append
      throw new Error(`corrupt journal line ${i + 1} in ${path.basename(file)}`);
    }
  }
  return out;
}

export async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

export async function listDir(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function removeFile(file: string): Promise<void> {
  try {
    await unlink(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

// ---------------------------------------------------------------------------
// File lease lock
//
// Mutual exclusion comes from O_EXCL creation (atomic on every filesystem we
// support). Liveness comes from lease expiry plus takeover. Correctness under a
// takeover race comes from fencing tokens: a holder that lost its lock can
// never commit a write, because every commit validates the current token.
// ---------------------------------------------------------------------------

export interface LockOwner {
  holder: string;
  nonce: string;
  term: number;
  fencingToken: number;
  acquiredAt: string;
  heartbeatAt: string;
  expiresAt: string;
}

export interface LockLease {
  readonly owner: LockOwner;
  readonly path: string;
  /** Extends the lease. Returns false when the lock was taken over or released. */
  renew(ttlMs: number): Promise<boolean>;
  /** True when this lease is still the one on disk and unexpired. */
  isHeld(): Promise<boolean>;
  release(): Promise<void>;
}

export class LeaseLock {
  constructor(
    private readonly lockPath: string,
    private readonly clock: Clock = systemClock,
  ) {}

  private ownerFile(): string {
    return `${this.lockPath}/owner.json`;
  }

  private fencingFile(): string {
    return `${this.lockPath}.fencing.json`;
  }

  private async readFencingCounter(): Promise<number> {
    try {
      const record = JSON.parse(await readFile(this.fencingFile(), "utf8")) as { fencingToken?: number };
      return typeof record.fencingToken === "number" ? record.fencingToken : 0;
    } catch {
      return 0;
    }
  }

  private async readOwner(): Promise<LockOwner | null> {
    try {
      return JSON.parse(await readFile(this.ownerFile(), "utf8")) as LockOwner;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      return null; // a partially created lock dir counts as unowned
    }
  }

  /**
   * Tries once to take the lock. Returns null when another live holder owns it.
   * A stale lock is taken over by removing the lock dir and recreating it; only
   * one contender can win the subsequent mkdir.
   *
   * Two rules keep the takeover honest:
   *  - an ownerless dir is only removed when it is old (a fresh one belongs to
   *    a contender that is still writing its owner record);
   *  - fencing tokens persist outside the lock dir, so they never regress.
   */
  async tryAcquire(options: { holder: string; ttlMs: number; term?: number }): Promise<LockLease | null> {
    const nonce = randomBytes(12).toString("hex");
    const now = this.clock.now();
    const existing = await this.readOwner();

    if (existing !== null && Date.parse(existing.expiresAt) > now) {
      return null; // live holder
    }

    if (existing !== null) {
      // Expired. Re-read to narrow the race, then remove the whole lock dir.
      const again = await this.readOwner();
      if (again !== null && again.nonce === existing.nonce && Date.parse(again.expiresAt) <= this.clock.now()) {
        try {
          await unlink(this.ownerFile());
        } catch {
          // someone else already cleaned it
        }
        try {
          await rmdir(this.lockPath);
        } catch {
          // not empty or already gone; fall through to mkdir which decides the winner
        }
      }
    }

    try {
      await mkdir(path.dirname(this.lockPath), { recursive: true });
      await mkdir(this.lockPath, { recursive: false });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        if (existing === null) {
          // Ownerless dir: likely a contender mid-write. Only reap it when old.
          try {
            const info = await stat(this.lockPath);
            if (this.clock.now() - info.mtimeMs > Math.max(10_000, options.ttlMs)) await rmdir(this.lockPath);
          } catch {
            /* a contender already filled or removed it */
          }
        }
        return null;
      }
      throw error;
    }

    const persisted = await this.readFencingCounter();
    const previousToken = Math.max(existing?.fencingToken ?? 0, persisted);
    const fencingToken = previousToken + 1;
    try {
      await writeAtomic(this.fencingFile(), JSON.stringify({ fencingToken }));
    } catch {
      // Losing the counter only weakens monotonicity across crashes; the lock
      // itself is still exclusive, and the in-lock token is still unique.
    }
    const owner: LockOwner = {
      holder: options.holder,
      nonce,
      term: Math.max(options.term ?? existing?.term ?? 1, existing?.term ?? 1),
      fencingToken,
      acquiredAt: this.clock.iso(),
      heartbeatAt: this.clock.iso(),
      expiresAt: new Date(now + options.ttlMs).toISOString(),
    };
    // O_EXCL: if the dir vanished under us, fail instead of writing into a
    // directory someone else recreated.
    const handle = await open(this.ownerFile(), "wx").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST" || error.code === "ENOENT") return null;
      throw error;
    });
    if (!handle) {
      try {
        await rmdir(this.lockPath);
      } catch {
        /* not ours any more */
      }
      return null;
    }
    try {
      await handle.writeFile(JSON.stringify(owner));
      await handle.sync();
    } finally {
      await handle.close();
    }

    return {
      owner,
      path: this.lockPath,
      renew: async (ttlMs: number) => {
        // Open the exact inode, verify its content, then rewrite it. A takeover
        // between check and write cannot corrupt the new holder: we only write
        // when the opened file still carries our nonce.
        let handle;
        try {
          handle = await open(this.ownerFile(), "r+");
        } catch {
          return false;
        }
        try {
          const raw = await handle.readFile("utf8");
          let current: LockOwner;
          try {
            current = JSON.parse(raw) as LockOwner;
          } catch {
            return false;
          }
          if (current.nonce !== owner.nonce) return false;
          const renewed: LockOwner = {
            ...current,
            heartbeatAt: this.clock.iso(),
            expiresAt: new Date(this.clock.now() + ttlMs).toISOString(),
          };
          const payload = Buffer.from(JSON.stringify(renewed));
          await handle.truncate(0);
          await handle.write(payload, 0, payload.length, 0);
          await handle.sync();
          owner.heartbeatAt = renewed.heartbeatAt;
          owner.expiresAt = renewed.expiresAt;
          return true;
        } finally {
          await handle.close();
        }
      },
      isHeld: async () => {
        const current = await this.readOwner();
        return current !== null && current.nonce === owner.nonce && Date.parse(current.expiresAt) > this.clock.now();
      },
      release: async () => {
        const current = await this.readOwner();
        if (current === null || current.nonce !== owner.nonce) return;
        await removeFile(this.ownerFile());
        try {
          await rmdir(this.lockPath);
        } catch {
          // already gone
        }
      },
    };
  }

  /** Acquires with bounded retries. Throws a timeout error when it cannot. */
  async acquire(options: { holder: string; ttlMs: number; term?: number; timeoutMs?: number; retryMs?: number }): Promise<LockLease> {
    const deadline = this.clock.now() + (options.timeoutMs ?? 5000);
    const retryMs = options.retryMs ?? 25;
    for (;;) {
      const lease = await this.tryAcquire(options);
      if (lease) return lease;
      if (this.clock.now() >= deadline) {
        throw new SwarmError(ErrorCode.CONFLICT, `lock busy: ${path.basename(this.lockPath)}`, { retryable: true });
      }
      await sleep(retryMs + Math.floor(Math.random() * retryMs));
    }
  }

  async currentOwner(): Promise<LockOwner | null> {
    return this.readOwner();
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
