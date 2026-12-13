import path from "node:path";
import { randomBytes } from "node:crypto";
import { compareMail, MailEnvelopeSchema, type MailAddress, type MailEnvelope, type MailKind } from "../shared/protocol";
import type { Clock } from "./clock";
import { DurableLog } from "./journal";
import { Queue } from "./files";
import { ErrorCode, SwarmError } from "./errors";
import { TokenBucket } from "./limits";

type MailOp =
  | { op: "send"; mail: MailEnvelope }
  | { op: "ack"; by: string; ids: string[]; at: string }
  | { op: "reject"; id: string; reason: string; at: string }
  | {
      op: "snapshot";
      mails: MailEnvelope[];
      acked: Record<string, string[]>;
      senderSeq: Record<string, number>;
      lamport: number;
    };

export interface MailboxOptions {
  dir: string;
  swarmId: string;
  clock: Clock;
  /** Maximum unacknowledged mail kept before senders get backpressure. */
  maxBacklog: number;
  /** Maximum body size in bytes. */
  maxMessageBytes: number;
  /** Per-seat send budget per minute. */
  rateLimitPerMinute: number;
}

export interface SendMailInput {
  from: { seat: string; agentId: string };
  to: MailAddress;
  kind: MailKind;
  subject?: string;
  body: string;
  term?: number;
  fencingToken?: number;
  inReplyTo?: string | null;
  externalId?: string | null;
}

/**
 * Durable, totally ordered agent mail.
 *
 * Ordering is (Lamport clock, sender sequence, wall clock, seat, nonce) - see
 * compareMail. Wall clock alone never decides order. Every send is appended to
 * a fsynced log before it is acknowledged, so queued mail survives a daemon
 * restart, and every envelope id is delivered at most once.
 */
export class SwarmMailbox {
  private readonly log: DurableLog<MailOp>;
  private readonly queue = new Queue();
  private readonly mails = new Map<string, MailEnvelope>();
  private readonly externalIds = new Set<string>();
  private readonly acked = new Map<string, Set<string>>();
  private readonly senderSeq = new Map<string, number>();
  private readonly rate: TokenBucket;
  private lamport = 0;
  private opened = false;

  constructor(private readonly options: MailboxOptions) {
    this.log = new DurableLog<MailOp>(path.join(options.dir, "mail"), "mail");
    this.rate = new TokenBucket(options.rateLimitPerMinute, options.rateLimitPerMinute / 60_000, () => options.clock.now());
  }

  get lamportClock(): number {
    return this.lamport;
  }

  /** Unacknowledged mail across all recipients. */
  get backlog(): number {
    let total = 0;
    for (const mail of this.mails.values()) {
      const acked = this.acked.get(mail.to.kind === "agent" ? mail.to.agentId : mail.to.kind === "seat" ? `seat:${mail.to.seat}` : `role:${mail.to.role}`);
      if (!acked?.has(mail.id)) total += 1;
    }
    return total;
  }

  async open(): Promise<void> {
    const { snapshot, entries } = await this.log.open();
    if (snapshot) this.apply(snapshot);
    for (const item of entries) this.apply(item.entry);
    this.opened = true;
  }

  private apply(op: MailOp): void {
    if (op.op === "send") {
      const mail = op.mail;
      this.mails.set(mail.id, mail);
      if (mail.externalId) this.externalIds.add(mail.externalId);
      this.lamport = Math.max(this.lamport, mail.lamport);
      const key = `${mail.from.seat}`;
      this.senderSeq.set(key, Math.max(this.senderSeq.get(key) ?? 0, mail.senderSeq));
    } else if (op.op === "ack") {
      for (const id of op.ids) {
        const mail = this.mails.get(id);
        if (!mail) continue;
        const key = addressKey(mail.to);
        const set = this.acked.get(key) ?? new Set<string>();
        set.add(id);
        this.acked.set(key, set);
      }
    } else if (op.op === "snapshot") {
      this.mails.clear();
      this.externalIds.clear();
      this.acked.clear();
      this.senderSeq.clear();
      for (const mail of op.mails) {
        this.mails.set(mail.id, mail);
        if (mail.externalId) this.externalIds.add(mail.externalId);
      }
      for (const [key, ids] of Object.entries(op.acked)) this.acked.set(key, new Set(ids));
      for (const [key, seq] of Object.entries(op.senderSeq)) this.senderSeq.set(key, seq);
      this.lamport = op.lamport;
    }
  }

  private requireOpen(): void {
    if (!this.opened) throw new SwarmError(ErrorCode.INTERNAL, "mailbox not opened");
  }

  /** Next Lamport value for an outgoing message; merges any clock observed from peers. */
  private nextLamport(): number {
    this.lamport += 1;
    return this.lamport;
  }

  private nextSenderSeq(seat: string): number {
    const next = (this.senderSeq.get(seat) ?? 0) + 1;
    this.senderSeq.set(seat, next);
    return next;
  }

  async send(input: SendMailInput): Promise<MailEnvelope> {
    this.requireOpen();
    return this.queue.run(async () => {
      const bytes = Buffer.byteLength(input.body ?? "", "utf8");
      if (bytes > this.options.maxMessageBytes) {
        throw new SwarmError(ErrorCode.INVALID_INPUT, `message body is ${bytes} bytes; limit is ${this.options.maxMessageBytes}`);
      }
      if (this.backlog >= this.options.maxBacklog) {
        throw new SwarmError(ErrorCode.BACKPRESSURE, "mail backlog is full; wait for recipients to read", { retryable: true });
      }
      const rate = this.rate.take(input.from.seat);
      if (!rate.ok) {
        throw new SwarmError(ErrorCode.RATE_LIMITED, `rate limited; retry in ${Math.ceil(rate.retryAfterMs / 1000)}s`, { retryable: true, details: { retryAfterMs: Math.ceil(rate.retryAfterMs) } });
      }
      if (input.kind.startsWith("rotation.")) {
        if (input.term === undefined || input.fencingToken === undefined) {
          throw new SwarmError(ErrorCode.INVALID_INPUT, "rotation messages must carry the leader term and fencing token");
        }
      }
      const lamport = this.nextLamport();
      const senderSeq = this.nextSenderSeq(input.from.seat);
      const nonce = randomBytes(8).toString("hex");
      const mail = MailEnvelopeSchema.parse({
        v: 1,
        id: `m_${lamport}_${senderSeq}_${nonce}`,
        swarmId: this.options.swarmId,
        from: input.from,
        to: input.to,
        kind: input.kind,
        subject: input.subject ?? "",
        body: input.body,
        sentAt: this.options.clock.iso(),
        lamport,
        senderSeq,
        nonce,
        term: input.term,
        fencingToken: input.fencingToken,
        inReplyTo: input.inReplyTo ?? null,
        externalId: input.externalId ?? null,
      });
      await this.log.append({ op: "send", mail }, this.options.clock.iso());
      this.apply({ op: "send", mail });
      return mail;
    });
  }

  /**
   * Ingests a mail produced elsewhere (Paseo Mail bridge or a peer daemon).
   * Idempotent by envelope id and external id. The Lamport clock is merged so
   * later local sends sort after anything observed.
   */
  async observe(mail: MailEnvelope): Promise<{ accepted: boolean; reason?: string }> {
    this.requireOpen();
    return this.queue.run(async () => {
      const parsed = MailEnvelopeSchema.parse(mail);
      if (this.mails.has(parsed.id)) return { accepted: false, reason: "duplicate" };
      if (parsed.externalId && this.externalIds.has(parsed.externalId)) return { accepted: false, reason: "duplicate-external" };
      if (this.backlog >= this.options.maxBacklog) {
        throw new SwarmError(ErrorCode.BACKPRESSURE, "mail backlog is full", { retryable: true });
      }
      await this.log.append({ op: "send", mail: parsed }, this.options.clock.iso());
      this.apply({ op: "send", mail: parsed });
      return { accepted: true };
    });
  }

  /** Mail addressed to a seat, role or agent, in total order. */
  listFor(address: MailAddress, options: { limit?: number; unackedOnly?: boolean } = {}): MailEnvelope[] {
    this.requireOpen();
    const key = addressKey(address);
    const acked = this.acked.get(key) ?? new Set<string>();
    const limit = options.limit ?? 100;
    return [...this.mails.values()]
      .filter((mail) => matches(mail.to, address))
      .filter((mail) => (options.unackedOnly === false ? true : !acked.has(mail.id)))
      .sort(compareMail)
      .slice(0, limit);
  }

  /** Newest-first page for the dashboard, without touching ack state. */
  listAll(limit = 100): MailEnvelope[] {
    this.requireOpen();
    return [...this.mails.values()].sort(compareMail).reverse().slice(0, limit);
  }

  get(id: string): MailEnvelope | undefined {
    return this.mails.get(id);
  }

  /** Acknowledges mail for a recipient. Ack is idempotent. */
  async ack(address: MailAddress, ids: string[]): Promise<number> {
    this.requireOpen();
    return this.queue.run(async () => {
      const key = addressKey(address);
      const already = this.acked.get(key) ?? new Set<string>();
      const fresh = [...new Set(ids)].filter((id) => {
        const mail = this.mails.get(id);
        return mail !== undefined && matches(mail.to, address) && !already.has(id);
      });
      if (fresh.length === 0) return 0;
      await this.log.append({ op: "ack", by: key, ids: fresh, at: this.options.clock.iso() }, this.options.clock.iso());
      this.apply({ op: "ack", by: key, ids: fresh, at: this.options.clock.iso() });
      return fresh.length;
    });
  }

  /** Compacts the log. Called after recovery or on a cadence, never mid-send. */
  async compact(): Promise<void> {
    await this.queue.run(async () => {
      const snapshot: MailOp = {
        op: "snapshot",
        mails: [...this.mails.values()],
        acked: Object.fromEntries([...this.acked.entries()].map(([key, set]) => [key, [...set]])),
        senderSeq: Object.fromEntries(this.senderSeq),
        lamport: this.lamport,
      };
      await this.log.compact(snapshot, this.options.clock.iso());
    });
  }
}

export function addressKey(address: MailAddress): string {
  switch (address.kind) {
    case "agent":
      return address.agentId;
    case "seat":
      return `seat:${address.seat}`;
    case "role":
      return `role:${address.role}`;
    default:
      return `unknown:${JSON.stringify(address)}`;
  }
}

function matches(target: MailAddress, address: MailAddress): boolean {
  if (address.kind === "agent") return target.kind === "agent" && target.agentId === address.agentId;
  if (address.kind === "seat") return target.kind === "seat" && target.seat === address.seat;
  return target.kind === "role" && target.role === address.role;
}
