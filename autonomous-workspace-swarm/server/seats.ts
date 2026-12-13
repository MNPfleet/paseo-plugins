import path from "node:path";
import { randomBytes } from "node:crypto";
import { SeatRecordSchema, type SeatRecord, type SeatStatus } from "../shared/protocol";
import type { Clock } from "./clock";
import { ErrorCode, SwarmError } from "./errors";
import { DurableLog } from "./journal";
import { LeaseLock, Queue } from "./files";

type SeatOp =
  | { op: "claim"; record: SeatRecord }
  | { op: "update"; record: SeatRecord }
  | { op: "snapshot"; seats: SeatRecord[] };

export interface SeatRegistryOptions {
  /** Directory for this swarm's state. */
  dir: string;
  swarmId: string;
  clock: Clock;
  /** Stable id of this plugin installation; the only owner allowed to archive managed agents. */
  installationId: string;
  maxSeats: number;
}

export interface ClaimSeatInput {
  seat: string;
  agentId: string;
  agentTitle?: string | null;
  workspaceId?: string | null;
  /** True when this plugin created the agent (only then may it ever archive it). */
  managed?: boolean;
  ttlMs: number;
  labels?: Record<string, string>;
}

/**
 * The seat registry: one canonical record per (swarm, seat name).
 *
 * Invariants:
 *  - A seat has at most one live agent. A second claim is refused, never merged.
 *  - A seat's generation only increases when the previous lease expired and a
 *    different agent claims it.
 *  - `ownerInstallation` is written once; a different installation can never
 *    archive that agent.
 *  - Claims are serialized by a per-seat file lease, so two concurrent callers
 *    cannot both win.
 */
export class SeatRegistry {
  private readonly log: DurableLog<SeatOp>;
  private readonly queue = new Queue();
  private readonly seats = new Map<string, SeatRecord>();

  constructor(private readonly options: SeatRegistryOptions) {
    this.log = new DurableLog<SeatOp>(path.join(options.dir, "seats"), "seats");
  }

  private get clock(): Clock {
    return this.options.clock;
  }

  async open(): Promise<void> {
    const { snapshot, entries } = await this.log.open();
    if (snapshot) this.apply(snapshot);
    for (const item of entries) this.apply(item.entry);
  }

  private apply(op: SeatOp): void {
    if (op.op === "snapshot") {
      this.seats.clear();
      for (const record of op.seats) this.seats.set(record.seat, record);
    } else {
      this.seats.set(op.record.seat, op.record);
    }
  }

  get(seat: string): SeatRecord | undefined {
    return this.seats.get(seat);
  }

  list(): SeatRecord[] {
    return [...this.seats.values()].sort((a, b) => a.seat.localeCompare(b.seat));
  }

  active(): SeatRecord[] {
    const now = this.clock.now();
    return this.list().filter((seat) => seat.status === "active" && seat.leaseExpiresAt !== null && Date.parse(seat.leaseExpiresAt) > now);
  }

  findByAgent(agentId: string): SeatRecord | undefined {
    return this.list().find((seat) => seat.agentId === agentId && seat.status !== "stopped");
  }

  async claim(input: ClaimSeatInput): Promise<{ record: SeatRecord; created: boolean; renewed: boolean }> {
    return this.queue.run(() =>
      this.withSeatLock(input.seat, async () => {
        const now = this.clock.now();
        const iso = this.clock.iso();
        const current = this.seats.get(input.seat);
        const leaseLive = current?.leaseExpiresAt != null && Date.parse(current.leaseExpiresAt) > now && current.status === "active";

        if (current && leaseLive && current.agentId !== input.agentId) {
          throw new SwarmError(ErrorCode.SEAT_TAKEN, `seat "${input.seat}" is held by another agent`, {
            details: { seat: input.seat, generation: current.generation },
          });
        }

        if (!current && this.seats.size >= this.options.maxSeats) {
          throw new SwarmError(ErrorCode.BACKPRESSURE, `swarm has ${this.seats.size} seats; limit is ${this.options.maxSeats}`);
        }

        const sameAgent = current?.agentId === input.agentId && current !== undefined;
        const generation = current ? (sameAgent ? current.generation : current.generation + 1) : 1;
        const record: SeatRecord = SeatRecordSchema.parse({
          swarmId: this.options.swarmId,
          seat: input.seat,
          generation,
          agentId: input.agentId,
          agentTitle: input.agentTitle ?? current?.agentTitle ?? null,
          workspaceId: input.workspaceId ?? current?.workspaceId ?? null,
          status: "active",
          ownerInstallation: sameAgent ? current.ownerInstallation : this.options.installationId,
          managed: sameAgent ? current.managed || (input.managed ?? false) : (input.managed ?? false),
          leaseHolder: `${input.agentId}:${randomBytes(8).toString("hex")}`,
          leaseExpiresAt: new Date(now + input.ttlMs).toISOString(),
          createdAt: current?.createdAt ?? iso,
          updatedAt: iso,
          labels: { ...(current?.labels ?? {}), ...(input.labels ?? {}) },
        });
        await this.log.append({ op: "claim", record }, iso);
        this.apply({ op: "claim", record });
        return { record, created: !current, renewed: sameAgent };
      }),
    );
  }

  /** Extends a lease only for the agent that holds the seat. */
  async renew(input: { seat: string; agentId: string; ttlMs: number }): Promise<SeatRecord> {
    return this.queue.run(() =>
      this.withSeatLock(input.seat, async () => {
        const current = this.seats.get(input.seat);
        if (!current || current.agentId !== input.agentId || current.status !== "active") {
          throw new SwarmError(ErrorCode.LEASE_LOST, `seat "${input.seat}" is no longer held by this agent`);
        }
        const now = this.clock.now();
        if (current.leaseExpiresAt !== null && Date.parse(current.leaseExpiresAt) <= now) {
          throw new SwarmError(ErrorCode.LEASE_LOST, `seat "${input.seat}" lease expired; re-claim it`);
        }
        const record: SeatRecord = {
          ...current,
          leaseHolder: `${input.agentId}:${randomBytes(8).toString("hex")}`,
          leaseExpiresAt: new Date(now + input.ttlMs).toISOString(),
          updatedAt: this.clock.iso(),
        };
        await this.log.append({ op: "update", record }, this.clock.iso());
        this.apply({ op: "update", record });
        return record;
      }),
    );
  }

  /** Marks a seat vacant. The agent is not touched; archiving is a separate, owned decision. */
  async release(input: { seat: string; agentId: string; status?: SeatStatus }): Promise<SeatRecord | null> {
    return this.queue.run(() =>
      this.withSeatLock(input.seat, async () => {
        const current = this.seats.get(input.seat);
        if (!current || current.agentId !== input.agentId) return null;
        const record: SeatRecord = {
          ...current,
          status: input.status ?? "vacant",
          leaseHolder: null,
          leaseExpiresAt: null,
          updatedAt: this.clock.iso(),
        };
        await this.log.append({ op: "update", record }, this.clock.iso());
        this.apply({ op: "update", record });
        return record;
      }),
    );
  }

  async setStatus(seat: string, status: SeatStatus): Promise<SeatRecord | null> {
    return this.queue.run(() =>
      this.withSeatLock(seat, async () => {
        const current = this.seats.get(seat);
        if (!current) return null;
        const record: SeatRecord = { ...current, status, updatedAt: this.clock.iso() };
        await this.log.append({ op: "update", record }, this.clock.iso());
        this.apply({ op: "update", record });
        return record;
      }),
    );
  }

  /** True only when this installation owns the agent behind the seat. */
  ownedBy(seat: SeatRecord | undefined, installationId: string): boolean {
    return Boolean(seat && seat.managed && seat.ownerInstallation === installationId);
  }

  private async withSeatLock<T>(seat: string, fn: () => Promise<T>): Promise<T> {
    const lock = new LeaseLock(path.join(this.options.dir, "locks", `seat-${seat}`), this.clock);
    const lease = await lock.acquire({ holder: this.options.installationId, ttlMs: 10_000, timeoutMs: 10_000 });
    try {
      return await fn();
    } finally {
      await lease.release();
    }
  }

  async compact(): Promise<void> {
    await this.queue.run(async () => {
      await this.log.compact({ op: "snapshot", seats: this.list() }, this.clock.iso());
    });
  }
}
