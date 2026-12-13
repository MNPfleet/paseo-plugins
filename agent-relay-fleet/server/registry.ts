import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { SeatSchema } from "../shared/schema";
import type { Seat } from "../shared/schema";
import { ArfError } from "./errors";
import {
  ensurePrivateDir,
  readTextIfExists,
  writeFileAtomic,
} from "./fs-utils";
import { Mutex, withDirLock } from "./lock";

const RegistryDocSchema = z.object({
  version: z.literal(1),
  seats: z.array(SeatSchema),
  updatedAt: z.string().min(1),
});

export type RegistryDoc = z.infer<typeof RegistryDocSchema>;

export interface SeatRegistryOptions {
  dataDir: string;
  now?: () => Date;
}

export class SeatRegistry {
  private readonly dataDir: string;
  private readonly seatsPath: string;
  private readonly backupPath: string;
  private readonly lockDir: string;
  private readonly now: () => Date;
  private readonly mutex = new Mutex();

  constructor(options: SeatRegistryOptions) {
    this.dataDir = options.dataDir;
    this.seatsPath = path.join(options.dataDir, "seats.json");
    this.backupPath = path.join(options.dataDir, "seats.json.bak");
    this.lockDir = path.join(options.dataDir, "locks", "seats.lock");
    this.now = options.now ?? (() => new Date());
  }

  async read(): Promise<RegistryDoc> {
    return this.mutex.run(async () => (await this.loadUnlocked()).doc);
  }

  async update<T>(mutator: (doc: RegistryDoc) => T | Promise<T>): Promise<T> {
    return this.mutex.run(() =>
      withDirLock(this.lockDir, async () => {
        const loaded = await this.loadUnlocked();
        const next: RegistryDoc = {
          version: 1,
          seats: loaded.doc.seats.map((seat) => ({ ...seat })),
          updatedAt: loaded.doc.updatedAt,
        };
        const result = await mutator(next);
        next.updatedAt = this.now().toISOString();
        const parsed = RegistryDocSchema.safeParse(next);
        if (!parsed.success) {
          throw new ArfError("INTERNAL", "Refusing to persist an invalid seat registry");
        }
        await ensurePrivateDir(this.dataDir);
        if (loaded.raw !== null) {
          await writeFileAtomic(this.backupPath, loaded.raw);
        }
        await writeFileAtomic(this.seatsPath, `${JSON.stringify(parsed.data, null, 2)}\n`);
        return result;
      }),
    );
  }

  async stats(): Promise<{ seats: number }> {
    const doc = await this.read();
    return { seats: doc.seats.length };
  }

  private async loadUnlocked(): Promise<{ doc: RegistryDoc; raw: string | null }> {
    const raw = await readTextIfExists(this.seatsPath);
    if (raw === null) {
      return {
        doc: { version: 1, seats: [], updatedAt: this.now().toISOString() },
        raw: null,
      };
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      throw new ArfError(
        "REGISTRY_CORRUPT",
        "seats.json is not valid JSON; refusing to reset it automatically",
      );
    }
    const parsed = RegistryDocSchema.safeParse(parsedJson);
    if (!parsed.success) {
      throw new ArfError(
        "REGISTRY_CORRUPT",
        "seats.json does not match the seat registry schema; refusing to reset it automatically",
      );
    }
    return { doc: parsed.data, raw };
  }
}

export function emptyRegistry(now = new Date()): RegistryDoc {
  return { version: 1, seats: [], updatedAt: now.toISOString() };
}

export function cloneSeat(seat: Seat): Seat {
  return { ...seat };
}

export async function registryFileExists(dataDir: string): Promise<boolean> {
  try {
    await fs.access(path.join(dataDir, "seats.json"));
    return true;
  } catch {
    return false;
  }
}
