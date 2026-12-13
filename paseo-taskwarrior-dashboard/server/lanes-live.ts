import { execFile } from "node:child_process";
import { z } from "zod";
import { LiveAgentSchema, type LiveAgent } from "../shared/lane-graph.ts";

/**
 * Live reads for the Lanes dashboard.
 *
 * Spec 4: read-only against lanes. That is enforced structurally, not by
 * convention - `isReadOnlyCommand` is an allowlist of exact argv shapes, and
 * nothing else can reach execFile. There is no send, dispatch, approve,
 * archive, stop or reload path anywhere in this module.
 *
 * Every read degrades instead of throwing: a dashboard that goes blank when
 * the daemon blips is the exact "registry went stale" failure spec 4 warns
 * about, so callers get a flag and an empty list and render the staleness.
 */

export type Run = (cmd: string, args: string[]) => Promise<{ ok: boolean; stdout: string; stderr: string }>;

/** The complete set of commands this plugin is ever allowed to execute. */
const READ_ONLY: ReadonlyArray<readonly string[]> = [
  ["ls", "--format", "json"],
  ["permit", "ls", "--format", "json"],
];

export function isReadOnlyCommand(cmd: string, args: readonly string[]): boolean {
  if (cmd !== "paseo") return false;
  return READ_ONLY.some((shape) => shape.length === args.length && shape.every((part, i) => args[i] === part));
}

export function defaultRun(): Run {
  return (cmd, args) =>
    new Promise((resolve) => {
      if (!isReadOnlyCommand(cmd, args)) {
        resolve({ ok: false, stdout: "", stderr: `refused: ${cmd} ${args.join(" ")}` });
        return;
      }
      execFile(cmd, [...args], { timeout: 10_000 }, (error, stdout, stderr) => {
        resolve({ ok: !error, stdout: String(stdout), stderr: String(stderr) });
      });
    });
}

export interface LiveSnapshot {
  agents: LiveAgent[];
  /** True when the read failed. Rendered as staleness, never as an empty fleet. */
  degraded: boolean;
  error: string | null;
  polledAt: string;
}

function text(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Parse a JSON array. `unparseable` means the payload itself was not a JSON
 * array - that is a hard degrade. Individual rows that fail validation are
 * dropped instead, because one odd row must not blank the whole fleet.
 */
function rows(raw: string, schema: z.ZodType): { values: unknown[]; unparseable: boolean } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { values: [], unparseable: true };
  }
  if (!Array.isArray(parsed)) return { values: [], unparseable: true };
  const values: unknown[] = [];
  for (const row of parsed) {
    const result = schema.safeParse(row);
    if (result.success) values.push(result.data);
  }
  return { values, unparseable: false };
}

export async function readLive(run: Run = defaultRun()): Promise<LiveSnapshot> {
  const polledAt = new Date().toISOString();
  let result: { ok: boolean; stdout: string; stderr: string };
  try {
    result = await run("paseo", ["ls", "--format", "json"]);
  } catch (error) {
    return { agents: [], degraded: true, error: text(error), polledAt };
  }
  if (!result.ok) {
    return { agents: [], degraded: true, error: result.stderr || "paseo ls failed", polledAt };
  }
  const { values, unparseable } = rows(result.stdout, LiveAgentSchema);
  // An unreadable payload degrades. Returning it as a healthy empty fleet would
  // render "nobody is seated" instead of "we could not check".
  if (unparseable) {
    return { agents: [], degraded: true, error: "unreadable paseo ls output", polledAt };
  }
  return { agents: values as LiveAgent[], degraded: false, error: null, polledAt };
}

const PendingApprovalSchema = z.object({
  id: z.string(),
  agentId: z.string().optional(),
  toolName: z.string().optional(),
  createdAt: z.string().optional(),
});
export type PendingApproval = z.infer<typeof PendingApprovalSchema>;

export interface ApprovalSnapshot {
  approvals: PendingApproval[];
  degraded: boolean;
  error: string | null;
  polledAt: string;
}

export async function readApprovals(run: Run = defaultRun()): Promise<ApprovalSnapshot> {
  const polledAt = new Date().toISOString();
  let result: { ok: boolean; stdout: string; stderr: string };
  try {
    result = await run("paseo", ["permit", "ls", "--format", "json"]);
  } catch (error) {
    return { approvals: [], degraded: true, error: text(error), polledAt };
  }
  if (!result.ok) {
    return { approvals: [], degraded: true, error: result.stderr || "paseo permit ls failed", polledAt };
  }
  const { values, unparseable } = rows(result.stdout, PendingApprovalSchema);
  if (unparseable) {
    return { approvals: [], degraded: true, error: "unreadable paseo permit ls output", polledAt };
  }
  return { approvals: values as PendingApproval[], degraded: false, error: null, polledAt };
}