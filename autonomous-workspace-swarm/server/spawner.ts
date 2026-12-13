import path from "node:path";
import { randomBytes } from "node:crypto";
import type { SeatRecord, SwarmSettings } from "../shared/protocol";
import type { Clock } from "./clock";
import { ErrorCode, SwarmError } from "./errors";
import type { SwarmEngine } from "./engine";
import { LeaseLock, sleep } from "./files";
import { withTimeout } from "./limits";
import { resolveWithinRoots } from "./guard";
import type { OwnershipLedger } from "./ledger";
import { SWARM_METADATA_KEY, type PaseoAgentInfo, type PaseoPort } from "./paseo-port";

const CALL_TIMEOUT_MS = 30_000;

export interface SeatSpawnerOptions {
  engine: SwarmEngine;
  paseo: PaseoPort;
  ledger: OwnershipLedger;
  settings: SwarmSettings;
  installationId: string;
  clock: Clock;
  logger?: { warn(message: string): void; info(message: string): void; error(message: string): void };
}

export interface EnsureSeatInput {
  swarmId: string;
  seat: string;
  title?: string;
  prompt?: string;
  cwd?: string;
  workspaceId?: string;
  provider?: string;
}

export interface ArchiveResult {
  archived: boolean;
  reason: string;
}

const SYSTEM_PROMPT = [
  "You are a seat in the Autonomous Workspace Swarm, coordinated through this daemon.",
  "Use the swarm_* tools to join a seat, exchange mail, claim tasks and report results.",
  "Mail is the coordination channel: report outcomes with swarm_mail_send to seat:ellis or your leader.",
  "Never archive, stop or reconfigure another agent's seat. Never paste secrets into mail; pass paths instead.",
  "When the user presses Stop, end your turn immediately and report what you completed.",
].join("\n");

/**
 * Creates, adopts and retires seats.
 *
 * Every spawn is serialized per seat, carries a deterministic idempotency key,
 * stamps ownership metadata on the agent, and is recorded in the ledger before
 * the seat is claimed. A restart therefore adopts what already exists instead
 * of creating a duplicate seat.
 */
export class SeatSpawner {
  constructor(private readonly options: SeatSpawnerOptions) {}

  private get settings(): SwarmSettings {
    return this.options.settings;
  }

  private metadataOf(agent: PaseoAgentInfo): { swarmId?: string; seat?: string; installationId?: string } | null {
    const value = agent.metadata[SWARM_METADATA_KEY];
    return value && typeof value === "object" ? (value as { swarmId?: string; seat?: string; installationId?: string }) : null;
  }

  async ensureSeat(input: EnsureSeatInput): Promise<{ seat: SeatRecord; agentId: string; spawned: boolean }> {
    const engine = this.options.engine;
    const swarm = engine.getSwarm(input.swarmId);
    const clock = this.options.clock;
    const lock = new LeaseLock(path.join(swarm.dir, "locks", `spawn-${input.seat}`), clock);
    let lease;
    try {
      lease = await lock.acquire({ holder: this.options.installationId, ttlMs: 120_000, timeoutMs: 10_000 });
    } catch {
      throw new SwarmError(ErrorCode.CONFLICT, "another spawn is in progress for this seat", { retryable: true });
    }
    try {
      const now = clock.now();
      const existing = swarm.seats.get(input.seat);
      const live = existing?.status === "active" && existing.leaseExpiresAt !== null && Date.parse(existing.leaseExpiresAt) > now;

      if (existing) {
        const current = existing.agentId ? await withTimeout(this.options.paseo.getAgent(existing.agentId), CALL_TIMEOUT_MS, undefined, "getAgent") : null;
        if (live && current && !current.archived) {
          // A live seat is returned as-is. This is the single-Ellis guarantee.
          return { seat: existing, agentId: current.id, spawned: false };
        }
        if (live && existing.agentId && !current) {
          if (existing.ownerInstallation !== this.options.installationId) {
            throw new SwarmError(ErrorCode.SEAT_TAKEN, `seat "${input.seat}" is leased by a missing agent owned by another installation`);
          }
          await swarm.seats.release({ seat: input.seat, agentId: existing.agentId, status: "stopped" });
        }
        if (!live && existing.agentId && current && !current.archived) {
          // The agent is alive even though the lease lapsed: adopt it if ours, never duplicate.
          if (existing.ownerInstallation !== this.options.installationId) {
            throw new SwarmError(ErrorCode.SEAT_TAKEN, `seat "${input.seat}" holds a live agent not owned by this installation`);
          }
          const { record } = await swarm.seats.claim({
            seat: input.seat,
            agentId: current.id,
            agentTitle: current.title,
            workspaceId: current.workspaceId,
            managed: true,
            ttlMs: this.settings.leaseTtlMs,
          });
          return { seat: record, agentId: current.id, spawned: false };
        }
      }

      // Adopt an agent carrying our metadata (daemon restart between create and claim).
      const agents = await withTimeout(this.options.paseo.listAgents(), CALL_TIMEOUT_MS, undefined, "listAgents");
      const match = agents.find((agent) => {
        if (agent.archived) return false;
        const meta = this.metadataOf(agent);
        return meta?.swarmId === input.swarmId && meta.seat === input.seat && meta.installationId === this.options.installationId;
      });
      if (match) {
        const { record } = await swarm.seats.claim({
          seat: input.seat,
          agentId: match.id,
          agentTitle: match.title,
          workspaceId: match.workspaceId,
          managed: true,
          ttlMs: this.settings.leaseTtlMs,
        });
        return { seat: record, agentId: match.id, spawned: false };
      }

      const records = await this.options.ledger.list();
      const alive = records.filter((record) => record.swarmId === input.swarmId && record.status === "spawned").length;
      if (alive >= this.settings.maxSpawnedAgentsPerSwarm) {
        throw new SwarmError(ErrorCode.BACKPRESSURE, `spawn limit reached (${this.settings.maxSpawnedAgentsPerSwarm}) for this swarm`);
      }

      const provider = (input.provider ?? this.settings.defaultProvider).trim();
      if (!provider) {
        throw new SwarmError(ErrorCode.INVALID_INPUT, "no provider configured: set defaultProvider in the plugin settings");
      }
      const cwdHint =
        input.cwd ??
        (input.workspaceId ? await withTimeout(this.options.paseo.workspaceDirectory(input.workspaceId), CALL_TIMEOUT_MS, undefined, "workspaceDirectory") : null) ??
        this.settings.allowedWorkspaceRoots[0];
      if (!cwdHint) {
        throw new SwarmError(ErrorCode.INVALID_INPUT, "no working directory: pass cwd or configure allowedWorkspaceRoots");
      }
      const cwd = await resolveWithinRoots(cwdHint, this.settings.allowedWorkspaceRoots);

      const generation = (existing?.generation ?? 0) + 1;
      const nonce = randomBytes(8).toString("hex");
      const agent = await withTimeout(this.options.paseo.createAgent({
        config: { provider, systemPrompt: SYSTEM_PROMPT },
        cwd,
        title: input.title ?? `${input.seat} · swarm`,
        prompt:
          input.prompt ??
          `You are the "${input.seat}" seat of swarm ${input.swarmId}. Use the swarm tools to join your seat (swarm_join with seat "${input.seat}"), then check your mail and the task board. Report to seat:ellis.`,
        idempotencyKey: `swarm:${input.swarmId}:seat:${input.seat}:gen:${generation}`,
        metadata: { [SWARM_METADATA_KEY]: { swarmId: input.swarmId, seat: input.seat, generation, installationId: this.options.installationId, nonce } },
        labels: { swarm: input.swarmId },
        background: this.settings.spawnBackground,
      }), CALL_TIMEOUT_MS, undefined, "createAgent");

      await this.options.ledger.record({
        agentId: agent.id,
        swarmId: input.swarmId,
        seat: input.seat,
        generation,
        installationId: this.options.installationId,
        nonce,
        status: "spawned",
        createdAt: clock.iso(),
        updatedAt: clock.iso(),
      });

      const { record } = await swarm.seats.claim({
        seat: input.seat,
        agentId: agent.id,
        agentTitle: agent.title,
        workspaceId: agent.workspaceId,
        managed: true,
        ttlMs: this.settings.leaseTtlMs,
      });
      return { seat: record, agentId: agent.id, spawned: true };
    } finally {
      await lease.release();
    }
  }

  /**
   * Archives a seat only when every ownership check passes. Protected seats
   * (Ellis by default) are never archived automatically.
   */
  async archiveOwned(input: { swarmId: string; seat: string; reason: string }): Promise<ArchiveResult> {
    const swarm = this.options.engine.getSwarm(input.swarmId);
    const seat = swarm.seats.get(input.seat);
    if (!seat?.agentId) return { archived: false, reason: "seat has no agent" };
    if (!swarm.seats.ownedBy(seat, this.options.installationId)) {
      return { archived: false, reason: "seat is not owned by this installation" };
    }
    if (this.settings.protectedSeats.includes(input.seat)) {
      return { archived: false, reason: "seat is protected from automatic archiving" };
    }
    if (!(await this.options.ledger.owns(seat.agentId, this.options.installationId))) {
      return { archived: false, reason: "agent is not in this installation's ownership ledger" };
    }
    await withTimeout(this.options.paseo.archive(seat.agentId), CALL_TIMEOUT_MS, undefined, "archive");
    await this.options.ledger.mark(seat.agentId, "archived", this.options.clock.iso());
    await swarm.seats.release({ seat: input.seat, agentId: seat.agentId, status: "stopped" });
    this.options.logger?.info(`archived owned seat ${input.seat} (${input.reason})`);
    return { archived: true, reason: "archived" };
  }

  /**
   * Stop fallback: interrupt the agent, wait, then archive only if it is still
   * running and we own it. Returns what actually happened.
   */
  async interruptAndFallback(input: { swarmId: string; seat: string; agentId: string; waitMs?: number }): Promise<{ interrupted: boolean; archived: boolean }> {
    let interrupted = false;
    try {
      await withTimeout(
        this.options.paseo.send(
          input.agentId,
          "[swarm] The user pressed Stop. End your current work now, report what you have, and do not start new work.",
          "interrupt",
        ),
        CALL_TIMEOUT_MS,
        undefined,
        "send",
      );
      interrupted = true;
    } catch {
      // The agent may already be gone; archiving below still applies.
    }
    const deadline = Date.now() + (input.waitMs ?? Math.min(10_000, this.settings.stopGraceMs));
    for (;;) {
      const agent = await withTimeout(this.options.paseo.getAgent(input.agentId), CALL_TIMEOUT_MS, undefined, "getAgent").catch(() => null);
      if (!agent || agent.archived || agent.status === "idle" || agent.status === "closed" || agent.status === "error") {
        return { interrupted, archived: false };
      }
      if (Date.now() >= deadline) break;
      await sleep(250);
    }
    const result = await this.archiveOwned({ swarmId: input.swarmId, seat: input.seat, reason: "stop fallback" });
    return { interrupted, archived: result.archived };
  }

  /**
   * Startup reconciliation. Conservatively releases seats whose agents are
   * gone; it never archives anything and never touches unowned seats' agents.
   */
  async reconcile(): Promise<{ released: number; adopted: number }> {
    let released = 0;
    let adopted = 0;
    for (const meta of this.options.engine.listSwarms()) {
      const swarm = this.options.engine.getSwarm(meta.id);
      for (const seat of swarm.seats.list()) {
        if (!seat.agentId) continue;
        const agent = await withTimeout(this.options.paseo.getAgent(seat.agentId), CALL_TIMEOUT_MS, undefined, "getAgent").catch(() => null);
        if (!agent || agent.archived) {
          if (seat.status === "active" || seat.status === "stopping") {
            // A dead agent frees its seat; the agent itself is never modified here.
            await swarm.seats.release({ seat: seat.seat, agentId: seat.agentId, status: "stopped" });
            released += 1;
          }
          continue;
        }
        if (seat.status !== "active" && seat.ownerInstallation === this.options.installationId) {
          const { record } = await swarm.seats.claim({
            seat: seat.seat,
            agentId: agent.id,
            agentTitle: agent.title,
            workspaceId: agent.workspaceId,
            managed: true,
            ttlMs: this.settings.leaseTtlMs,
          });
          if (record.status === "active") adopted += 1;
        }
      }
    }
    return { released, adopted };
  }
}
