import path from "node:path";
import { randomBytes } from "node:crypto";
import { ProposalSchema, type Proposal, type ProposalKind } from "../shared/protocol";
import type { Clock } from "./clock";
import { ErrorCode, SwarmError } from "./errors";
import { DurableLog } from "./journal";
import { Queue } from "./files";

type RotationOp =
  | { op: "proposal"; proposal: Proposal }
  | { op: "vote"; id: string; seat: string; vote: "approve" | "reject"; at: string }
  | { op: "decision"; id: string; status: Proposal["status"]; at: string; fencing: number | null }
  | { op: "snapshot"; proposals: Proposal[] };

export interface RotationCoordinatorOptions {
  dir: string;
  swarmId: string;
  clock: Clock;
  /** Proposals older than this are superseded on the next tick. */
  proposalTtlMs: number;
}

/**
 * Quorum-based rotation: leader change, seat reassignment, spawn/archive
 * approval. A proposal is bound to the leader term that created it; a decision
 * carries the leader's fencing token. A new leader supersedes everything from
 * older terms, so two leaders can never both apply a rotation.
 */
export class RotationCoordinator {
  private readonly log: DurableLog<RotationOp>;
  private readonly queue = new Queue();
  private readonly proposals = new Map<string, Proposal>();

  constructor(private readonly options: RotationCoordinatorOptions) {
    this.log = new DurableLog<RotationOp>(path.join(options.dir, "rotation"), "rotation");
  }

  async open(): Promise<void> {
    const { snapshot, entries } = await this.log.open();
    if (snapshot) this.apply(snapshot);
    for (const item of entries) this.apply(item.entry);
  }

  private apply(op: RotationOp): void {
    switch (op.op) {
      case "snapshot":
        this.proposals.clear();
        for (const proposal of op.proposals) this.proposals.set(proposal.id, proposal);
        break;
      case "proposal":
        this.proposals.set(op.proposal.id, op.proposal);
        break;
      case "vote": {
        const current = this.proposals.get(op.id);
        if (current) this.proposals.set(op.id, { ...current, votes: { ...current.votes, [op.seat]: op.vote } });
        break;
      }
      case "decision": {
        const current = this.proposals.get(op.id);
        if (current) this.proposals.set(op.id, { ...current, status: op.status, decidedAt: op.at, decisionFencing: op.fencing });
        break;
      }
    }
  }

  list(): Proposal[] {
    return [...this.proposals.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }

  get(id: string): Proposal | undefined {
    return this.proposals.get(id);
  }

  openProposals(): Proposal[] {
    return this.list().filter((proposal) => proposal.status === "open");
  }

  async propose(input: { kind: ProposalKind; proposerSeat: string; term: number; payload: Record<string, unknown> }): Promise<Proposal> {
    return this.queue.run(async () => {
      const nonce = randomBytes(8).toString("hex");
      const iso = this.options.clock.iso();
      const proposal: Proposal = ProposalSchema.parse({
        id: `p_${input.term}_${input.proposerSeat}_${nonce}`,
        swarmId: this.options.swarmId,
        kind: input.kind,
        proposerSeat: input.proposerSeat,
        term: input.term,
        nonce,
        payload: input.payload,
        votes: {},
        status: "open",
        createdAt: iso,
        decidedAt: null,
        decisionFencing: null,
      });
      await this.log.append({ op: "proposal", proposal }, iso);
      this.apply({ op: "proposal", proposal });
      return proposal;
    });
  }

  /** One vote per seat; a later vote replaces an earlier one. */
  async vote(input: { proposalId: string; seat: string; approve: boolean }): Promise<Proposal> {
    return this.queue.run(async () => {
      const proposal = this.proposals.get(input.proposalId);
      if (!proposal) throw new SwarmError(ErrorCode.NOT_FOUND, "proposal not found");
      if (proposal.status !== "open") throw new SwarmError(ErrorCode.CONFLICT, `proposal is ${proposal.status}`);
      const vote = input.approve ? "approve" : "reject";
      await this.log.append({ op: "vote", id: proposal.id, seat: input.seat, vote, at: this.options.clock.iso() }, this.options.clock.iso());
      this.apply({ op: "vote", id: proposal.id, seat: input.seat, vote, at: this.options.clock.iso() });
      return this.proposals.get(proposal.id)!;
    });
  }

  /**
   * Decides an open proposal. Only a leader may decide, and only in its own
   * term: a proposal from an older term is marked superseded, never applied.
   */
  async decide(input: { proposalId: string; leaderTerm: number; leaderFencing: number; activeSeats: number }): Promise<Proposal> {
    return this.queue.run(async () => {
      const proposal = this.proposals.get(input.proposalId);
      if (!proposal) throw new SwarmError(ErrorCode.NOT_FOUND, "proposal not found");
      if (proposal.status !== "open") return proposal;
      if (proposal.term !== input.leaderTerm) {
        return this.recordDecision(proposal.id, "superseded", input.leaderFencing);
      }
      const quorum = Math.floor(Math.max(1, input.activeSeats) / 2) + 1;
      const approvals = Object.values(proposal.votes).filter((vote) => vote === "approve").length;
      const rejections = Object.values(proposal.votes).filter((vote) => vote === "reject").length;
      if (approvals >= quorum) return this.recordDecision(proposal.id, "accepted", input.leaderFencing);
      if (rejections >= quorum) return this.recordDecision(proposal.id, "rejected", input.leaderFencing);
      return proposal;
    });
  }

  private async recordDecision(id: string, status: Proposal["status"], fencing: number): Promise<Proposal> {
    await this.log.append({ op: "decision", id, status, at: this.options.clock.iso(), fencing }, this.options.clock.iso());
    this.apply({ op: "decision", id, status, at: this.options.clock.iso(), fencing });
    return this.proposals.get(id)!;
  }

  /** Supersedes open proposals from older terms and expired ones. Returns how many changed. */
  async expire(input: { currentTerm: number }): Promise<number> {
    return this.queue.run(async () => {
      const now = this.options.clock.now();
      let changed = 0;
      for (const proposal of this.openProposals()) {
        const stale = proposal.term < input.currentTerm;
        const expired = now - Date.parse(proposal.createdAt) > this.options.proposalTtlMs;
        if (!stale && !expired) continue;
        const status: Proposal["status"] = stale ? "superseded" : "expired";
        await this.log.append({ op: "decision", id: proposal.id, status, at: this.options.clock.iso(), fencing: null }, this.options.clock.iso());
        this.apply({ op: "decision", id: proposal.id, status, at: this.options.clock.iso(), fencing: null });
        changed += 1;
      }
      return changed;
    });
  }

  async compact(): Promise<void> {
    await this.queue.run(async () => {
      await this.log.compact({ op: "snapshot", proposals: this.list() }, this.options.clock.iso());
    });
  }
}
