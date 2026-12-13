// RPC handlers for the agent manager plugin.
// Every handler validates input with zod, delegates to business logic, and returns
// a typed output shape. Errors are caught and returned as { error } — never thrown.

import crypto from "node:crypto";

import {
  agentManagerList,
  agentManagerListInput,
  agentManagerRoute,
  agentManagerRouteInput,
  agentLoopStart,
  agentLoopStartInput,
  agentLoopStop,
  agentLoopStopInput,
  agentLoopStatus,
  agentLoopStatusInput,
  AgentTelemetry,
  type AgentManagerListInput,
  type AgentManagerListOutput,
  type AgentManagerRouteInput,
  type AgentManagerRouteOutput,
  type AgentLoopStartInput,
  type AgentLoopStartOutput,
  type AgentLoopStopInput,
  type AgentLoopStopOutput,
  type AgentLoopStatusInput,
  type AgentLoopStatusOutput,
} from "../shared/contracts";
import {
  protocolGroupForName,
  protocolGroupForTitle,
  protocolSortKey,
  PROTOCOL_OTHER,
} from "../shared/agent-protocol";
import { createLoopEngine } from "./loop-engine";

// Handler context injected by index.server.ts
export interface HandlerContext {
  dataDir: string;
  now: () => string;
  listAgents: (workspaceId: string | null) => Promise<Array<{ id: string; title: string | null; department?: string | null }>>;
  delegateToAgent: (agentId: string, workItem: { description: string; priority?: string }) => Promise<string>;
  evaluateExitCondition: (exitCondition: string | undefined, lastResult: string | null) => Promise<boolean>;
}

export function createHandlers(ctx: HandlerContext) {
  const engine = createLoopEngine({
    dataDir: ctx.dataDir,
    now: ctx.now,
    listAgents: ctx.listAgents,
    delegateToAgent: ctx.delegateToAgent,
    evaluateExitCondition: ctx.evaluateExitCondition,
  });

  async function handleListTasks(input: AgentManagerListInput): Promise<AgentManagerListOutput> {
    const validated = agentManagerListInput.parse(input);
    try {
      const allAgents = await ctx.listAgents(validated.workspaceId);

      const agents = allAgents.map((a) => {
        const dept = protocolGroupForName(a.title ?? undefined);
        const group = protocolGroupForTitle(a.title ?? undefined);
        const resolved = dept !== PROTOCOL_OTHER ? dept : group;
        return {
          id: a.id,
          title: a.title ?? "Untitled",
          provider: "paseo",
          model: "default",
          status: "idle",
          attention: null,
          workspaceId: validated.workspaceId,
          workspaceName: "",
          cwd: "",
          inputTokens: 0,
          cachedInputTokens: 0,
          outputTokens: 0,
          totalCostUsd: 0,
          contextUsed: 0,
          contextMax: 0,
          contextPercent: null,
          department: resolved,
          hasUsage: false,
        } as unknown as AgentTelemetry;
      });

      // Sort by protocol order
      agents.sort((x, y) => protocolSortKey(x.department) - protocolSortKey(y.department));

      const byDepartment = new Map<string, number>();
      const byGroup = new Map<string, number>();
      for (const a of agents) {
        byDepartment.set(a.department, (byDepartment.get(a.department) || 0) + 1);
        // Use the resolved department as the group key for counting
        byGroup.set(a.department, (byGroup.get(a.department) || 0) + 1);
      }

      return {
        agents,
        totals: {
          agents: agents.length,
          byDepartment: Object.fromEntries(byDepartment),
          byGroup: Object.fromEntries(byGroup),
        },
        snapshotAt: ctx.now(),
        stale: false,
        error: null,
      };
    } catch (err: any) {
      return {
        agents: [],
        totals: { agents: 0, byDepartment: {}, byGroup: {} },
        snapshotAt: ctx.now(),
        stale: true,
        error: err?.message || String(err),
      };
    }
  }

  async function handleRoute(input: AgentManagerRouteInput): Promise<AgentManagerRouteOutput> {
    const validated = agentManagerRouteInput.parse(input);
    try {
      const allAgents = await ctx.listAgents(validated.workspaceId);
      const { description, targetDepartment } = validated.workItem;

      let department: string;
      if (targetDepartment) {
        department = targetDepartment;
      } else {
        // Infer department from work item description
        const lower = description.toLowerCase();
        let inferred = PROTOCOL_OTHER;
        for (const d of ["insight", "forge", "studio", "atelier", "growth", "investment"]) {
          if (lower.includes(d)) { inferred = d; break; }
        }
        department = inferred;
      }

      const eligible = allAgents.filter(
        (a) => (a.department ?? PROTOCOL_OTHER) === department,
      );

      const routedTo = eligible.map((a) => a.id);
      const agents = eligible.map((a) => ({
        id: a.id,
        title: a.title ?? "Untitled",
        department: a.department ?? PROTOCOL_OTHER,
        group: protocolGroupForTitle(a.title),
      }));

      return { routedTo, department, agents };
    } catch (err: any) {
      return { routedTo: [], department: PROTOCOL_OTHER, agents: [] };
    }
  }

  async function handleStartLoop(input: AgentLoopStartInput): Promise<AgentLoopStartOutput> {
    const validated = agentLoopStartInput.parse(input);
    try {
      // Use crypto.randomUUID for collision-resistant loop IDs
      const loopId = `loop-${crypto.randomUUID()}`;
      const result = await engine.startLoop(loopId, {
        objective: validated.objective,
        exitCondition: validated.exitCondition,
        maxIterations: validated.maxIterations,
        departmentRouting: validated.departmentRouting,
        workspaceId: validated.workspaceId,
      });
      if (result.status === "failed") {
        return { loopId, status: "failed", startedAt: result.startedAt };
      }
      return { loopId, status: "running", startedAt: result.startedAt };
    } catch (err: any) {
      // Return a failed loop rather than throwing
      const loopId = `loop-${crypto.randomUUID()}`;
      return { loopId, status: "failed", startedAt: ctx.now() };
    }
  }

  async function handleStopLoop(input: AgentLoopStopInput): Promise<AgentLoopStopOutput> {
    const validated = agentLoopStopInput.parse(input);
    try {
      return {
        loopId: validated.loopId,
        status: (await engine.stopLoop(validated.loopId)).status as "stopped" | "not_found",
        stoppedAt: ctx.now(),
      };
    } catch (err: any) {
      return { loopId: validated.loopId, status: "not_found", stoppedAt: ctx.now() };
    }
  }

  async function handleGetLoopStatus(input: AgentLoopStatusInput): Promise<AgentLoopStatusOutput> {
    const validated = agentLoopStatusInput.parse(input);
    try {
      const status = await engine.getLoopStatus(validated.loopId);
      if (!status) {
        return {
          loopId: validated.loopId,
          status: "stopped",
          currentIteration: 0,
          maxIterations: 0,
          activeDepartment: null,
          lastResult: null,
          agentsTouched: [],
          startedAt: "",
          updatedAt: "",
          error: "loop not found",
        };
      }
      return status;
    } catch (err: any) {
      return {
        loopId: validated.loopId,
        status: "stopped",
        currentIteration: 0,
        maxIterations: 0,
        activeDepartment: null,
        lastResult: null,
        agentsTouched: [],
        startedAt: "",
        updatedAt: "",
        error: err?.message || String(err),
      };
    }
  }

  return {
    [agentManagerList.name]: handleListTasks as any,
    [agentManagerRoute.name]: handleRoute as any,
    [agentLoopStart.name]: handleStartLoop as any,
    [agentLoopStop.name]: handleStopLoop as any,
    [agentLoopStatus.name]: handleGetLoopStatus as any,
  };
}
