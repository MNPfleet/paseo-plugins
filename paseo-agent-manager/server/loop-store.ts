// Persistent loop run state for the agent manager plugin.
// One JSON file per loop ID in the plugin data dir. Atomic write (temp + rename).
// Survives daemon restarts.

import fs from "node:fs";
import path from "node:path";
import { agentLoopStatusOutput } from "../shared/contracts";
import type { AgentLoopStatusOutput } from "../shared/contracts";

export interface LoopState extends AgentLoopStatusOutput {
  schemaVersion: number;
  workspaceId?: string | null;
}

const SCHEMA_VERSION = 1;

export function loopFilePath(dataDir: string, loopId: string): string {
  return path.join(dataDir, `loop-${loopId}.json`);
}

export function readLoopState(dataDir: string, loopId: string): LoopState | null {
  const file = loopFilePath(dataDir, loopId);
  try {
    const raw = fs.readFileSync(file, "utf8");
    const parsed = JSON.parse(raw) as LoopState;
    if (parsed.schemaVersion !== SCHEMA_VERSION) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeLoopState(dataDir: string, state: LoopState): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = loopFilePath(dataDir, state.loopId);
  const tmp = file + ".tmp";
  const payload = JSON.stringify({ ...state, schemaVersion: SCHEMA_VERSION }, null, 2);
  fs.writeFileSync(tmp, payload, "utf8");
  fs.renameSync(tmp, file);
}

export function deleteLoopState(dataDir: string, loopId: string): void {
  const file = loopFilePath(dataDir, loopId);
  try {
    fs.unlinkSync(file);
  } catch {
    // ignore if already gone
  }
}

export function listLoopIds(dataDir: string): string[] {
  try {
    const entries = fs.readdirSync(dataDir);
    return entries
      .filter((e) => e.startsWith("loop-") && e.endsWith(".json"))
      .map((e) => e.slice("loop-".length, -".json".length));
  } catch {
    return [];
  }
}

export function createInitialLoopState(
  loopId: string,
  input: { maxIterations: number; startedAt: string },
): LoopState {
  return {
    schemaVersion: SCHEMA_VERSION,
    loopId,
    status: "running",
    currentIteration: 0,
    maxIterations: input.maxIterations,
    activeDepartment: null,
    lastResult: null,
    agentsTouched: [],
    startedAt: input.startedAt,
    updatedAt: input.startedAt,
    error: null,
  };
}

export function isValidLoopStatus(output: unknown): output is AgentLoopStatusOutput {
  return agentLoopStatusOutput.safeParse(output).success;
}
