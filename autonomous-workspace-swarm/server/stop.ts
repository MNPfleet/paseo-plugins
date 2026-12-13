import { randomBytes } from "node:crypto";
import { withTimeout } from "./limits";

export type StopScope = "self" | "swarm" | "all";

export interface StopTarget {
  swarmId: string;
  seat?: string | null;
  agentId?: string | null;
}

interface RegisteredTask {
  id: string;
  swarmId: string;
  seat: string | null;
  agentId: string | null;
  kind: string;
  controller: AbortController;
  startedAt: number;
  settled: Promise<void>;
  settle: () => void;
  /** Last-resort action when the task ignores the abort. */
  fallback?: () => Promise<void>;
}

export interface StopReport {
  aborted: number;
  stoppedCleanly: number;
  fallbackUsed: number;
  orphaned: number;
}

export interface TaskRegistryOptions {
  /** How long a task gets to finish after the abort before the fallback runs. */
  stopGraceMs: number;
  /** How long the fallback itself may take. */
  fallbackTimeoutMs?: number;
  now?: () => number;
  onOrphan?: (task: { id: string; swarmId: string; seat: string | null; agentId: string | null }) => void;
}

/**
 * Tracks every background operation and child agent the plugin starts.
 *
 * The Stop button contract: abort the signal, wait `stopGraceMs` for a clean
 * exit, then run the registered fallback (interrupt, then archive only agents
 * this installation owns). A task that survives both is marked orphaned and
 * surfaced - it is never silently forgotten.
 */
export class TaskRegistry {
  private readonly tasks = new Map<string, RegisteredTask>();
  private readonly now: () => number;

  constructor(private readonly options: TaskRegistryOptions) {
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.tasks.size;
  }

  list(): Array<{ id: string; swarmId: string; seat: string | null; agentId: string | null; startedAt: number }> {
    return [...this.tasks.values()].map((task) => ({
      id: task.id,
      swarmId: task.swarmId,
      seat: task.seat,
      agentId: task.agentId,
      startedAt: task.startedAt,
    }));
  }

  /**
   * Registers a task. The returned signal aborts on stop; call `done()` in a
   * finally block. `fallback` runs only if the task did not settle in time.
   */
  register(input: {
    swarmId: string;
    seat?: string | null;
    agentId?: string | null;
    /** Distinguishes a turn from background work; the Stop path skips the caller's own turn. */
    kind?: string;
    fallback?: () => Promise<void>;
    parent?: AbortSignal;
  }): { id: string; signal: AbortSignal; done: () => void } {
    const id = `b_${randomBytes(8).toString("hex")}`;
    const controller = new AbortController();
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const task: RegisteredTask = {
      id,
      swarmId: input.swarmId,
      seat: input.seat ?? null,
      agentId: input.agentId ?? null,
      kind: input.kind ?? "work",
      controller,
      startedAt: this.now(),
      settled,
      settle: () => {
        settle();
        this.tasks.delete(id);
      },
      fallback: input.fallback,
    };
    this.tasks.set(id, task);
    if (input.parent) {
      if (input.parent.aborted) controller.abort();
      else {
        const onAbort = () => controller.abort();
        input.parent.addEventListener("abort", onAbort, { once: true });
        settled.finally(() => input.parent?.removeEventListener("abort", onAbort));
      }
    }
    return { id, signal: controller.signal, done: () => task.settle() };
  }

  /** Aborts matching tasks and applies the stop protocol. */
  async stop(input: { scope: StopScope; target?: StopTarget; reason: string; skipAgentId?: string }): Promise<StopReport> {
    const report: StopReport = { aborted: 0, stoppedCleanly: 0, fallbackUsed: 0, orphaned: 0 };
    const matches = [...this.tasks.values()].filter((task) => {
      if (input.skipAgentId && task.agentId === input.skipAgentId && task.kind === "turn") return false;
      if (input.scope === "all") return true;
      const target = input.target;
      if (!target) return false;
      if (input.scope === "swarm") return task.swarmId === target.swarmId;
      return (
        task.swarmId === target.swarmId &&
        ((target.agentId != null && task.agentId === target.agentId) || (target.seat != null && task.seat === target.seat))
      );
    });
    if (matches.length === 0) return report;

    for (const task of matches) {
      task.controller.abort();
      report.aborted += 1;
    }

    // Settle in parallel: total wait is bounded by grace + fallback, not
    // N x (grace + fallback), so a swarm-wide Stop stays responsive.
    await Promise.all(
      matches.map(async (task) => {
        try {
          await withTimeout(task.settled, this.options.stopGraceMs, undefined, "stop grace");
          report.stoppedCleanly += 1;
        } catch {
          if (task.fallback) {
            try {
              await withTimeout(task.fallback(), this.options.fallbackTimeoutMs ?? 15_000, undefined, "stop fallback");
              report.fallbackUsed += 1;
            } catch {
              report.orphaned += 1;
              this.options.onOrphan?.({ id: task.id, swarmId: task.swarmId, seat: task.seat, agentId: task.agentId });
            }
          } else {
            report.orphaned += 1;
            this.options.onOrphan?.({ id: task.id, swarmId: task.swarmId, seat: task.seat, agentId: task.agentId });
          }
          task.settle();
        }
      }),
    );
    return report;
  }

  /** Aborts everything without waiting (plugin shutdown). */
  abortAll(_reason: string): void {
    for (const task of this.tasks.values()) task.controller.abort();
  }
}
