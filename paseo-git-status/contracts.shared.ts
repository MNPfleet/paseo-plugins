import { defineRpc } from "@getpaseo/plugin/server";
import { z } from "zod";

const fileChangeSchema = z.object({
  path: z.string(),
  status: z.enum(["added", "modified", "deleted", "renamed", "untracked"]),
  staged: z.boolean(),
});

const commitSchema = z.object({
  hash: z.string(),
  subject: z.string(),
  author: z.string(),
  date: z.string(),
});

export const getGitStatus = defineRpc({
  name: "git.status",
  input: z.object({ cwd: z.string().optional() }),
  output: z.object({
    repo: z.boolean(),
    branch: z.string().optional(),
    ahead: z.number().optional(),
    behind: z.number().optional(),
    staged: z.array(fileChangeSchema),
    unstaged: z.array(fileChangeSchema),
    untracked: z.array(fileChangeSchema),
    clean: z.boolean(),
  }),
});

export const getRecentCommits = defineRpc({
  name: "git.commits",
  input: z.object({
    cwd: z.string().optional(),
    maxItems: z.number().int().positive().default(10),
  }),
  output: z.object({
    commits: z.array(commitSchema),
  }),
});

export const stageFiles = defineRpc({
  name: "git.stage",
  input: z.object({
    cwd: z.string().optional(),
    paths: z.array(z.string()).min(1),
  }),
  output: z.object({ success: z.boolean(), message: z.string().optional() }),
});

export const unstageFiles = defineRpc({
  name: "git.unstage",
  input: z.object({
    cwd: z.string().optional(),
    paths: z.array(z.string()).min(1),
  }),
  output: z.object({ success: z.boolean(), message: z.string().optional() }),
});

export const createBranch = defineRpc({
  name: "git.branch",
  input: z.object({
    cwd: z.string().optional(),
    name: z.string().min(1),
  }),
  output: z.object({ success: z.boolean(), message: z.string().optional() }),
});

export type FileChange = z.infer<typeof fileChangeSchema>;
export type Commit = z.infer<typeof commitSchema>;
