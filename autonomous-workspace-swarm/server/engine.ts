import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  DEFAULT_SETTINGS,
  MailEnvelopeSchema,
  type MailAddress,
  type MailEnvelope,
  type MailKind,
  type Metrics,
  type Proposal,
  type SeatRecord,
  type SwarmSettings,
  type TaskRecord,
  emptyMetrics,
} from "../shared/protocol";
import { systemClock, type Clock } from "./clock";
import { ErrorCode, SwarmError } from "./errors";
import { LeaderElection } from "./leases";
import { SwarmMailbox, addressKey } from "./mailbox";
import { SeatRegistry } from "./seats";
import { TaskBoard } from "./tasks";
import { RotationCoordinator } from "./rotation";
import { TaskRegistry } from "./stop";
import { agentsLedgerDir, loadOrCreateInstallationId, pluginDataRoot, swarmDir } from "./paths";
import { Queue, ensureDir, listDir, readJsonMaybe, writeAtomic } from "./files";
import { Semaphore } from "./limits";

export interface SwarmMeta {
  id: string;
  name: string;
  createdAt: string;
  createdBy: string;
}

export interface EngineOptions {
  /** Defaults to $PASEO_HOME/plugin-data/command/swarm. */
  dataRoot?: string;
  settings?: Partial<SwarmSettings>;
  clock?: Clock;
  installationId?: string;
  logger?: { debug(message: string): void; info(message: string): void; warn(message: string): void; error(message: string): void };
}

const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

/** One swarm's durable state. */
export class Swarm {
  readonly mailbox: SwarmMailbox;
  readonly seats: SeatRegistry;
  readonly tasks: TaskBoard;
  readonly rotation: RotationCoordinator;
  readonly leader: LeaderElection;
  meta: SwarmMeta;

  constructor(
    readonly id: string,
    readonly dir: string,
    meta: SwarmMeta,
    options: { settings: SwarmSettings; clock: Clock; installationId: string; dataRoot: string },
  ) {
    this.meta = meta;
    this.mailbox = new SwarmMailbox({
      dir,
      swarmId: id,
      clock: options.clock,
      maxBacklog: options.settings.maxMailBacklog,
      maxMessageBytes: options.settings.maxMessageBytes,
      rateLimitPerMinute: options.settings.rateLimitPerMinute,
    });
    this.seats = new SeatRegistry({
      dir,
      swarmId: id,
      clock: options.clock,
      installationId: options.installationId,
      maxSeats: options.settings.maxSeatsPerSwarm,
    });
    this.tasks = new TaskBoard({
      dir,
      swarmId: id,
      clock: options.clock,
      maxInflightPerSeat: options.settings.maxInflightTasksPerSeat,
      defaultMaxAttempts: 3,
    });
    this.rotation = new RotationCoordinator({ dir, swarmId: id, clock: options.clock, proposalTtlMs: 600_000 });
    this.leader = new LeaderElection({ dir, swarmId: id, clock: options.clock, installationId: options.installationId });
  }

  async open(): Promise<void> {
    await this.mailbox.open();
    await this.seats.open();
    await this.tasks.open();
    await this.rotation.open();
  }

  async close(): Promise<void> {
    await this.leader.release();
  }
}

/**
 * The swarm engine: owns every swarm's state, enforces the safety invariants,
 * and is free of Paseo SDK types so it can be tested without a daemon.
 */
export class SwarmEngine {
  private readonly swarms = new Map<string, Swarm>();
  private readonly metrics: Metrics = emptyMetrics();
  private readonly tickQueue = new Queue();
  private readonly installationId: string;
  private readonly settings: SwarmSettings;
  private readonly clock: Clock;
  private readonly dataRoot: string;
  private readonly logger: NonNullable<EngineOptions["logger"]>;
  readonly stops: TaskRegistry;
  /** Bounds concurrent tool calls across all agents. */
  readonly globalPermits = new Semaphore(32);
  private readonly observedTerms = new Map<string, number>();
  private readonly appliedProposals = new Set<string>();
  private recoveredAt: string | null = null;
  private opened = false;

  private constructor(options: EngineOptions, installationId: string, dataRoot: string) {
    this.installationId = installationId;
    this.settings = { ...DEFAULT_SETTINGS, ...(options.settings ?? {}) };
    this.clock = options.clock ?? systemClock;
    this.dataRoot = dataRoot;
    this.logger = options.logger ?? silentLogger;
    this.stops = new TaskRegistry({
      stopGraceMs: this.settings.stopGraceMs,
      now: () => this.clock.now(),
      onOrphan: (task) => this.logger.warn(`stop orphaned a task in swarm ${task.swarmId}`),
    });
  }

  static async create(options: EngineOptions = {}): Promise<SwarmEngine> {
    const dataRoot = options.dataRoot ?? pluginDataRoot();
    const installationId = options.installationId ?? (await loadOrCreateInstallationId(dataRoot));
    const engine = new SwarmEngine(options, installationId, dataRoot);
    await engine.open();
    return engine;
  }

  get installation(): string {
    return this.installationId;
  }

  get settingsSnapshot(): SwarmSettings {
    return this.settings;
  }

  get recoveryTime(): string | null {
    return this.recoveredAt;
  }

  private async open(): Promise<void> {
    if (this.opened) return;
    await ensureDir(this.dataRoot);
    await ensureDir(agentsLedgerDir(this.dataRoot));
    const swarmRoot = path.join(this.dataRoot, "swarms");
    await ensureDir(swarmRoot);
    for (const entry of await listDir(swarmRoot)) {
      const dir = path.join(swarmRoot, entry);
      const meta = await readJsonMaybe<SwarmMeta>(path.join(dir, "meta.json"));
      if (!meta) continue;
      const swarm = new Swarm(meta.id, dir, meta, {
        settings: this.settings,
        clock: this.clock,
        installationId: this.installationId,
        dataRoot: this.dataRoot,
      });
      await swarm.open();
      this.swarms.set(meta.id, swarm);
    }
    // Recovering durable logs is a restart-safe operation: queued mail, seats,
    // tasks and proposals are all rebuilt from disk before any tool serves.
    for (const swarm of this.swarms.values()) {
      if (swarm.mailbox.lamportClock > 0) await swarm.mailbox.compact().catch(() => undefined);
      await swarm.seats.compact().catch(() => undefined);
      await swarm.tasks.compact().catch(() => undefined);
      await swarm.rotation.compact().catch(() => undefined);
    }
    this.recoveredAt = this.swarms.size > 0 ? this.clock.iso() : null;
    this.opened = true;
    this.logger.info(`swarm engine opened with ${this.swarms.size} swarm(s)`);
  }

  async createSwarm(input: { name: string; createdBy: string }): Promise<SwarmMeta> {
    const id = randomUUID();
    const meta: SwarmMeta = { id, name: input.name.slice(0, 120), createdAt: this.clock.iso(), createdBy: input.createdBy };
    const dir = swarmDir(this.dataRoot, id);
    await ensureDir(dir);
    await writeAtomic(path.join(dir, "meta.json"), JSON.stringify(meta));
    const swarm = new Swarm(id, dir, meta, {
      settings: this.settings,
      clock: this.clock,
      installationId: this.installationId,
      dataRoot: this.dataRoot,
    });
    await swarm.open();
    this.swarms.set(id, swarm);
    return meta;
  }

  listSwarms(): SwarmMeta[] {
    return [...this.swarms.values()].map((swarm) => swarm.meta).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  getSwarm(id: string): Swarm {
    const swarm = this.swarms.get(id);
    if (!swarm) throw new SwarmError(ErrorCode.NOT_FOUND, "swarm not found");
    return swarm;
  }

  /** Finds the swarm an agent is registered in. */
  swarmOfAgent(agentId: string): Swarm | null {
    for (const swarm of this.swarms.values()) {
      if (swarm.seats.findByAgent(agentId)) return swarm;
    }
    return null;
  }

  /** Resolves an agent's swarm, or validates an explicit id against membership. */
  resolveSwarm(agentId: string, swarmId?: string): Swarm {
    if (swarmId) {
      const swarm = this.getSwarm(swarmId);
      if (!swarm.seats.findByAgent(agentId)) {
        throw new SwarmError(ErrorCode.UNAUTHORIZED, "agent is not registered in that swarm");
      }
      return swarm;
    }
    const swarm = this.swarmOfAgent(agentId);
    if (!swarm) {
      const only = this.swarms.size === 1 ? [...this.swarms.values()][0] : null;
      if (only) return only;
      throw new SwarmError(ErrorCode.NOT_FOUND, "agent is not in a swarm; pass swarmId or call swarm_join");
    }
    return swarm;
  }

  /** Registers an agent in a seat. One agent holds at most one seat per swarm. */
  async join(input: {
    swarmId: string;
    seat: string;
    agentId: string;
    agentTitle?: string | null;
    workspaceId?: string | null;
    managed?: boolean;
    labels?: Record<string, string>;
  }): Promise<SeatRecord> {
    const swarm = this.getSwarm(input.swarmId);
    const existing = swarm.seats.findByAgent(input.agentId);
    if (existing && existing.seat !== input.seat) {
      throw new SwarmError(ErrorCode.CONFLICT, `agent already holds seat "${existing.seat}" in this swarm; release it first`);
    }
    const { record } = await swarm.seats.claim({
      seat: input.seat,
      agentId: input.agentId,
      agentTitle: input.agentTitle,
      workspaceId: input.workspaceId,
      managed: input.managed ?? false,
      ttlMs: this.settings.leaseTtlMs,
      labels: input.labels,
    });
    // Joining also makes the agent eligible for leadership if the swarm has none.
    await this.ensureLeader(swarm);
    return record;
  }

  seatOf(swarmId: string, agentId: string): SeatRecord {
    const swarm = this.getSwarm(swarmId);
    const seat = swarm.seats.findByAgent(agentId);
    if (!seat) {
      throw new SwarmError(ErrorCode.UNAUTHORIZED, "agent is not registered in this swarm; call swarm_join first");
    }
    if (seat.status === "quarantined") {
      throw new SwarmError(ErrorCode.QUARANTINED, "seat is quarantined after repeated invalid operations");
    }
    if (seat.status !== "active") {
      throw new SwarmError(ErrorCode.UNAUTHORIZED, `seat is ${seat.status}; re-claim it with swarm_join`);
    }
    return seat;
  }

  async heartbeat(input: { swarmId: string; agentId: string }): Promise<SeatRecord> {
    const swarm = this.getSwarm(input.swarmId);
    const seat = this.seatOf(input.swarmId, input.agentId);
    return swarm.seats.renew({ seat: seat.seat, agentId: input.agentId, ttlMs: this.settings.leaseTtlMs });
  }

  // ------------------------------------------------------------------ mail

  async sendMail(input: {
    swarmId: string;
    agentId: string;
    to: MailAddress;
    kind: MailKind;
    subject?: string;
    body: string;
    inReplyTo?: string | null;
  }): Promise<MailEnvelope> {
    const swarm = this.getSwarm(input.swarmId);
    const seat = this.seatOf(input.swarmId, input.agentId);
    const leader = await swarm.leader.liveLeader();
    const mail = await swarm.mailbox.send({
      from: { seat: seat.seat, agentId: input.agentId },
      to: input.to,
      kind: input.kind,
      subject: input.subject,
      body: input.body,
      term: input.kind.startsWith("rotation.") ? leader?.term : undefined,
      fencingToken: input.kind.startsWith("rotation.") ? leader?.fencingToken : undefined,
      inReplyTo: input.inReplyTo,
    });
    this.metrics.mailSent += 1;
    return mail;
  }

  /** Mail addressed to the agent's seat, its id, or one of its roles. */
  readMail(input: { swarmId: string; agentId: string; limit?: number; unackedOnly?: boolean }): MailEnvelope[] {
    const swarm = this.getSwarm(input.swarmId);
    const seat = this.seatOf(input.swarmId, input.agentId);
    const seen = new Set<string>();
    const out: MailEnvelope[] = [];
    const addresses: MailAddress[] = [{ kind: "seat", seat: seat.seat }, { kind: "agent", agentId: input.agentId }];
    for (const role of Object.keys(seat.labels).filter((label) => label.startsWith("role:"))) {
      addresses.push({ kind: "role", role: role.slice("role:".length) });
    }
    for (const address of addresses) {
      for (const mail of swarm.mailbox.listFor(address, { limit: input.limit ?? 50, unackedOnly: input.unackedOnly ?? true })) {
        if (seen.has(mail.id)) continue;
        seen.add(mail.id);
        out.push(mail);
      }
    }
    return out.sort((a, b) => a.lamport - b.lamport || a.senderSeq - b.senderSeq).slice(0, input.limit ?? 50);
  }

  async ackMail(input: { swarmId: string; agentId: string; ids: string[] }): Promise<number> {
    const swarm = this.getSwarm(input.swarmId);
    const seat = this.seatOf(input.swarmId, input.agentId);
    const acked = await swarm.mailbox.ack({ kind: "seat", seat: seat.seat }, input.ids);
    await swarm.mailbox.ack({ kind: "agent", agentId: input.agentId }, input.ids);
    return acked;
  }

  // ------------------------------------------------------------------ tasks

  async createTask(input: { swarmId: string; agentId: string; title: string; description?: string; maxAttempts?: number }): Promise<TaskRecord> {
    const swarm = this.getSwarm(input.swarmId);
    const seat = this.seatOf(input.swarmId, input.agentId);
    return swarm.tasks.create({ ...input, createdBy: seat.seat });
  }

  async claimTask(input: { swarmId: string; agentId: string }): Promise<TaskRecord | null> {
    const swarm = this.getSwarm(input.swarmId);
    const seat = this.seatOf(input.swarmId, input.agentId);
    const task = await swarm.tasks.claim({ seat: seat.seat, agentId: input.agentId, leaseMs: this.settings.leaseTtlMs * 2 });
    if (task) this.metrics.tasksClaimed += 1;
    return task;
  }

  async completeTask(input: { swarmId: string; taskId: string; claimNonce: string; result: string }): Promise<TaskRecord> {
    const swarm = this.getSwarm(input.swarmId);
    const task = await swarm.tasks.complete(input);
    this.metrics.tasksCompleted += 1;
    return task;
  }

  async failTask(input: { swarmId: string; taskId: string; claimNonce: string; error: string; retryable?: boolean }): Promise<TaskRecord> {
    const swarm = this.getSwarm(input.swarmId);
    const task = await swarm.tasks.fail(input);
    this.metrics.tasksFailed += 1;
    return task;
  }

  // --------------------------------------------------------------- rotation

  async propose(input: { swarmId: string; agentId: string; kind: Proposal["kind"]; payload: Record<string, unknown> }): Promise<Proposal> {
    const swarm = this.getSwarm(input.swarmId);
    const seat = this.seatOf(input.swarmId, input.agentId);
    const leader = await swarm.leader.liveLeader();
    return swarm.rotation.propose({ kind: input.kind, proposerSeat: seat.seat, term: leader?.term ?? 0, payload: input.payload });
  }

  async vote(input: { swarmId: string; agentId: string; proposalId: string; approve: boolean }): Promise<Proposal> {
    const swarm = this.getSwarm(input.swarmId);
    const seat = this.seatOf(input.swarmId, input.agentId);
    return swarm.rotation.vote({ proposalId: input.proposalId, seat: seat.seat, approve: input.approve });
  }

  /**
   * Leader tick: renew or acquire leadership, then serve rotation decisions.
   * Every decision is validated against the current term and fencing token
   * before it is applied.
   */
  async tick(): Promise<void> {
    await this.tickQueue.run(async () => {
      for (const swarm of this.swarms.values()) {
        const record = await swarm.leader.acquire({
          seat: "coordinator",
          agentId: null,
          ttlMs: this.settings.leaseTtlMs,
          waitMs: 0,
        });
        if (record) {
          if (this.observedTerms.get(swarm.id) !== record.term) {
            this.observedTerms.set(swarm.id, record.term);
            this.metrics.leaseAcquisitions += 1;
          }
          await swarm.rotation.expire({ currentTerm: record.term });
          for (const proposal of swarm.rotation.openProposals()) {
            const decided = await swarm.rotation.decide({
              proposalId: proposal.id,
              leaderTerm: record.term,
              leaderFencing: record.fencingToken,
              activeSeats: Math.max(1, swarm.seats.active().length),
            });
            if (decided.status === "accepted") await this.applyDecision(swarm, decided, record.term, record.fencingToken);
          }
        }
        await swarm.tasks.expireStale();
        await this.reapSeats(swarm);
      }
    });
  }

  /** Applies accepted decisions only inside this installation's ownership. */
  private async applyDecision(swarm: Swarm, proposal: Proposal, term: number, fencingToken: number): Promise<void> {
    await swarm.leader.assertCurrent(term, fencingToken);
    if (proposal.kind !== "archive") return; // rotate/assign/spawn/policy are executed by the spawner adapter
    const target = typeof proposal.payload.seat === "string" ? proposal.payload.seat : null;
    if (!target) return;
    const seat = swarm.seats.get(target);
    if (!swarm.seats.ownedBy(seat, this.installationId)) {
      this.logger.warn(`refused to archive seat ${target}: not owned by this installation`);
      return;
    }
    await swarm.seats.setStatus(target, "stopping");
  }

  /** Marks expired seats vacant, or stopping when this installation owns the agent. */
  private async reapSeats(swarm: Swarm): Promise<void> {
    const now = this.clock.now();
    for (const seat of swarm.seats.list()) {
      if (seat.status !== "active" || seat.leaseExpiresAt === null || Date.parse(seat.leaseExpiresAt) > now) continue;
      const owned = swarm.seats.ownedBy(seat, this.installationId);
      await swarm.seats.setStatus(seat.seat, owned ? "stopping" : "vacant");
      if (!owned) this.logger.warn(`seat ${seat.seat} expired; leaving its agent untouched (not owned by this installation)`);
    }
  }

  private async ensureLeader(swarm: Swarm): Promise<void> {
    if (await swarm.leader.liveLeader()) return;
    await swarm.leader.acquire({ seat: "coordinator", agentId: null, ttlMs: this.settings.leaseTtlMs, waitMs: 0 });
  }

  // ------------------------------------------------------------------- stop

  /**
   * Stop protocol: abort background tasks, cancel claimed tasks, release the
   * seat lease, and apply the fallback for anything that ignores the abort.
   */
  async stop(input: { swarmId: string; agentId?: string; reason: string }): Promise<{ seatsReleased: number; tasksCancelled: number; report: Awaited<ReturnType<TaskRegistry["stop"]>> }> {
    const swarm = this.getSwarm(input.swarmId);
    const seat = input.agentId ? swarm.seats.findByAgent(input.agentId) : undefined;
    const report = await this.stops.stop({
      scope: input.agentId ? "self" : "swarm",
      target: { swarmId: input.swarmId, agentId: input.agentId ?? null, seat: seat?.seat ?? null },
      reason: input.reason,
      skipAgentId: input.agentId,
    });
    this.metrics.stopRequests += 1;
    this.metrics.stopFallbacks += report.fallbackUsed;
    let tasksCancelled = 0;
    let seatsReleased = 0;
    if (seat) {
      tasksCancelled += await swarm.tasks.cancelForSeat(seat.seat, input.reason);
      if (await swarm.seats.release({ seat: seat.seat, agentId: input.agentId! })) seatsReleased += 1;
    } else {
      for (const item of swarm.seats.list()) {
        if (!swarm.seats.ownedBy(item, this.installationId) || !item.agentId) continue;
        tasksCancelled += await swarm.tasks.cancelForSeat(item.seat, input.reason);
        if (await swarm.seats.release({ seat: item.seat, agentId: item.agentId })) seatsReleased += 1;
      }
    }
    return { seatsReleased, tasksCancelled, report };
  }

  // --------------------------------------------------------------- readouts

  metricsSnapshot(): Metrics {
    return JSON.parse(JSON.stringify(this.metrics)) as Metrics;
  }

  countError(code: string): void {
    this.metrics.errors[code] = (this.metrics.errors[code] ?? 0) + 1;
  }

  async status(swarmId: string): Promise<{
    leader: Awaited<ReturnType<LeaderElection["current"]>>;
    seats: SeatRecord[];
    backlog: number;
    tasks: TaskRecord[];
    proposals: Proposal[];
    metrics: Metrics;
    recoveredAt: string | null;
  }> {
    const swarm = this.getSwarm(swarmId);
    return {
      leader: await swarm.leader.current(),
      seats: swarm.seats.list(),
      backlog: swarm.mailbox.backlog,
      tasks: swarm.tasks.list(),
      proposals: swarm.rotation.list(),
      metrics: this.metricsSnapshot(),
      recoveredAt: this.recoveredAt,
    };
  }

  mailFor(swarmId: string, limit = 100): MailEnvelope[] {
    return this.getSwarm(swarmId).mailbox.listAll(limit);
  }

  /** Accepted proposals of a kind that no executor has applied yet. */
  acceptedUnapplied(kind: Proposal["kind"]): Proposal[] {
    const out: Proposal[] = [];
    for (const swarm of this.swarms.values()) {
      for (const proposal of swarm.rotation.list()) {
        if (proposal.status === "accepted" && proposal.kind === kind && !this.appliedProposals.has(proposal.id)) out.push(proposal);
      }
    }
    return out;
  }

  markApplied(proposalId: string): void {
    this.appliedProposals.add(proposalId);
  }

  async close(): Promise<void> {
    this.stops.abortAll("plugin shutting down");
    for (const swarm of this.swarms.values()) await swarm.close();
    this.swarms.clear();
  }
}

export { MailEnvelopeSchema, addressKey };
