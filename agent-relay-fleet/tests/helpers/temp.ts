import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export function makeTempDir(prefix = "arf-test-"): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}
