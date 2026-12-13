import { execSync } from "child_process";
import type { FileChange, Commit } from "./contracts.shared";

function execGit(args: string, cwd?: string): string {
  const opts: any = { encoding: "utf-8", timeout: 8000 };
  if (cwd) opts.cwd = cwd;
  return execSync(`git ${args}`, opts);
}

function isGitRepo(cwd?: string): boolean {
  try {
    execGit("rev-parse --is-inside-work-tree", cwd);
    return true;
  } catch {
    return false;
  }
}

function getBranch(cwd?: string): string {
  try {
    return execGit("rev-parse --abbrev-ref HEAD", cwd).trim();
  } catch {
    return "";
  }
}

function getAheadBehind(cwd?: string): { ahead: number; behind: number } {
  try {
    const out = execGit("rev-list --left-right --count HEAD...@{upstream}", cwd).trim();
    const [ahead, behind] = out.split(/\s+/).map(Number);
    return { ahead: ahead || 0, behind: behind || 0 };
  } catch {
    return { ahead: 0, behind: 0 };
  }
}

function parseStatus(cwd?: string): { staged: FileChange[]; unstaged: FileChange[]; untracked: FileChange[] } {
  const staged: FileChange[] = [];
  const unstaged: FileChange[] = [];
  const untracked: FileChange[] = [];

  try {
    const statusOut = execGit("status --porcelain=v1", cwd);
    const lines = statusOut.split("\n").filter(Boolean);

    for (const line of lines) {
      const indexStatus = line[0];
      const workStatus = line[1];
      const path = line.slice(3).trim();

      if (indexStatus === "?") {
        untracked.push({ path, status: "untracked", staged: false });
        continue;
      }

      const statusMap: Record<string, FileChange["status"]> = {
        A: "added",
        M: "modified",
        D: "deleted",
        R: "renamed",
      };

      if (indexStatus !== " " && indexStatus !== "?") {
        staged.push({ path, status: statusMap[indexStatus] || "modified", staged: true });
      }
      if (workStatus !== " " && workStatus !== "?") {
        unstaged.push({ path, status: statusMap[workStatus] || "modified", staged: false });
      }
    }
  } catch {
    // ignore
  }

  return { staged, unstaged, untracked };
}

export function handleGetGitStatus(input: { cwd?: string }) {
  const cwd = input.cwd;
  if (!isGitRepo(cwd)) {
    return {
      repo: false,
      branch: undefined,
      ahead: undefined,
      behind: undefined,
      staged: [],
      unstaged: [],
      untracked: [],
      clean: true,
    };
  }

  const branch = getBranch(cwd);
  const { ahead, behind } = getAheadBehind(cwd);
  const { staged, unstaged, untracked } = parseStatus(cwd);
  const clean = staged.length === 0 && unstaged.length === 0 && untracked.length === 0;

  return { repo: true, branch, ahead, behind, staged, unstaged, untracked, clean };
}

export function handleGetRecentCommits(input: { cwd?: string; maxItems?: number }) {
  const cwd = input.cwd;
  const max = input.maxItems || 10;

  if (!isGitRepo(cwd)) {
    return { commits: [] };
  }

  try {
    const format = "%H|%s|%an|%ai";
    const out = execGit(`log -n ${max} --format="${format}"`, cwd);
    const lines = out.split("\n").filter(Boolean);

    const commits: Commit[] = lines.map((line) => {
      const [hash, subject, author, date] = line.split("|");
      return { hash, subject, author, date };
    });

    return { commits };
  } catch {
    return { commits: [] };
  }
}

export function handleStageFiles(input: { cwd?: string; paths: string[] }) {
  try {
    const cwd = input.cwd;
    const paths = input.paths.map((p) => `"${p}"`).join(" ");
    execGit(`add ${paths}`, cwd);
    return { success: true };
  } catch (e: any) {
    return { success: false, message: String(e?.message || e).slice(0, 300) };
  }
}

export function handleUnstageFiles(input: { cwd?: string; paths: string[] }) {
  try {
    const cwd = input.cwd;
    const paths = input.paths.map((p) => `"${p}"`).join(" ");
    execGit(`reset HEAD -- ${paths}`, cwd);
    return { success: true };
  } catch (e: any) {
    return { success: false, message: String(e?.message || e).slice(0, 300) };
  }
}

export function handleCreateBranch(input: { cwd?: string; name: string }) {
  try {
    const cwd = input.cwd;
    execGit(`checkout -b ${input.name}`, cwd);
    return { success: true, message: `Created and switched to branch ${input.name}` };
  } catch (e: any) {
    return { success: false, message: String(e?.message || e).slice(0, 300) };
  }
}
