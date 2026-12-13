import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ArfError } from "./errors";

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export function expandHome(value: string, home = os.homedir()): string {
  if (value === "~") return home;
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return path.join(home, value.slice(2));
  }
  return value;
}

/**
 * Resolve and validate the plugin data directory. The purge path only deletes known files, but a
 * data directory equal to `/`, a home directory, or another broad root is still refused.
 */
export function resolveDataDir(raw: string, home = os.homedir()): string {
  if (typeof raw !== "string" || raw.trim().length === 0 || raw.length > 512) {
    throw new ArfError("DATA_DIR_INVALID", "dataDir must be a non-empty path");
  }
  if (CONTROL_CHARS.test(raw)) {
    throw new ArfError("DATA_DIR_INVALID", "dataDir must not contain control characters");
  }
  const expanded = expandHome(raw.trim(), home);
  if (!path.isAbsolute(expanded)) {
    throw new ArfError("DATA_DIR_INVALID", "dataDir must be absolute or start with ~");
  }
  const resolved = path.resolve(expanded);
  const root = path.parse(resolved).root;
  if (resolved === root) {
    throw new ArfError("DATA_DIR_INVALID", "dataDir must not be a filesystem root");
  }
  const relative = path.relative(root, resolved);
  if (!relative || relative.split(path.sep).filter(Boolean).length < 2) {
    throw new ArfError("DATA_DIR_INVALID", "dataDir must be at least two levels below a root");
  }
  const dangerous = new Set(
    [
      root,
      home,
      path.dirname(home),
      "/home",
      "/Users",
      "/tmp",
      "/var",
      "/usr",
      "/etc",
      "/opt",
      "/root",
      "/mnt",
      "/media",
    ].map((entry) => path.resolve(entry)),
  );
  if (dangerous.has(resolved)) {
    throw new ArfError("DATA_DIR_INVALID", "dataDir must not be a system or home directory");
  }
  return resolved;
}

export async function ensurePrivateDir(dir: string): Promise<void> {
  try {
    const stat = await fs.lstat(dir);
    if (stat.isSymbolicLink()) {
      throw new ArfError("DATA_DIR_INVALID", "dataDir must not be a symbolic link");
    }
    if (!stat.isDirectory()) {
      throw new ArfError("DATA_DIR_INVALID", "dataDir must be a directory");
    }
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    } else {
      throw error;
    }
  }
  await chmodBestEffort(dir, 0o700);
}

export async function ensurePrivateSubdir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await chmodBestEffort(dir, 0o700);
}

export async function chmodBestEffort(target: string, mode: number): Promise<void> {
  try {
    await fs.chmod(target, mode);
  } catch {
    // Windows and some filesystems do not implement POSIX modes.
  }
}

export async function readTextIfExists(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (error) {
    if (isErrno(error, "ENOENT")) return null;
    throw error;
  }
}

export async function writeFileAtomic(filePath: string, content: string, mode = 0o600): Promise<void> {
  const dir = path.dirname(filePath);
  await ensurePrivateSubdir(dir);
  const tempPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`,
  );
  let handle: FileHandle | undefined;
  try {
    handle = await fs.open(tempPath, "wx", mode);
    await handle.writeFile(content, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fs.rename(tempPath, filePath);
    await chmodBestEffort(filePath, mode);
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await unlinkIfExists(tempPath).catch(() => undefined);
    throw error;
  }
}

/** Create a new file with `wx` (never overwrite) and restrictive permissions. */
export async function writePrivateFile(filePath: string, content: string): Promise<void> {
  await ensurePrivateSubdir(path.dirname(filePath));
  let handle: FileHandle | undefined;
  try {
    handle = await fs.open(filePath, "wx", 0o600);
    await handle.writeFile(content, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await chmodBestEffort(filePath, 0o600);
  } catch (error) {
    if (handle) {
      // The file was created by this call; remove the partial write. When `open` itself
      // failed (for example EEXIST), never unlink a file this call did not create.
      await handle.close().catch(() => undefined);
      await unlinkIfExists(filePath).catch(() => undefined);
    }
    throw error;
  }
}

export async function unlinkIfExists(filePath: string): Promise<boolean> {
  try {
    await fs.unlink(filePath);
    return true;
  } catch (error) {
    if (isErrno(error, "ENOENT")) return false;
    throw error;
  }
}

export async function rmdirIfEmpty(dir: string): Promise<boolean> {
  try {
    await fs.rmdir(dir);
    return true;
  } catch (error) {
    if (isErrno(error, "ENOENT") || isErrno(error, "ENOTEMPTY") || isErrno(error, "EEXIST")) {
      return false;
    }
    throw error;
  }
}

export async function listDirIfExists(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch (error) {
    if (isErrno(error, "ENOENT")) return [];
    throw error;
  }
}

export function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}
