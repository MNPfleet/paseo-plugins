import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { chmodBestEffort, isErrno } from "./fs-utils";

export interface TelemetryEvent {
  event: "delivery" | "registry" | "verify" | "scan" | "host" | "purge" | "error";
  outcome?: string;
  code?: string;
  seatId?: string;
  role?: string;
  kind?: string;
  durationMs?: number;
  queueDepth?: number;
  hostRef?: string;
}

export interface TelemetryOptions {
  dataDir: string;
  enabled: boolean;
  maxBytes?: number;
  now?: () => Date;
}

const BASE_NAME = "telemetry.jsonl";
const MAX_PENDING = 500;

/** Stable, non-reversible host reference. Raw endpoints never reach telemetry. */
export function hostRef(host: string): string {
  return createHash("sha256").update(host).digest("hex").slice(0, 8);
}

export class Telemetry {
  private readonly dataDir: string;
  private readonly enabled: boolean;
  private readonly maxBytes: number;
  private readonly now: () => Date;
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;

  constructor(options: TelemetryOptions) {
    this.dataDir = options.dataDir;
    this.enabled = options.enabled;
    this.maxBytes = options.maxBytes ?? 1024 * 1024;
    this.now = options.now ?? (() => new Date());
  }

  record(event: TelemetryEvent): void {
    if (!this.enabled) return;
    if (this.pending >= MAX_PENDING) return;
    this.pending += 1;
    const line = JSON.stringify({
      ts: this.now().toISOString(),
      ...event,
    });
    this.tail = this.tail
      .then(() => this.append(line))
      .catch(() => undefined)
      .finally(() => {
        this.pending = Math.max(0, this.pending - 1);
      });
  }

  async flush(): Promise<void> {
    await this.tail.catch(() => undefined);
  }

  private async append(line: string): Promise<void> {
    const filePath = path.join(this.dataDir, BASE_NAME);
    try {
      let size = 0;
      try {
        size = (await fs.stat(filePath)).size;
      } catch (error) {
        if (!isErrno(error, "ENOENT")) throw error;
      }
      if (size > 0 && size + Buffer.byteLength(line) + 1 > this.maxBytes) {
        await this.rotate();
      }
      await fs.appendFile(filePath, `${line}\n`, { mode: 0o600 });
      await chmodBestEffort(filePath, 0o600);
    } catch {
      // Telemetry is best effort and must never break an operation.
    }
  }

  private async rotate(): Promise<void> {
    const base = path.join(this.dataDir, BASE_NAME);
    const oldest = path.join(this.dataDir, "telemetry.3.jsonl");
    await fs.unlink(oldest).catch(() => undefined);
    for (let index = 2; index >= 1; index -= 1) {
      const source = path.join(this.dataDir, `telemetry.${index}.jsonl`);
      const target = path.join(this.dataDir, `telemetry.${index + 1}.jsonl`);
      await fs.rename(source, target).catch(() => undefined);
    }
    await fs.rename(base, path.join(this.dataDir, "telemetry.1.jsonl")).catch(() => undefined);
  }
}
