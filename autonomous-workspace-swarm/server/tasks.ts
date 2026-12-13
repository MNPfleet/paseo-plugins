import path from "node:path";
import { randomBytes } from "node:crypto";
import { TaskRecordSchema, type TaskRecord } from "../shared/protocol";
import type { Clock } from "./clock";
import { ErrorCode, SwarmError } from "./errors";
import { DurableLog } from "./journal";
import { Queue } from "./files";

type TaskOp =
  | { op: "create"; task: TaskRecord }
  | { op: "update"; task: TaskRecord }
  | { op: "snapshot"; tasks: TaskRecord[] };

export interface TaskBoardOptions {
  dir: string;
  swarmId: string;
  clock: Clock;
  /** How many tasks one seat may hold at once. */
  maxInflightPerSeat: number;
  defaultMaxAttempts: number;
}

/**
 * Durable task board with lease-based claims.
 *
 * Claims are idempotent per (task, claimNonce): a repeated complete with the
 * same nonce returns the stored result instead of double-applying. A claim
 * whose lease expired is reclaimable, and an attempt counter bounds retries so
 * a crashing agent cannot loop forever.
 */
export class TaskBoard {
  private readonly log: DurableLog<TaskOp>;
  private readonly queue = new Queue();
  private readonly tasks = new Map<string, TaskRecord>();

  constructor(private readonly options: TaskBoardOptions) {
    this.log = new DurableLog<TaskOp>(path.join(options.dir, "tasks"), "tasks");
  }

  private get clock(): Clock {
    return this.options.clock;
  }

  async open(): Promise<void> {
    const { snapshot, entries } = await this.log.open();
    if (snapshot) this.apply(snapshot);
    for (const item of entries) this.apply(item.entry);
  }

  private apply(op: TaskOp): void {
    if (op.op === "snapshot") {
      this.tasks.clear();
      for (const task of op.tasks) this.tasks.set(task.id, task);
    } else {
      this.tasks.set(op.task.id, op.task);
    }
  }

  list(): TaskRecord[] {
    return [...this.tasks.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  get(id: string): TaskRecord | undefined {
    return this.tasks.get(id);
  }

  inflightForSeat(seat: string): number {
    const now = this.clock.now();
    return this.list().filter(
      (task) =>
        task.claimedBySeat === seat &&
        (task.status === "claimed" || task.status === "running") &&
        task.leaseExpiresAt !== null &&
        Date.parse(task.leaseExpiresAt) > now,
    ).length;
  }

  async create(input: { title: string; description?: string; createdBy: string; maxAttempts?: number }): Promise<TaskRecord> {
    return this.queue.run(async () => {
      const iso = this.clock.iso();
      const task: TaskRecord = TaskRecordSchema.parse({
        id: `t_${randomBytes(10).toString("hex")}`,
        swarmId: this.options.swarmId,
        title: input.title,
        description: input.description ?? "",
        status: "queued",
        createdBy: input.createdBy,
        claimedBySeat: null,
        claimedByAgent: null,
        claimNonce: null,
        leaseExpiresAt: null,
        attempts: 0,
        maxAttempts: input.maxAttempts ?? this.options.defaultMaxAttempts,
        result: null,
        error: null,
        createdAt: iso,
        updatedAt: iso,
      });
      await this.log.append({ op: "create", task }, iso);
      this.apply({ op: "create", task });
      return task;
    });
  }

  /** Claims the oldest available task for a seat, or returns null. */
  async claim(input: { seat: string; agentId: string; leaseMs: number }): Promise<TaskRecord | null> {
    return this.queue.run(async () => {
      const now = this.clock.now();
      if (this.inflightForSeat(input.seat) >= this.options.maxInflightPerSeat) {
        throw new SwarmError(ErrorCode.BACKPRESSURE, `seat "${input.seat}" already holds ${this.options.maxInflightPerSeat} tasks`, { retryable: true });
      }
      const candidate = this.list().find(
        (task) =>
          (task.status === "queued" ||
            ((task.status === "claimed" || task.status === "running") && task.leaseExpiresAt !== null && Date.parse(task.leaseExpiresAt) <= now)) &&
          task.attempts < task.maxAttempts,
      );
      if (!candidate) return null;
      const task: TaskRecord = {
        ...candidate,
        status: "claimed",
        claimedBySeat: input.seat,
        claimedByAgent: input.agentId,
        claimNonce: randomBytes(8).toString("hex"),
        leaseExpiresAt: new Date(now + input.leaseMs).toISOString(),
        attempts: candidate.attempts + 1,
        updatedAt: this.clock.iso(),
      };
      await this.log.append({ op: "update", task }, this.clock.iso());
      this.apply({ op: "update", task });
      return task;
    });
  }

  /** Marks a claimed task done. Idempotent per claimNonce. */
  async complete(input: { taskId: string; claimNonce: string; result: string }): Promise<TaskRecord> {
    return this.queue.run(async () => {
      const task = this.tasks.get(input.taskId);
      if (!task) throw new SwarmError(ErrorCode.NOT_FOUND, "task not found");
      if (task.status === "done" && task.claimNonce === input.claimNonce) return task;
      if (task.claimNonce !== input.claimNonce) {
        throw new SwarmError(ErrorCode.CONFLICT, "task is not claimed by this agent (stale or stolen claim)");
      }
      if (task.status !== "claimed" && task.status !== "running") {
        throw new SwarmError(ErrorCode.CONFLICT, `task is ${task.status}, not claimable for completion`);
      }
      const updated: TaskRecord = {
        ...task,
        status: "done",
        result: input.result,
        error: null,
        leaseExpiresAt: null,
        updatedAt: this.clock.iso(),
      };
      await this.log.append({ op: "update", task: updated }, this.clock.iso());
      this.apply({ op: "update", task: updated });
      return updated;
    });
  }

  /** Records a failure. Retryable failures return the task to the queue while attempts remain. */
  async fail(input: { taskId: string; claimNonce: string; error: string; retryable?: boolean }): Promise<TaskRecord> {
    return this.queue.run(async () => {
      const task = this.tasks.get(input.taskId);
      if (!task) throw new SwarmError(ErrorCode.NOT_FOUND, "task not found");
      if (task.claimNonce !== input.claimNonce) {
        throw new SwarmError(ErrorCode.CONFLICT, "task is not claimed by this agent (stale or stolen claim)");
      }
      const exhausted = task.attempts >= task.maxAttempts;
      const retry = input.retryable === true && !exhausted;
      const updated: TaskRecord = {
        ...task,
        status: retry ? "queued" : "failed",
        claimedBySeat: retry ? null : task.claimedBySeat,
        claimedByAgent: retry ? null : task.claimedByAgent,
        claimNonce: retry ? null : task.claimNonce,
        leaseExpiresAt: null,
        error: input.error.slice(0, 4096),
        updatedAt: this.clock.iso(),
      };
      await this.log.append({ op: "update", task: updated }, this.clock.iso());
      this.apply({ op: "update", task: updated });
      return updated;
    });
  }

  async cancel(input: { taskId: string; by: string; reason?: string }): Promise<TaskRecord | null> {
    return this.queue.run(async () => {
      const task = this.tasks.get(input.taskId);
      if (!task) return null;
      if (task.status === "done" || task.status === "cancelled") return task;
      const updated: TaskRecord = {
        ...task,
        status: "cancelled",
        error: (input.reason ?? `cancelled by ${input.by}`).slice(0, 4096),
        leaseExpiresAt: null,
        updatedAt: this.clock.iso(),
      };
      await this.log.append({ op: "update", task: updated }, this.clock.iso());
      this.apply({ op: "update", task: updated });
      return updated;
    });
  }

  /** Requeues expired claims; tasks out of attempts become failed. Returns the touched tasks. */
  async expireStale(): Promise<TaskRecord[]> {
    return this.queue.run(async () => {
      const now = this.clock.now();
      const touched: TaskRecord[] = [];
      for (const task of this.list()) {
        const active = task.status === "claimed" || task.status === "running";
        if (!active || task.leaseExpiresAt === null || Date.parse(task.leaseExpiresAt) > now) continue;
        const exhausted = task.attempts >= task.maxAttempts;
        const updated: TaskRecord = {
          ...task,
          status: exhausted ? "failed" : "queued",
          claimedBySeat: exhausted ? task.claimedBySeat : null,
          claimedByAgent: exhausted ? task.claimedByAgent : null,
          claimNonce: exhausted ? task.claimNonce : null,
          leaseExpiresAt: null,
          error: exhausted ? "claim lease expired after final attempt" : "claim lease expired; requeued",
          updatedAt: this.clock.iso(),
        };
        await this.log.append({ op: "update", task: updated }, this.clock.iso());
        this.apply({ op: "update", task: updated });
        touched.push(updated);
      }
      return touched;
    });
  }

  /** Cancels everything claimed by a seat (used by the Stop path). */
  async cancelForSeat(seat: string, reason: string): Promise<number> {
    let cancelled = 0;
    for (const task of this.list()) {
      if (task.claimedBySeat === seat && (task.status === "claimed" || task.status === "running")) {
        await this.cancel({ taskId: task.id, by: "stop", reason });
        cancelled += 1;
      }
    }
    return cancelled;
  }

  async compact(): Promise<void> {
    await this.queue.run(async () => {
      await this.log.compact({ op: "snapshot", tasks: this.list() }, this.clock.iso());
    });
  }
}
