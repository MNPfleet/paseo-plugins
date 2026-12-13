// Protocol-routed agent loop engine.
// State machine: idle -> running -> completed|stopped|failed.
// Each iteration resolves the target department, finds eligible agents, delegates work,
// checks the exit condition, and persists state. Hard caps prevent runaway loops.

import { isDepartment, PROTOCOL_ORDER, PROTOCOL_OTHER } from "../shared/agent-protocol";
import {
  createInitialLoopState,
  isValidLoopStatus,
  listLoopIds,
  readLoopState,
  writeLoopState,
} from "./loop-store";

// In-memory index of running loops: loopId -> { stopSignal, lastState, abortController }
const runningLoops = new Map<string, {
  stopSignal: boolean;
  lastState: any;
  abortController?: AbortController;
}>;

// Maximum concurrent loops per workspace to prevent resource exhaustion
const MAX_CONCURRENT_LOOPS_PER_WORKSPACE = 5;

// Track active loops per workspace
const workspaceLoopCount = new Map<string, number>();

// Default per-iteration timeout (5 minutes)
const DEFAULT_ITERATION_TIMEOUT_MS = 5 * 60 * 1000;

export interface LoopEngineDeps {
  dataDir: string;
  now: () => string;
  // Resolve agents for a workspace, optionally filtered by department/group.
  listAgents: (workspaceId: string | null) => Promise<Array<{ id: string; title: string | null; department?: string | null }>>;
  // Delegate a work item to an agent. Returns a promise resolving to a result string.
  delegateToAgent: (agentId: string, workItem: { description: string; priority?: string }) => Promise<string>;
  // Evaluate whether an exit condition is met given the last result.
  evaluateExitCondition: (exitCondition: string | undefined, lastResult: string | null) => Promise<boolean>;
  // Timeout in ms for each iteration delegation (default 5 minutes)
  iterationTimeoutMs?: number;
}

export function createLoopEngine(deps: LoopEngineDeps) {
  const { dataDir, now, listAgents, delegateToAgent, evaluateExitCondition, iterationTimeoutMs = DEFAULT_ITERATION_TIMEOUT_MS } = deps;

  // Reconstruct running loops from disk on engine init (daemon restart recovery)
  function reconstructRunningLoops(): void {
    const ids = listLoopIds(dataDir);
    for (const loopId of ids) {
      const stored = readLoopState(dataDir, loopId);
      if (stored && stored.status === "running") {
        runningLoops.set(loopId, { stopSignal: false, lastState: stored });
        // Increment workspace loop count
        if (stored.workspaceId) {
          const count = workspaceLoopCount.get(stored.workspaceId) || 0;
          workspaceLoopCount.set(stored.workspaceId, count + 1);
        }
      }
    }
    if (ids.length > 0) {
      console.log(`[paseo-agent-manager] Reconstructed ${ids.length} loop(s) from disk`);
    }
  }

  reconstructRunningLoops();

  function getState(loopId: string) {
    const mem = runningLoops.get(loopId);
    if (mem) return mem.lastState;
    return readLoopState(dataDir, loopId);
  }

  function setState(loopId: string, state: any) {
    runningLoops.set(loopId, { stopSignal: false, lastState: state });
    writeLoopState(dataDir, state);
  }

  function signalStop(loopId: string) {
    const mem = runningLoops.get(loopId);
    if (mem) {
      mem.stopSignal = true;
      // Abort any in-flight iteration
      mem.abortController?.abort();
    }
  }

  function getWorkspaceLoopCount(workspaceId: string | null): number {
    if (!workspaceId) return 0;
    return workspaceLoopCount.get(workspaceId) || 0;
  }

  function incrementWorkspaceLoopCount(workspaceId: string | null): void {
    if (!workspaceId) return;
    const count = workspaceLoopCount.get(workspaceId) || 0;
    workspaceLoopCount.set(workspaceId, count + 1);
  }

  function decrementWorkspaceLoopCount(workspaceId: string | null): void {
    if (!workspaceId) return;
    const count = workspaceLoopCount.get(workspaceId) || 0;
    if (count > 0) {
      workspaceLoopCount.set(workspaceId, count - 1);
    }
  }

  async function resolveTargetDepartment(
    inputDepartment: string | undefined,
    allAgents: Array<{ id: string; title: string | null; department?: string | null }>,
  ): Promise<string> {
    if (inputDepartment && isDepartment(inputDepartment)) {
      return inputDepartment;
    }
    // Round-robin across departments based on agent distribution
    const deptCounts = new Map<string, number>();
    for (const a of allAgents) {
      const dept = a.department ?? PROTOCOL_OTHER;
      deptCounts.set(dept, (deptCounts.get(dept) || 0) + 1);
    }
    // Pick the department with the fewest agents (load balance)
    let target = PROTOCOL_OTHER;
    let min = Infinity;
    for (const [dept, count] of deptCounts) {
      if (count < min) {
        min = count;
        target = dept;
      }
    }
    return target;
  }

  async function runIteration(
    loopId: string,
    state: any,
    objective: string,
    departmentRouting: boolean,
    workspaceId: string | null,
  ): Promise<any> {
    const mem = runningLoops.get(loopId);
    if (mem?.stopSignal) {
      return { ...state, status: "stopped", updatedAt: now() };
    }

    // Create abort controller for this iteration's timeout
    const abortController = new AbortController();
    const currentMem = runningLoops.get(loopId);
    if (currentMem) {
      currentMem.abortController = abortController;
    }

    // Hoisted so it can be cleared when the race is won by delegateToAgent
    // (avoids a dangling timer rejecting after the iteration completes).
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`iteration timeout after ${iterationTimeoutMs}ms`));
      }, iterationTimeoutMs);
      // Allow abort to clear the timer
      abortController.signal.addEventListener("abort", () => {
        if (timer) clearTimeout(timer);
      });
    });
    // If the race is never entered (e.g. no eligible agents), this promise
    // would otherwise reject unhandled when the timer fires after the
    // iteration already returned. Attach a no-op catch; the race below
    // still observes the rejection when it does consume the promise.
    timeoutPromise.catch(() => {});

    state.currentIteration += 1;
    state.updatedAt = now();

    if (state.currentIteration > state.maxIterations) {
      return { ...state, status: "completed", updatedAt: now() };
    }

    const allAgents = await listAgents(workspaceId);

    let targetDepartment: string;
    if (departmentRouting) {
      // Route based on objective content matching department names
      const lowerObj = objective.toLowerCase();
      let matched = PROTOCOL_OTHER;
      for (const dept of PROTOCOL_ORDER) {
        if (dept === PROTOCOL_OTHER) continue;
        if (lowerObj.includes(dept)) {
          matched = dept;
          break;
        }
      }
      // No department keyword matched the objective: fall back to a
      // load-balanced department pick instead of defaulting to "other"
      // (which would have no eligible agents and stall the loop).
      if (matched === PROTOCOL_OTHER) {
        matched = await resolveTargetDepartment(undefined, allAgents);
      }
      targetDepartment = matched;
    } else {
      targetDepartment = await resolveTargetDepartment(undefined, allAgents);
    }

    state.activeDepartment = targetDepartment;

    // Find eligible agents in the target department
    const eligible = allAgents.filter(
      (a) => (a.department ?? PROTOCOL_OTHER) === targetDepartment,
    );

    let lastResult: string | null = null;
    if (eligible.length > 0) {
      // Pick the agent with the fewest touches so far (load balance)
      const touchCounts = new Map<string, number>();
      for (const id of state.agentsTouched) {
        touchCounts.set(id, (touchCounts.get(id) || 0) + 1);
      }
      eligible.sort((a, b) => (touchCounts.get(a.id) || 0) - (touchCounts.get(b.id) || 0));

      const chosen = eligible[0];
      state.agentsTouched.push(chosen.id);

      try {
        // Race delegation against timeout
        lastResult = await Promise.race([
          delegateToAgent(chosen.id, {
            description: objective,
          }),
          timeoutPromise,
        ]);
      } catch (err: any) {
        if (err?.message?.includes("timeout")) {
          lastResult = `error: iteration timeout after ${iterationTimeoutMs}ms — agent ${chosen.id} did not respond`;
        } else {
          lastResult = `error: ${err?.message || String(err)}`;
        }
      } finally {
        if (timer) clearTimeout(timer);
        if (currentMem) {
          currentMem.abortController = undefined;
        }
      }
    } else {
      lastResult = `no agents in department ${targetDepartment}`;
    }

    state.lastResult = lastResult;

    // Check exit condition — use persisted exitCondition from state
    const exitCondition = state._exitCondition;
    const exitMet = await evaluateExitCondition(exitCondition, lastResult);
    if (exitMet) {
      return { ...state, status: "completed", updatedAt: now() };
    }

    return state;
  }

  async function startLoop(
    loopId: string,
    input: {
      objective: string;
      exitCondition?: string;
      maxIterations: number;
      departmentRouting: boolean;
      workspaceId: string | null;
    },
  ): Promise<{ status: string; startedAt: string }> {
    // Concurrency check: max loops per workspace
    if (getWorkspaceLoopCount(input.workspaceId) >= MAX_CONCURRENT_LOOPS_PER_WORKSPACE) {
      return {
        status: "failed",
        startedAt: now(),
      };
    }

    const startedAt = now();
    const initial = createInitialLoopState(loopId, {
      maxIterations: input.maxIterations,
      startedAt,
    });
    // Persist exitCondition in state so it survives serialization/restart
    (initial as any)._exitCondition = input.exitCondition;
    initial.workspaceId = input.workspaceId;
    setState(loopId, initial);
    incrementWorkspaceLoopCount(input.workspaceId);

    // Run loop in background (fire-and-forget with error capture)
    (async () => {
      try {
        let state = getState(loopId);
        while (state && state.status === "running") {
          const next = await runIteration(
            loopId,
            state,
            input.objective,
            input.departmentRouting,
            input.workspaceId,
          );
          setState(loopId, next);
          state = next;
          if (state.status !== "running") break;
          // Small delay between iterations to avoid hot-spinning
          await new Promise((r) => setTimeout(r, 1000));
        }
      } catch (err: any) {
        try {
          const state = getState(loopId);
          if (state) {
            setState(loopId, {
              ...state,
              status: "failed",
              error: err?.message || String(err),
              updatedAt: now(),
            });
          }
        } catch {
          // swallow
        }
      } finally {
        runningLoops.delete(loopId);
        decrementWorkspaceLoopCount(input.workspaceId);
        // Clean up completed/failed loops after a retention period
        setTimeout(() => {
          try {
            const st = readLoopState(dataDir, loopId);
            if (st && (st.status === "completed" || st.status === "failed" || st.status === "stopped")) {
              // Keep for 24h then clean up — for now just leave it
            }
          } catch {
            // swallow
          }
        }, 0);
      }
    })();

    return { status: "running", startedAt };
  }

  async function stopLoop(loopId: string): Promise<{ status: string; stoppedAt: string }> {
    const stoppedAt = now();
    signalStop(loopId);
    const state = getState(loopId);
    if (!state) {
      return { status: "not_found", stoppedAt };
    }
    setState(loopId, { ...state, status: "stopped", updatedAt: stoppedAt });
    return { status: "stopped", stoppedAt };
  }

  async function getLoopStatus(loopId: string): Promise<any> {
    const mem = runningLoops.get(loopId);
    if (mem) {
      const s = mem.lastState;
      if (isValidLoopStatus(s)) return s;
      return s;
    }
    const stored = readLoopState(dataDir, loopId);
    if (!stored) return null;
    return stored;
  }

  return {
    startLoop,
    stopLoop,
    getLoopStatus,
    listLoopIds: () => listLoopIds(dataDir),
  };
}
