import path from "node:path";
import { LeaderRecordSchema, type LeaderRecord } from "../shared/protocol";
import type { Clock } from "./clock";
import { ErrorCode, SwarmError } from "./errors";
import { LeaseLock, readJsonMaybe, writeAtomic, type LockLease } from "./files";

export interface LeaderElectionOptions {
  /** Directory for this swarm's state. */
  dir: string;
  swarmId: string;
  clock: Clock;
  installationId: string;
}

/**
 * Leader election over a file lease with fencing tokens.
 *
 *  - Mutual exclusion: O_EXCL creation of the lock directory.
 *  - Liveness: an expired lease is taken over; the winner gets a higher
 *    fencing token and a higher term.
 *  - Safety: every state write carries (term, fencingToken) and is refused if
 *    the current leader record moved past it. A paused former leader can
 *    therefore never commit a stale decision.
 */
export class LeaderElection {
  private readonly lock: LeaseLock;
  private lease: LockLease | null = null;

  constructor(private readonly options: LeaderElectionOptions) {
    this.lock = new LeaseLock(path.join(options.dir, "leader.lock"), options.clock);
  }

  private recordFile(): string {
    return path.join(this.options.dir, "leader.json");
  }

  async current(): Promise<LeaderRecord | null> {
    const record = await readJsonMaybe<LeaderRecord>(this.recordFile());
    if (!record) return null;
    const parsed = LeaderRecordSchema.safeParse(record);
    return parsed.success ? parsed.data : null;
  }

  /** The live leader, or null when the record is missing or its lease expired. */
  async liveLeader(): Promise<LeaderRecord | null> {
    const record = await this.current();
    if (!record) return null;
    if (Date.parse(record.expiresAt) <= this.options.clock.now()) return null;
    return record;
  }

  /**
   * Tries to become leader within `waitMs`. Returns the new record, or null when
   * another live leader holds the swarm.
   */
  async acquire(input: { seat: string; agentId: string | null; ttlMs: number; waitMs?: number }): Promise<LeaderRecord | null> {
    const deadline = this.options.clock.now() + (input.waitMs ?? 0);
    for (;;) {
      if (this.lease) {
        const held = await this.lease.isHeld();
        if (held) {
          const renewed = await this.renew(input.ttlMs);
          if (renewed) return this.current();
        }
        this.lease = null;
      }
      const lease = await this.lock.tryAcquire({
        holder: `${this.options.installationId}:${input.seat}`,
        ttlMs: input.ttlMs,
        term: (await this.current())?.term ?? 0,
      });
      if (lease) {
        this.lease = lease;
        const previous = await this.current();
        const record: LeaderRecord = LeaderRecordSchema.parse({
          swarmId: this.options.swarmId,
          seat: input.seat,
          agentId: input.agentId,
          term: (previous?.term ?? 0) + 1,
          fencingToken: lease.owner.fencingToken,
          holderNonce: lease.owner.nonce,
          acquiredAt: this.options.clock.iso(),
          expiresAt: lease.owner.expiresAt,
          heartbeatAt: this.options.clock.iso(),
        });
        await writeAtomic(this.recordFile(), JSON.stringify(record));
        return record;
      }
      if (this.options.clock.now() >= deadline) return null;
      await new Promise((resolve) => setTimeout(resolve, 20 + Math.floor(Math.random() * 30)));
    }
  }

  /** Extends leadership. Returns false (and drops the lease) when it was lost. */
  async renew(ttlMs: number): Promise<boolean> {
    if (!this.lease) return false;
    const renewed = await this.lease.renew(ttlMs);
    if (!renewed) {
      this.lease = null;
      return false;
    }
    const record = await this.current();
    if (!record || record.holderNonce !== this.lease.owner.nonce) {
      this.lease = null;
      return false;
    }
    const updated: LeaderRecord = {
      ...record,
      heartbeatAt: this.options.clock.iso(),
      expiresAt: this.lease.owner.expiresAt,
    };
    await writeAtomic(this.recordFile(), JSON.stringify(updated));
    return true;
  }

  async release(): Promise<void> {
    const record = await this.current();
    if (record && this.lease && record.holderNonce === this.lease.owner.nonce) {
      const released: LeaderRecord = { ...record, expiresAt: new Date(this.options.clock.now()).toISOString(), heartbeatAt: this.options.clock.iso() };
      await writeAtomic(this.recordFile(), JSON.stringify(released));
    }
    if (this.lease) await this.lease.release();
    this.lease = null;
  }

  isLeader(): boolean {
    return this.lease !== null;
  }

  /**
   * Refuses a stale write. Call immediately before committing any decision
   * that depends on leadership.
   */
  async assertCurrent(term: number, fencingToken: number): Promise<void> {
    const record = await this.current();
    if (!record) throw new SwarmError(ErrorCode.LEASE_LOST, "no leader record");
    if (record.term !== term || record.fencingToken !== fencingToken) {
      throw new SwarmError(ErrorCode.LEASE_LOST, "leadership moved to a newer term", {
        retryable: false,
        details: { expectedTerm: term, currentTerm: record.term },
      });
    }
    if (record.expiresAt && Date.parse(record.expiresAt) <= this.options.clock.now()) {
      throw new SwarmError(ErrorCode.LEASE_LOST, "leader lease expired");
    }
    if (!this.lease || !(await this.lease.isHeld())) {
      throw new SwarmError(ErrorCode.LEASE_LOST, "this process no longer holds the leader lease");
    }
  }

  /** Current record if this process is the leader, else null. */
  async recordIfLeader(): Promise<LeaderRecord | null> {
    if (!this.lease) return null;
    const record = await this.current();
    if (!record || record.holderNonce !== this.lease.owner.nonce) return null;
    if (Date.parse(record.expiresAt) <= this.options.clock.now()) return null;
    return record;
  }
}
