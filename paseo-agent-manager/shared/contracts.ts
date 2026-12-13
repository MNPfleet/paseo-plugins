// RPC contracts for the agent manager plugin.
// Imported by both client and server. No node: imports, no server-only modules.

import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// --- Shared types ---

export const AgentTelemetry = z.object({
  id: z.string(),
  title: z.string(),
  provider: z.string(),
  model: z.string(),
  status: z.string(),
  attention: z.string().nullable(),
  workspaceId: z.string().nullable(),
  workspaceName: z.string(),
  cwd: z.string(),
  inputTokens: z.number(),
  cachedInputTokens: z.number(),
  outputTokens: z.number(),
  totalCostUsd: z.number(),
  contextUsed: z.number(),
  contextMax: z.number(),
  contextPercent: z.number().nullable(),
  department: z.string(),
  hasUsage: z.boolean(),
});

export type AgentTelemetry = z.infer<typeof AgentTelemetry>;

export const AgentRef = z.object({
  id: z.string(),
  title: z.string(),
  department: z.string(),
  group: z.string(),
});

export type AgentRef = z.infer<typeof AgentRef>;

// --- agent.manager.list ---

export const agentManagerListInput = z.object({
  view: z.enum(["all", "protocol"]).default("all"),
  workspaceId: z.string().nullable().default(null),
});

export type AgentManagerListInput = z.infer<typeof agentManagerListInput>;

export const agentManagerListOutput = z.object({
  agents: z.array(AgentTelemetry),
  totals: z.object({
    agents: z.number(),
    byDepartment: z.record(z.string(), z.number()),
    byGroup: z.record(z.string(), z.number()),
  }),
  snapshotAt: z.string(),
  stale: z.boolean(),
  error: z.string().nullable(),
});

export type AgentManagerListOutput = z.infer<typeof agentManagerListOutput>;

export const agentManagerList = defineRpc({
  name: "tw.agent.manager.list",
  input: agentManagerListInput,
  output: agentManagerListOutput,
});

// --- agent.manager.route ---

export const agentManagerRouteInput = z.object({
  workItem: z.object({
    description: z.string().min(1),
    targetDepartment: z.string().optional(),
    priority: z.enum(["H", "M", "L"]).optional(),
  }),
  workspaceId: z.string().nullable().default(null),
});

export type AgentManagerRouteInput = z.infer<typeof agentManagerRouteInput>;

export const agentManagerRouteOutput = z.object({
  routedTo: z.array(z.string()),
  department: z.string(),
  agents: z.array(AgentRef),
});

export type AgentManagerRouteOutput = z.infer<typeof agentManagerRouteOutput>;

export const agentManagerRoute = defineRpc({
  name: "tw.agent.manager.route",
  input: agentManagerRouteInput,
  output: agentManagerRouteOutput,
});

// --- agent.loop.start ---

export const agentLoopStartInput = z.object({
  objective: z.string().min(1),
  exitCondition: z.string().optional(), // free-form condition evaluated by the loop
  maxIterations: z.number().min(1).max(1000).default(50),
  departmentRouting: z.boolean().default(true),
  workspaceId: z.string().nullable().default(null),
});

export type AgentLoopStartInput = z.infer<typeof agentLoopStartInput>;

export const agentLoopStartOutput = z.object({
  loopId: z.string(),
  status: z.enum(["running", "stopped", "failed"]),
  startedAt: z.string(),
});

export type AgentLoopStartOutput = z.infer<typeof agentLoopStartOutput>;

export const agentLoopStart = defineRpc({
  name: "tw.agent.loop.start",
  input: agentLoopStartInput,
  output: agentLoopStartOutput,
});

// --- agent.loop.stop ---

export const agentLoopStopInput = z.object({
  loopId: z.string(),
});

export type AgentLoopStopInput = z.infer<typeof agentLoopStopInput>;

export const agentLoopStopOutput = z.object({
  loopId: z.string(),
  status: z.enum(["stopped", "not_found"]),
  stoppedAt: z.string(),
});

export type AgentLoopStopOutput = z.infer<typeof agentLoopStopOutput>;

export const agentLoopStop = defineRpc({
  name: "tw.agent.loop.stop",
  input: agentLoopStopInput,
  output: agentLoopStopOutput,
});

// --- agent.loop.status ---

export const agentLoopStatusInput = z.object({
  loopId: z.string(),
});

export type AgentLoopStatusInput = z.infer<typeof agentLoopStatusInput>;

export const agentLoopStatusOutput = z.object({
  loopId: z.string(),
  status: z.enum(["idle", "running", "completed", "stopped", "failed"]),
  currentIteration: z.number().min(0),
  maxIterations: z.number().min(1),
  activeDepartment: z.string().nullable(),
  lastResult: z.string().nullable(),
  agentsTouched: z.array(z.string()),
  startedAt: z.string(),
  updatedAt: z.string(),
  error: z.string().nullable(),
});

export type AgentLoopStatusOutput = z.infer<typeof agentLoopStatusOutput>;

export const agentLoopStatus = defineRpc({
  name: "tw.agent.loop.status",
  input: agentLoopStatusInput,
  output: agentLoopStatusOutput,
});
