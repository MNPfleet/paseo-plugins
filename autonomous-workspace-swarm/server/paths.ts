import path from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { readJsonMaybe, writeAtomic, ensureDir, Queue } from "./files";

/** The Paseo home this plugin's daemon uses. */
export function paseoHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.PASEO_HOME || path.join(homedir(), ".paseo");
}

/** Plugin state lives outside the plugins folder Paseo manages. */
export function pluginDataRoot(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(paseoHome(env), "plugin-data", "command", "swarm");
}

export function swarmDir(dataRoot: string, swarmId: string): string {
  return path.join(dataRoot, "swarms", swarmId);
}

export function agentsLedgerDir(dataRoot: string): string {
  return path.join(dataRoot, "agents");
}

interface InstallationRecord {
  installationId: string;
  createdAt: string;
}

const installationQueue = new Queue();

/**
 * Stable id for this installation (data dir). Seat ownership is recorded
 * against it, so a restarted plugin still recognizes the agents it created and
 * never archives someone else's seat.
 */
export async function loadOrCreateInstallationId(dataRoot: string): Promise<string> {
  return installationQueue.run(async () => {
    await ensureDir(dataRoot);
    const file = path.join(dataRoot, "installation.json");
    const existing = await readJsonMaybe<InstallationRecord>(file);
    if (existing?.installationId) return existing.installationId;
    const record: InstallationRecord = { installationId: randomUUID(), createdAt: new Date().toISOString() };
    await writeAtomic(file, JSON.stringify(record));
    return record.installationId;
  });
}
