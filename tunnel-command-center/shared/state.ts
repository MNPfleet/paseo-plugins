// shared/state.ts — State file read/write helpers for the tunnel plugin.
// All state lives under /home/x/.paseo/state and is shared with wg-rotate.sh
// and rate-log-watch. This module reads and writes those files without
// disrupting existing schedules or writers.
import * as fs from "fs";
import * as path from "path";

export const STATE_DIR = "/home/x/.paseo/state";
export const LOG_DIR = path.join(STATE_DIR, "logs");

export const HEALTH_FILE = path.join(STATE_DIR, "wg-tunnel-health.jsonl");
export const ROTATE_LAST_FILE = path.join(STATE_DIR, "wg-rotate.last");
export const ROTATE_COOLDOWN_FILE = path.join(STATE_DIR, "wg-rotate.cooldown-ts");
export const ROTATE_DEAD_FILE = path.join(STATE_DIR, "wg-rotate.dead");
export const ROTATE_LOCK_FILE = path.join(STATE_DIR, "wg-rotate.lock");
export const PROJECTS_FILE = path.join(STATE_DIR, "wg-projects.json");
export const LAST_IP_FILE = path.join(STATE_DIR, "wg-tunnel-health.last-ip");
export const RATE_LOG_WATCH_FILE = path.join(STATE_DIR, "rate-log-watch.jsonl");
export const SCHEDULE_RATE_LIMIT_FILE = path.join(STATE_DIR, "wg-schedule-rate-limit.jsonl");

export const WG_ROTATE_SCRIPT = "/home/x/.local/bin/wg-rotate.sh";

// ---------------------------------------------------------------------------
// Atomic file write (write to temp, then mv). Prevents torn state files.
// ---------------------------------------------------------------------------

export function atomicWrite(target: string, value: string): void {
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, value, { mode: 0o600 });
  fs.renameSync(tmp, target);
  try {
    fs.chmodSync(target, 0o600);
  } catch {
    // best-effort
  }
}

export function atomicWriteJson(target: string, value: unknown): void {
  atomicWrite(target, JSON.stringify(value, null, 2) + "\n");
}

// ---------------------------------------------------------------------------
// Health history (append-only JSONL)
// ---------------------------------------------------------------------------

export interface HealthEntry {
  ts: string;
  activeTunnel: string;
  cooldownRemainingS: number;
  exitIp: string;
  routesOk: boolean;
  statusOk: boolean;
  notes: string;
  exitIpV6?: string;
  tunnelFunctional?: boolean;
}

export function readHealthHistory(limit = 50): HealthEntry[] {
  if (!fs.existsSync(HEALTH_FILE)) return [];
  const content = fs.readFileSync(HEALTH_FILE, "utf8");
  const lines = content.split("\n").filter(Boolean);
  const entries: HealthEntry[] = [];
  for (const line of lines) {
    try {
      entries.push(JSON.parse(line));
    } catch {
      // skip corrupt lines
    }
  }
  return entries.slice(-limit);
}

export function appendHealthEntry(entry: Omit<HealthEntry, "ts">): void {
  const record: HealthEntry = { ...entry, ts: new Date().toISOString() };
  fs.mkdirSync(LOG_DIR, { recursive: true });
  atomicWrite(HEALTH_FILE, fs.existsSync(HEALTH_FILE)
    ? fs.readFileSync(HEALTH_FILE, "utf8") + JSON.stringify(record) + "\n"
    : JSON.stringify(record) + "\n");
}

// ---------------------------------------------------------------------------
// Rotation state files
// ---------------------------------------------------------------------------

export function readRotateLast(): string | null {
  try {
    return fs.readFileSync(ROTATE_LAST_FILE, "utf8").trim() || null;
  } catch {
    return null;
  }
}

export function readCooldownRemaining(): number {
  try {
    const content = fs.readFileSync(ROTATE_COOLDOWN_FILE, "utf8").trim();
    const last = parseInt(content, 10);
    if (isNaN(last)) return 0;
    const now = Math.floor(Date.now() / 1000);
    const age = now - last;
    const COOLDOWN_SECONDS = 480;
    return age < COOLDOWN_SECONDS ? COOLDOWN_SECONDS - age : 0;
  } catch {
    return 0;
  }
}

export function readDeadProfiles(): string[] {
  try {
    const content = fs.readFileSync(ROTATE_DEAD_FILE, "utf8");
    return content.split("\n").map((l) => l.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

export function readProjects(): unknown {
  try {
    return JSON.parse(fs.readFileSync(PROJECTS_FILE, "utf8"));
  } catch {
    return { version: 1, projects: {}, allocatedProfiles: [], allocatedTables: [], nextTableId: 100 };
  }
}

export function readLastIp(): string | null {
  try {
    return fs.readFileSync(LAST_IP_FILE, "utf8").trim() || null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Snapshot for rollback
// ---------------------------------------------------------------------------

export interface RotationSnapshot {
  createdAt: string;
  wgRotateLast: string | null;
  wgRotateCooldownTs: string | null;
  wgRotateDead: string[];
  wgProjects: unknown;
}

const SNAPSHOT_DIR = path.join(STATE_DIR, "tunnel-command-center-snapshots");

export function snapshotRotationState(): RotationSnapshot {
  fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
  const snapshot: RotationSnapshot = {
    createdAt: new Date().toISOString(),
    wgRotateLast: readRotateLast(),
    wgRotateCooldownTs: readRotateLast() !== null
      ? (() => {
          try { return fs.readFileSync(ROTATE_COOLDOWN_FILE, "utf8").trim(); } catch { return null; }
        })()
      : null,
    wgRotateDead: readDeadProfiles(),
    wgProjects: readProjects(),
  };
  const snapFile = path.join(SNAPSHOT_DIR, `snapshot-${Date.now()}.json`);
  atomicWriteJson(snapFile, snapshot);
  return snapshot;
}

export function listSnapshots(): string[] {
  try {
    return fs.readdirSync(SNAPSHOT_DIR)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

export function readSnapshot(fileName: string): RotationSnapshot | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(SNAPSHOT_DIR, fileName), "utf8"));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Lock helpers (flock on wg-rotate.lock is done by wg-rotate.sh itself;
// this module only reports lock file existence/path)
// ---------------------------------------------------------------------------

export function lockFilePath(): string {
  return ROTATE_LOCK_FILE;
}

export function lockFileExists(): boolean {
  return fs.existsSync(ROTATE_LOCK_FILE);
}

// ---------------------------------------------------------------------------
// Ensure directories exist with tight permissions
// ---------------------------------------------------------------------------

export function ensureStateDirs(): void {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.mkdirSync(LOG_DIR, { recursive: true });
  try { fs.chmodSync(STATE_DIR, 0o700); } catch {}
  try { fs.chmodSync(LOG_DIR, 0o700); } catch {}
}
