import path from "node:path";
import { z } from "zod";
import { HostSchema } from "../shared/schema";
import { ArfError } from "./errors";
import { ensurePrivateDir, readTextIfExists, writeFileAtomic } from "./fs-utils";
import { Mutex, withDirLock } from "./lock";

const HostsDocSchema = z.object({
  version: z.literal(1),
  hosts: z.array(HostSchema).max(100),
  updatedAt: z.string().min(1),
});

type HostsDoc = z.infer<typeof HostsDocSchema>;

export interface HostStoreOptions {
  dataDir: string;
  now?: () => Date;
}

/**
 * Runtime host approvals. `local` is always approved and is not stored. The store is separate
 * from plugin settings because the server-side settings handle is read-only.
 */
export class HostStore {
  private readonly dataDir: string;
  private readonly hostsPath: string;
  private readonly backupPath: string;
  private readonly lockDir: string;
  private readonly now: () => Date;
  private readonly mutex = new Mutex();

  constructor(options: HostStoreOptions) {
    this.dataDir = options.dataDir;
    this.hostsPath = path.join(options.dataDir, "hosts.json");
    this.backupPath = path.join(options.dataDir, "hosts.json.bak");
    this.lockDir = path.join(options.dataDir, "locks", "hosts.lock");
    this.now = options.now ?? (() => new Date());
  }

  async list(): Promise<string[]> {
    return this.mutex.run(async () => (await this.loadUnlocked()).doc.hosts);
  }

  async isApproved(host: string): Promise<boolean> {
    if (host === "local") return true;
    return (await this.list()).includes(host);
  }

  async add(rawHost: string): Promise<string[]> {
    const parsed = HostSchema.safeParse(rawHost);
    if (!parsed.success) throw new ArfError("HOST_INVALID", "Invalid host endpoint");
    const host = parsed.data;
    if (host === "local") return this.list();
    return this.mutex.run(() =>
      withDirLock(this.lockDir, async () => {
        const loaded = await this.loadUnlocked();
        if (!loaded.doc.hosts.includes(host)) {
          if (loaded.doc.hosts.length >= 100) {
            throw new ArfError("HOST_INVALID", "At most 100 remote hosts can be approved");
          }
          loaded.doc.hosts = [...loaded.doc.hosts, host].sort();
          loaded.doc.updatedAt = this.now().toISOString();
          await this.writeUnlocked(loaded.doc, loaded.raw);
        }
        return loaded.doc.hosts;
      }),
    );
  }

  async remove(rawHost: string): Promise<string[]> {
    const parsed = HostSchema.safeParse(rawHost);
    if (!parsed.success) throw new ArfError("HOST_INVALID", "Invalid host endpoint");
    const host = parsed.data;
    if (host === "local") {
      throw new ArfError("HOST_INVALID", "The local host cannot be revoked");
    }
    return this.mutex.run(() =>
      withDirLock(this.lockDir, async () => {
        const loaded = await this.loadUnlocked();
        if (loaded.doc.hosts.includes(host)) {
          loaded.doc.hosts = loaded.doc.hosts.filter((entry) => entry !== host);
          loaded.doc.updatedAt = this.now().toISOString();
          await this.writeUnlocked(loaded.doc, loaded.raw);
        }
        return loaded.doc.hosts;
      }),
    );
  }

  private async loadUnlocked(): Promise<{ doc: HostsDoc; raw: string | null }> {
    const raw = await readTextIfExists(this.hostsPath);
    if (raw === null) {
      return {
        doc: { version: 1, hosts: [], updatedAt: this.now().toISOString() },
        raw: null,
      };
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      throw new ArfError(
        "HOSTS_CORRUPT",
        "hosts.json is not valid JSON; refusing to reset it automatically",
      );
    }
    const parsed = HostsDocSchema.safeParse(parsedJson);
    if (!parsed.success) {
      throw new ArfError(
        "HOSTS_CORRUPT",
        "hosts.json does not match the host approval schema; refusing to reset it automatically",
      );
    }
    return { doc: parsed.data, raw };
  }

  private async writeUnlocked(doc: HostsDoc, previousRaw: string | null): Promise<void> {
    await ensurePrivateDir(this.dataDir);
    if (previousRaw !== null) {
      await writeFileAtomic(this.backupPath, previousRaw);
    }
    await writeFileAtomic(this.hostsPath, `${JSON.stringify(doc, null, 2)}\n`);
  }
}
