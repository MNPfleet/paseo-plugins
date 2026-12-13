import path from "node:path";
import { ensureDir, listDir, readJsonMaybe, writeAtomic } from "./files";

export interface AgentOwnershipRecord {
  agentId: string;
  swarmId: string;
  seat: string;
  generation: number;
  installationId: string;
  nonce: string;
  status: "spawned" | "archived" | "failed";
  createdAt: string;
  updatedAt: string;
}

/**
 * Durable ledger of every agent this installation created.
 *
 * The archive rule reads only from here: an agent may be archived only when a
 * record exists, its installationId matches, and its status is spawned. A
 * seat record alone is never enough, which is what prevents the swarm from
 * ever archiving another agent's seat (e.g. a second Ellis).
 */
export class OwnershipLedger {
  constructor(private readonly dir: string) {}

  private file(agentId: string): string {
    return path.join(this.dir, `${agentId.replace(/[^a-zA-Z0-9._-]/g, "_")}.json`);
  }

  async init(): Promise<void> {
    await ensureDir(this.dir);
  }

  async record(record: AgentOwnershipRecord): Promise<void> {
    await this.init();
    await writeAtomic(this.file(record.agentId), JSON.stringify(record));
  }

  async get(agentId: string): Promise<AgentOwnershipRecord | null> {
    return readJsonMaybe<AgentOwnershipRecord>(this.file(agentId));
  }

  async list(): Promise<AgentOwnershipRecord[]> {
    await this.init();
    const out: AgentOwnershipRecord[] = [];
    for (const entry of await listDir(this.dir)) {
      if (!entry.endsWith(".json")) continue;
      const record = await readJsonMaybe<AgentOwnershipRecord>(path.join(this.dir, entry));
      if (record) out.push(record);
    }
    return out;
  }

  async mark(agentId: string, status: AgentOwnershipRecord["status"], at: string): Promise<AgentOwnershipRecord | null> {
    const record = await this.get(agentId);
    if (!record) return null;
    const updated: AgentOwnershipRecord = { ...record, status, updatedAt: at };
    await this.record(updated);
    return updated;
  }

  async owns(agentId: string, installationId: string): Promise<boolean> {
    const record = await this.get(agentId);
    return Boolean(record && record.installationId === installationId && record.status === "spawned");
  }
}
