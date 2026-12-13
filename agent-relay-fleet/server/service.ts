import { createHash, randomBytes, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ArfErrorCode } from "../shared/errors";
import { ARF_ERROR_CODES } from "../shared/errors";
import type { FleetSnapshot, SeatCounts } from "../shared/rpcs";
import {
  HostSchema,
  isEllisLabel,
  normalizeLabel,
  type DeliveryKind,
  type DeliveryStatus,
  type HostEntry,
  type RelayResult,
  type RuntimeInfo,
  type Seat,
  type SeatRole,
  type TurnBehavior,
} from "../shared/schema";
import { arfSettingsSchema, type ArfSettings } from "../shared/settings";
import { RealPaseoCli, type PaseoCli } from "./cli";
import {
  buildDeliveryPrompt,
  extractLogItems,
  hasDeliveryAck,
  isAgentNotFound,
  parseAgentList,
  parseDaemonVersion,
  parseErrorEnvelope,
  parseInspectAgent,
  parseSendResponse,
  type InspectAgent,
} from "./delivery";
import { ArfError, sanitizeText, toArfError } from "./errors";
import {
  ensurePrivateDir,
  listDirIfExists,
  resolveDataDir,
  rmdirIfEmpty,
  unlinkIfExists,
  writePrivateFile,
} from "./fs-utils";
import { HostStore } from "./hosts";
import { Limiter } from "./limiter";
import { sleep } from "./lock";
import { ReceiptStore, type Receipt } from "./receipts";
import { SeatRegistry } from "./registry";
import { hostRef, Telemetry } from "./telemetry";
import { evaluateVersion } from "./version";

export interface SettingsStateLike {
  status: "ready" | "invalid";
  revision: string;
  values?: unknown;
  error?: string;
}

export interface SettingsReader {
  read(): Promise<SettingsStateLike>;
}

export interface FleetServiceOptions {
  homeDir?: string;
  now?: () => Date;
  cliFactory?: (settings: ArfSettings) => PaseoCli;
  randomHex?: (bytes: number) => string;
}

export interface RegisterSeatInput {
  label: string;
  role: SeatRole;
  host: string;
  agentId: string;
  notes?: string;
  replacesSeatId?: string;
}

export interface UpdateSeatInput {
  seatId: string;
  label?: string;
  role?: SeatRole;
  lifecycle?: "active" | "paused";
  notes?: string;
}

export interface SendInput {
  seatId?: string;
  message: string;
  idempotencyKey: string;
  behavior: TurnBehavior;
  urgent: boolean;
  urgentReason?: string;
  strictAck?: boolean;
}

interface RuntimeContext {
  key: string;
  dataDir: string;
  registry: SeatRegistry;
  receipts: ReceiptStore;
  hosts: HostStore;
  telemetry: Telemetry;
  limiter: Limiter;
}

interface InFlight {
  requestHash: string;
  promise: Promise<RelayResult>;
}

const ARF_CODE_SET = new Set<string>(ARF_ERROR_CODES);

function zeroCounts(): SeatCounts {
  return { total: 0, active: 0, paused: 0, retired: 0, ceo: 0, relay: 0 };
}

function countsFor(seats: readonly Seat[]): SeatCounts {
  const counts = zeroCounts();
  counts.total = seats.length;
  for (const seat of seats) {
    if (seat.lifecycle === "active") counts.active += 1;
    if (seat.lifecycle === "paused") counts.paused += 1;
    if (seat.lifecycle === "retired") counts.retired += 1;
    if (seat.lifecycle !== "retired") {
      if (seat.role === "ceo") counts.ceo += 1;
      if (seat.role === "relay") counts.relay += 1;
    }
  }
  return counts;
}

function hostEntries(seats: readonly Seat[], approved: readonly string[]): HostEntry[] {
  const approvedSet = new Set(approved);
  const hosts = new Set<string>(["local", ...approved, ...seats.map((seat) => seat.host)]);
  return [...hosts]
    .sort((left, right) => {
      if (left === "local") return -1;
      if (right === "local") return 1;
      return left.localeCompare(right);
    })
    .map((host) => {
      const onHost = seats.filter((seat) => seat.host === host);
      return {
        host,
        local: host === "local",
        approved: host === "local" || approvedSet.has(host),
        seats: onHost.length,
        activeSeats: onHost.filter((seat) => seat.lifecycle !== "retired").length,
      };
    });
}

function isArfCode(value: string | undefined): value is ArfErrorCode {
  return typeof value === "string" && ARF_CODE_SET.has(value);
}

export class FleetService {
  private readonly settings: SettingsReader;
  private readonly homeDir: string;
  private readonly now: () => Date;
  private readonly cliFactory?: (settings: ArfSettings) => PaseoCli;
  private readonly randomHex: (bytes: number) => string;

  private readonly contexts = new Map<string, RuntimeContext>();
  private readonly cliCache = new Map<string, PaseoCli>();
  private readonly runtimeCache = new Map<string, { expiresAt: number; info: RuntimeInfo }>();
  private readonly inFlight = new Map<string, InFlight>();
  private factoryCli?: PaseoCli;

  constructor(settings: SettingsReader, options: FleetServiceOptions = {}) {
    this.settings = settings;
    this.homeDir = options.homeDir ?? os.homedir();
    this.now = options.now ?? (() => new Date());
    this.cliFactory = options.cliFactory;
    this.randomHex = options.randomHex ?? ((bytes) => randomBytes(bytes).toString("hex"));
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.contexts.values()].map((context) => context.telemetry.flush()));
  }

  async runtimeInfo(rawHost = "local"): Promise<RuntimeInfo> {
    const host = this.parseHost(rawHost);
    const { settings, context } = await this.loadSettings();
    await this.assertHostApproved(host, context);
    const cached = this.runtimeCache.get(host);
    if (cached && cached.expiresAt > this.now().getTime()) return cached.info;
    const cli = this.getCli(settings);

    let daemonVersion: string | null = null;
    let statusFailed = false;
    try {
      const status = await cli.run(["status", "--json"], {
        host,
        timeoutMs: settings.cliTimeoutMs,
      });
      if (status.exitCode === 0) {
        daemonVersion = parseDaemonVersion(status.stdout);
      } else {
        statusFailed = true;
      }
    } catch {
      statusFailed = true;
    }

    let cliVersion: string | null = null;
    try {
      cliVersion = await cli.version({ timeoutMs: Math.min(settings.cliTimeoutMs, 10_000) });
    } catch {
      cliVersion = null;
    }

    let info: RuntimeInfo;
    if (daemonVersion) {
      const evaluation = evaluateVersion(daemonVersion, cliVersion);
      info = {
        host,
        ...evaluation,
        degraded: statusFailed,
        checkedAt: this.now().toISOString(),
      };
    } else {
      const fallback = evaluateVersion(null, cliVersion);
      info = {
        host,
        daemonVersion: null,
        cliVersion,
        source: cliVersion ? "cli" : "unknown",
        basicCli: fallback.basicCli,
        fleetUi: false,
        mode: fallback.basicCli ? "basic" : "unsupported",
        degraded: true,
        checkedAt: this.now().toISOString(),
      };
    }
    this.runtimeCache.set(host, {
      expiresAt: this.now().getTime() + (info.degraded ? 10_000 : 60_000),
      info,
    });
    return info;
  }

  async snapshot(): Promise<FleetSnapshot> {
    const { dataDir, context } = await this.loadSettings();
    const doc = await context.registry.read();
    const approved = await context.hosts.list();
    return {
      seats: [...doc.seats].sort((left, right) => {
        if (left.lifecycle !== right.lifecycle) return left.lifecycle === "retired" ? 1 : -1;
        return left.label.localeCompare(right.label);
      }),
      counts: countsFor(doc.seats),
      hosts: hostEntries(doc.seats, approved),
      dataDir,
      generatedAt: this.now().toISOString(),
    };
  }

  async registerSeat(input: RegisterSeatInput): Promise<{ seat: Seat }> {
    const { settings, context } = await this.loadSettings();
    const host = this.parseHost(input.host);
    await this.assertHostApproved(host, context);
    await this.assertRuntime(host, settings);
    const cli = this.getCli(settings);
    const agent = await this.inspectAgent(cli, host, input.agentId, settings.cliTimeoutMs);
    if (!agent) throw new ArfError("AGENT_NOT_FOUND", "Agent was not found on the selected host");
    if (agent.archived) throw new ArfError("AGENT_ARCHIVED", "Cannot register an archived agent");

    const label = input.label.trim();
    const normalizedLabel = normalizeLabel(label);
    const ellis = isEllisLabel(normalizedLabel);
    const now = this.now().toISOString();
    const notes = input.notes?.trim().slice(0, 1000) || undefined;

    const seat = await context.registry.update((doc) => {
      const live = doc.seats.filter((entry) => entry.lifecycle !== "retired");
      const sameLabel = live.find((entry) => entry.normalizedLabel === normalizedLabel);
      if (sameLabel) {
        throw new ArfError("SEAT_LABEL_TAKEN", "An active seat already uses this label", {
          details: { seatId: sameLabel.seatId },
        });
      }
      const sameAgent = live.find((entry) => entry.host === host && entry.agentId === input.agentId);
      if (sameAgent) {
        throw new ArfError("SEAT_AGENT_TAKEN", "This agent already backs an active seat", {
          details: { seatId: sameAgent.seatId },
        });
      }
      if (ellis) {
        const liveEllis = live.find((entry) => isEllisLabel(entry.normalizedLabel));
        if (liveEllis) {
          throw new ArfError(
            "DUPLICATE_ELLIS_SEAT",
            "An active Ellis seat already exists; duplicate Ellis seats are refused",
            { details: { seatId: liveEllis.seatId } },
          );
        }
        const retiredEllis = doc.seats.filter(
          (entry) => entry.lifecycle === "retired" && isEllisLabel(entry.normalizedLabel),
        );
        if (retiredEllis.length > 0) {
          if (!input.replacesSeatId) {
            throw new ArfError(
              "SEAT_REPLACE_INVALID",
              "A retired Ellis seat exists; supply replacesSeatId to replace it explicitly",
            );
          }
          if (!retiredEllis.some((entry) => entry.seatId === input.replacesSeatId)) {
            throw new ArfError(
              "SEAT_REPLACE_INVALID",
              "replacesSeatId must point at a retired Ellis seat",
            );
          }
        }
      }
      if (input.replacesSeatId) {
        const target = doc.seats.find((entry) => entry.seatId === input.replacesSeatId);
        if (!target) {
          throw new ArfError("SEAT_REPLACE_INVALID", "replacesSeatId was not found");
        }
        if (target.lifecycle !== "retired") {
          throw new ArfError("SEAT_REPLACE_INVALID", "Only a retired seat can be replaced");
        }
        if (ellis && !isEllisLabel(target.normalizedLabel)) {
          throw new ArfError("SEAT_REPLACE_INVALID", "An Ellis seat can only replace a retired Ellis seat");
        }
        if (!ellis && target.normalizedLabel !== normalizedLabel) {
          throw new ArfError(
            "SEAT_REPLACE_INVALID",
            "A replacement seat must keep the retired seat's label",
          );
        }
      }

      const created: Seat = {
        seatId: randomUUID(),
        label,
        normalizedLabel,
        role: input.role,
        protocol: input.role === "ceo" ? "ceo" : "relay-only",
        host,
        agentId: agent.agentId,
        ...(agent.name ? { agentName: agent.name } : {}),
        ...(agent.provider ? { provider: agent.provider } : {}),
        lifecycle: "active",
        runtimeStatus: agent.status,
        createdAt: now,
        updatedAt: now,
        lastSeenAt: now,
        lastVerifiedAt: now,
        ...(input.replacesSeatId ? { replacesSeatId: input.replacesSeatId } : {}),
        ...(notes ? { notes } : {}),
      };
      doc.seats.push(created);
      return created;
    });

    context.telemetry.record({
      event: "registry",
      outcome: "registered",
      seatId: seat.seatId,
      role: seat.role,
      hostRef: hostRef(host),
    });
    return { seat };
  }

  async verifySeat(seatId: string): Promise<{
    seat: Seat;
    found: boolean;
    archived: boolean;
    checkedAt: string;
  }> {
    const { settings, context } = await this.loadSettings();
    const doc = await context.registry.read();
    const existing = doc.seats.find((seat) => seat.seatId === seatId);
    if (!existing) throw new ArfError("SEAT_NOT_FOUND", "Seat was not found");
    await this.assertHostApproved(existing.host, context);
    await this.assertRuntime(existing.host, settings);
    const cli = this.getCli(settings);
    const checkedAt = this.now().toISOString();
    const agent = await this.inspectAgent(cli, existing.host, existing.agentId, settings.cliTimeoutMs);

    if (!agent) {
      const seat = await context.registry.update((registry) => {
        const target = registry.seats.find((entry) => entry.seatId === seatId);
        if (!target) throw new ArfError("SEAT_NOT_FOUND", "Seat was not found");
        target.runtimeStatus = "unknown";
        target.lastVerifiedAt = checkedAt;
        target.updatedAt = checkedAt;
        return { ...target };
      });
      context.telemetry.record({
        event: "verify",
        outcome: "not_found",
        seatId,
        role: existing.role,
        hostRef: hostRef(existing.host),
      });
      return { seat, found: false, archived: false, checkedAt };
    }

    const seat = await context.registry.update((registry) => {
      const target = registry.seats.find((entry) => entry.seatId === seatId);
      if (!target) throw new ArfError("SEAT_NOT_FOUND", "Seat was not found");
      target.runtimeStatus = agent.archived ? "closed" : agent.status;
      if (agent.name) target.agentName = agent.name;
      if (agent.provider) target.provider = agent.provider;
      target.lastSeenAt = checkedAt;
      target.lastVerifiedAt = checkedAt;
      target.updatedAt = checkedAt;
      return { ...target };
    });
    context.telemetry.record({
      event: "verify",
      outcome: agent.archived ? "archived" : "found",
      seatId,
      role: seat.role,
      hostRef: hostRef(seat.host),
    });
    return { seat, found: true, archived: agent.archived, checkedAt };
  }

  async updateSeat(input: UpdateSeatInput): Promise<{ seat: Seat }> {
    const { context } = await this.loadSettings();
    const seat = await context.registry.update((doc) => {
      const target = doc.seats.find((entry) => entry.seatId === input.seatId);
      if (!target) throw new ArfError("SEAT_NOT_FOUND", "Seat was not found");
      const wantsStructural =
        input.label !== undefined || input.role !== undefined || input.lifecycle !== undefined;
      if (target.lifecycle === "retired" && wantsStructural) {
        throw new ArfError("SEAT_NOT_ACTIVE", "Retired seats can only change notes");
      }

      const nextLabel = input.label?.trim() ?? target.label;
      const nextNormalized = normalizeLabel(nextLabel);
      const nextRole = input.role ?? target.role;
      const nextLifecycle = input.lifecycle ?? target.lifecycle;
      const liveOthers = doc.seats.filter(
        (entry) => entry.seatId !== target.seatId && entry.lifecycle !== "retired",
      );
      if (nextLabel !== target.label) {
        const sameLabel = liveOthers.find((entry) => entry.normalizedLabel === nextNormalized);
        if (sameLabel) {
          throw new ArfError("SEAT_LABEL_TAKEN", "An active seat already uses this label", {
            details: { seatId: sameLabel.seatId },
          });
        }
      }
      if (isEllisLabel(nextNormalized)) {
        const otherEllis = liveOthers.find((entry) => isEllisLabel(entry.normalizedLabel));
        if (otherEllis) {
          throw new ArfError(
            "DUPLICATE_ELLIS_SEAT",
            "An active Ellis seat already exists; duplicate Ellis seats are refused",
            { details: { seatId: otherEllis.seatId } },
          );
        }
      }

      target.label = nextLabel;
      target.normalizedLabel = nextNormalized;
      target.role = nextRole;
      target.protocol = nextRole === "ceo" ? "ceo" : "relay-only";
      target.lifecycle = nextLifecycle;
      if (input.notes !== undefined) {
        target.notes = input.notes.trim().slice(0, 1000) || undefined;
      }
      target.updatedAt = this.now().toISOString();
      return { ...target };
    });
    context.telemetry.record({
      event: "registry",
      outcome: "updated",
      seatId: seat.seatId,
      role: seat.role,
      hostRef: hostRef(seat.host),
    });
    return { seat };
  }

  async retireSeat(seatId: string, reason?: string): Promise<{ seat: Seat }> {
    const { context } = await this.loadSettings();
    const seat = await context.registry.update((doc) => {
      const target = doc.seats.find((entry) => entry.seatId === seatId);
      if (!target) throw new ArfError("SEAT_NOT_FOUND", "Seat was not found");
      if (target.lifecycle === "retired") return { ...target };
      const now = this.now().toISOString();
      target.lifecycle = "retired";
      target.retiredAt = now;
      target.updatedAt = now;
      if (reason?.trim()) target.retiredReason = sanitizeText(reason, 500);
      return { ...target };
    });
    context.telemetry.record({
      event: "registry",
      outcome: "retired",
      seatId: seat.seatId,
      role: seat.role,
      hostRef: hostRef(seat.host),
    });
    return { seat };
  }

  async removeSeat(seatId: string, confirm: boolean): Promise<{ seatId: string; removed: true }> {
    if (confirm !== true) {
      throw new ArfError("CONFIRMATION_REQUIRED", "Removing a seat record requires confirmation");
    }
    const { context } = await this.loadSettings();
    await context.registry.update((doc) => {
      const index = doc.seats.findIndex((entry) => entry.seatId === seatId);
      if (index < 0) throw new ArfError("SEAT_NOT_FOUND", "Seat was not found");
      const target = doc.seats[index];
      if (!target || target.lifecycle !== "retired") {
        throw new ArfError("SEAT_NOT_RETIRED", "Only a retired seat record can be removed");
      }
      doc.seats.splice(index, 1);
    });
    context.telemetry.record({ event: "registry", outcome: "removed", seatId });
    return { seatId, removed: true };
  }

  async hostList(): Promise<{ hosts: HostEntry[] }> {
    const { context } = await this.loadSettings();
    const doc = await context.registry.read();
    const approved = await context.hosts.list();
    return { hosts: hostEntries(doc.seats, approved) };
  }

  async hostApprove(rawHost: string): Promise<{ hosts: HostEntry[] }> {
    const { context } = await this.loadSettings();
    const host = this.parseHost(rawHost);
    if (host !== "local") await context.hosts.add(host);
    context.telemetry.record({ event: "host", outcome: "approved", hostRef: hostRef(host) });
    return this.hostList();
  }

  async hostRevoke(rawHost: string): Promise<{ hosts: HostEntry[] }> {
    const { context } = await this.loadSettings();
    const host = this.parseHost(rawHost);
    if (host === "local") {
      throw new ArfError("HOST_INVALID", "The local host cannot be revoked");
    }
    const doc = await context.registry.read();
    const inUse = doc.seats.filter(
      (seat) => seat.host === host && seat.lifecycle !== "retired",
    ).length;
    if (inUse > 0) {
      throw new ArfError("HOST_IN_USE", "Retire the seats on this host before revoking it", {
        details: { seats: inUse, hostRef: hostRef(host) },
      });
    }
    await context.hosts.remove(host);
    context.telemetry.record({ event: "host", outcome: "revoked", hostRef: hostRef(host) });
    return this.hostList();
  }

  async scanAgents(rawHost = "local"): Promise<{
    host: string;
    agents: ReturnType<typeof parseAgentList>;
    registeredAgentIds: string[];
    scannedAt: string;
  }> {
    const { settings, context } = await this.loadSettings();
    const host = this.parseHost(rawHost);
    await this.assertHostApproved(host, context);
    await this.assertRuntime(host, settings);
    const cli = this.getCli(settings);
    const result = await cli.run(["ls", "--json"], { host, timeoutMs: settings.cliTimeoutMs });
    if (result.exitCode !== 0) {
      throw new ArfError("PASEO_CLI_FAILED", "paseo ls failed", {
        details: { command: "ls", exitCode: result.exitCode },
      });
    }
    const agents = parseAgentList(result.stdout);
    const doc = await context.registry.read();
    const registeredAgentIds = doc.seats
      .filter((seat) => seat.host === host && seat.lifecycle !== "retired")
      .map((seat) => seat.agentId);
    context.telemetry.record({ event: "scan", outcome: "ok", hostRef: hostRef(host) });
    return {
      host,
      agents,
      registeredAgentIds,
      scannedAt: this.now().toISOString(),
    };
  }

  async relaySend(input: SendInput): Promise<RelayResult> {
    return this.send(input, "relay");
  }

  async laneDispatch(input: SendInput): Promise<RelayResult> {
    return this.send(input, "lane");
  }

  async health(probeCli: boolean): Promise<{
    status: "ok" | "degraded";
    now: string;
    dataDir: string;
    settingsValid: boolean;
    registryReadable: boolean;
    registryErrorCode: string | null;
    seats: SeatCounts;
    receipts: number;
    hosts: HostEntry[];
    telemetryEnabled: boolean;
    version: RuntimeInfo | null;
    versionError: string | null;
  }> {
    let settings: ArfSettings | null = null;
    let dataDir = "";
    let context: RuntimeContext | null = null;
    let settingsValid = false;
    try {
      const loaded = await this.loadSettings();
      settings = loaded.settings;
      dataDir = loaded.dataDir;
      context = loaded.context;
      settingsValid = true;
    } catch {
      settingsValid = false;
    }

    let registryReadable = false;
    let registryErrorCode: string | null = null;
    let seats = zeroCounts();
    let receipts = 0;
    let approved: string[] = [];
    let hosts: HostEntry[] = [];
    if (context) {
      try {
        const doc = await context.registry.read();
        registryReadable = true;
        seats = countsFor(doc.seats);
        approved = await context.hosts.list();
        hosts = hostEntries(doc.seats, approved);
      } catch (error) {
        registryErrorCode = toArfError(error).code;
      }
      try {
        receipts = await context.receipts.count();
      } catch {
        receipts = 0;
      }
    }

    let version: RuntimeInfo | null = null;
    let versionError: string | null = null;
    if (probeCli && settingsValid) {
      try {
        version = await this.runtimeInfo("local");
      } catch (error) {
        versionError = toArfError(error).code;
      }
    }

    return {
      status: settingsValid && registryReadable && !versionError ? "ok" : "degraded",
      now: this.now().toISOString(),
      dataDir,
      settingsValid,
      registryReadable,
      registryErrorCode,
      seats,
      receipts,
      hosts,
      telemetryEnabled: settings?.telemetryEnabled ?? false,
      version,
      versionError,
    };
  }

  async purgeData(confirm: string): Promise<{
    dataDir: string;
    removed: string[];
    kept: string[];
    purgedAt: string;
  }> {
    if (confirm !== "PURGE") {
      throw new ArfError("CONFIRMATION_REQUIRED", 'Type "PURGE" to remove plugin data');
    }
    const { dataDir, context } = await this.loadSettings();
    const limiterStats = context.limiter.stats();
    if (limiterStats.active > 0 || limiterStats.queued > 0) {
      throw new ArfError("BUSY", "A delivery is in progress; retry purge after it finishes");
    }
    await context.telemetry.flush();

    const removed: string[] = [];
    const kept: string[] = [];
    const knownFiles = [
      "seats.json",
      "seats.json.bak",
      "receipts.json",
      "receipts.json.bak",
      "hosts.json",
      "hosts.json.bak",
      "telemetry.jsonl",
      "telemetry.1.jsonl",
      "telemetry.2.jsonl",
      "telemetry.3.jsonl",
    ];
    for (const name of knownFiles) {
      if (await unlinkIfExists(path.join(dataDir, name))) removed.push(name);
    }

    const tmpDir = path.join(dataDir, "tmp");
    for (const name of await listDirIfExists(tmpDir)) {
      const target = path.join(tmpDir, name);
      try {
        const stat = await fs.lstat(target);
        if (stat.isDirectory()) {
          kept.push(`tmp/${name}`);
        } else if (await unlinkIfExists(target)) {
          removed.push(`tmp/${name}`);
        }
      } catch {
        kept.push(`tmp/${name}`);
      }
    }
    if (await rmdirIfEmpty(tmpDir)) removed.push("tmp/");

    const locksDir = path.join(dataDir, "locks");
    for (const name of ["seats.lock", "receipts.lock", "hosts.lock"]) {
      const lockPath = path.join(locksDir, name);
      try {
        await fs.rm(lockPath, { recursive: true, force: true });
        removed.push(`locks/${name}`);
      } catch {
        kept.push(`locks/${name}`);
      }
    }
    for (const name of await listDirIfExists(locksDir)) {
      const target = path.join(locksDir, name);
      try {
        const stat = await fs.lstat(target);
        if (stat.isDirectory()) {
          kept.push(`locks/${name}`);
        } else if (await unlinkIfExists(target)) {
          removed.push(`locks/${name}`);
        }
      } catch {
        kept.push(`locks/${name}`);
      }
    }
    if (await rmdirIfEmpty(locksDir)) removed.push("locks/");

    for (const name of await listDirIfExists(dataDir)) {
      if (name === "tmp" || name === "locks") continue;
      if (!knownFiles.includes(name)) kept.push(name);
    }
    if (await rmdirIfEmpty(dataDir)) removed.push(".");

    this.contexts.clear();
    this.runtimeCache.clear();
    return { dataDir, removed, kept, purgedAt: this.now().toISOString() };
  }

  private async send(input: SendInput, kind: DeliveryKind): Promise<RelayResult> {
    const { settings, context } = await this.loadSettings();
    const message = input.message.trim();
    if (!message) throw new ArfError("MESSAGE_EMPTY", "Message must not be empty");
    if (message.length > settings.maxMessageChars) {
      throw new ArfError("MESSAGE_TOO_LONG", "Message exceeds maxMessageChars", {
        details: { max: settings.maxMessageChars, actual: message.length },
      });
    }
    if (input.behavior === "interrupt") {
      if (!input.urgent || !input.urgentReason?.trim()) {
        throw new ArfError(
          "INTERRUPT_REQUIRES_URGENCY",
          "Interrupting another agent requires urgent=true and a reason",
        );
      }
    }

    const doc = await context.registry.read();
    const seat = await this.resolveSeat(doc.seats, input.seatId, kind);
    await this.assertHostApproved(seat.host, context);
    await this.assertRuntime(seat.host, settings);

    const strictAck = input.strictAck ?? settings.strictAck;
    const requestHash = createHash("sha256")
      .update(
        JSON.stringify({
          kind,
          seatId: seat.seatId,
          host: seat.host,
          agentId: seat.agentId,
          message,
          behavior: input.behavior,
          urgent: input.urgent,
          urgentReason: input.urgentReason?.trim() ?? "",
          strictAck,
        }),
      )
      .digest("hex");

    const existing = this.inFlight.get(input.idempotencyKey);
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new ArfError(
          "IDEMPOTENCY_CONFLICT",
          "This idempotency key is already in flight with a different request",
        );
      }
      const result = await existing.promise;
      return { ...result, deduplicated: true };
    }

    const promise = this.performSend({
      input,
      kind,
      message,
      seat,
      settings,
      context,
      strictAck,
      requestHash,
    });
    this.inFlight.set(input.idempotencyKey, { requestHash, promise });
    try {
      return await promise;
    } finally {
      this.inFlight.delete(input.idempotencyKey);
    }
  }

  private async performSend(args: {
    input: SendInput;
    kind: DeliveryKind;
    message: string;
    seat: Seat;
    settings: ArfSettings;
    context: RuntimeContext;
    strictAck: boolean;
    requestHash: string;
  }): Promise<RelayResult> {
    const { input, kind, message, seat, settings, context, strictAck, requestHash } = args;
    const reservation = await context.receipts.reserve({
      key: input.idempotencyKey,
      requestHash,
      seatId: seat.seatId,
      hostRef: hostRef(seat.host),
      kind,
    });
    if (reservation.status === "complete") {
      return this.resultFromReceipt(reservation.receipt, seat, strictAck);
    }

    const marker = this.marker();
    const started = Date.now();
    const promptPath = path.join(context.dataDir, "tmp", `delivery-${randomUUID()}.txt`);
    let receiptPersisted = true;
    let receiptCompleted = false;
    try {
      await ensurePrivateDir(context.dataDir);
      await writePrivateFile(promptPath, buildDeliveryPrompt(message, marker));
      const cli = this.getCli(settings);

      const outcome = await context.limiter.run(async () => {
        let baselineCount = 0;
        try {
          const baseline = await cli.run(
            ["logs", seat.agentId, "--json", "--tail", "50"],
            { host: seat.host, timeoutMs: settings.cliTimeoutMs },
          );
          if (baseline.exitCode === 0) baselineCount = extractLogItems(baseline.stdout).length;
        } catch {
          baselineCount = 0;
        }

        const send = await cli.run(
          [
            "send",
            seat.agentId,
            "--prompt-file",
            promptPath,
            "--no-wait",
            "--behavior",
            input.behavior,
            "--json",
          ],
          { host: seat.host, timeoutMs: settings.cliTimeoutMs },
        );
        if (send.exitCode !== 0) {
          const parsed = parseErrorEnvelope(send.stdout) ?? parseErrorEnvelope(send.stderr);
          if (parsed?.code.toUpperCase() === "AGENT_NOT_FOUND") {
            throw new ArfError("AGENT_NOT_FOUND", "Agent was not found on the selected host");
          }
          throw new ArfError(
            "DELIVERY_REJECTED",
            parsed ? sanitizeText(parsed.message) : "paseo send failed",
            { details: { exitCode: send.exitCode } },
          );
        }
        const accepted = parseSendResponse(send.stdout);

        try {
          await cli.run(
            [
              "wait",
              seat.agentId,
              "--timeout",
              String(Math.max(1, Math.ceil(settings.waitTimeoutMs / 1000))),
              "--json",
            ],
            { host: seat.host, timeoutMs: Math.min(120_000, settings.waitTimeoutMs + 5_000) },
          );
        } catch {
          // A wait timeout does not fail delivery; logs remain the source of truth.
        }

        let ackMatched = false;
        let newItems = 0;
        const deadline = Date.now() + settings.ackTimeoutMs;
        for (;;) {
          try {
            const logs = await cli.run(
              ["logs", seat.agentId, "--json", "--tail", "100"],
              { host: seat.host, timeoutMs: settings.cliTimeoutMs },
            );
            if (logs.exitCode === 0) {
              const items = extractLogItems(logs.stdout);
              ackMatched = hasDeliveryAck(items, marker);
              newItems = Math.max(newItems, Math.max(0, items.length - baselineCount));
            }
          } catch {
            // Retry until the bounded acknowledgement window closes.
          }
          if (ackMatched) break;
          const remaining = deadline - Date.now();
          if (remaining <= 0) break;
          await sleep(Math.min(settings.pollMs, remaining));
        }

        const status: DeliveryStatus = ackMatched
          ? "ack"
          : newItems > 0
            ? "activity"
            : "unverified";
        return {
          accepted,
          ackMatched,
          newItems,
          status,
          latencyMs: Date.now() - started,
        };
      });

      const verification = {
        status: outcome.status,
        accepted: true,
        ackMatched: outcome.ackMatched,
        newItems: outcome.newItems,
        latencyMs: outcome.latencyMs,
        verifiedAt: this.now().toISOString(),
      };
      const result: RelayResult = {
        seatId: seat.seatId,
        role: seat.role,
        kind,
        accepted: true,
        ...(outcome.accepted.messageId ? { messageId: outcome.accepted.messageId } : {}),
        verification,
        deduplicated: false,
        receiptPersisted,
        durationMs: outcome.latencyMs,
      };

      try {
        await context.receipts.complete(input.idempotencyKey, requestHash, {
          accepted: true,
          ...(outcome.accepted.messageId ? { messageId: outcome.accepted.messageId } : {}),
          verificationStatus: outcome.status,
          latencyMs: outcome.latencyMs,
          newItems: outcome.newItems,
          ackMatched: outcome.ackMatched,
        });
        receiptCompleted = true;
      } catch {
        receiptPersisted = false;
        result.receiptPersisted = false;
      }

      await this.updateSeatDelivery(context, seat.seatId, kind, outcome.status, outcome.accepted.messageId);
      context.telemetry.record({
        event: "delivery",
        outcome: outcome.status,
        seatId: seat.seatId,
        role: seat.role,
        kind,
        durationMs: outcome.latencyMs,
        queueDepth: context.limiter.stats().queued,
        hostRef: hostRef(seat.host),
      });

      if (strictAck && outcome.status !== "ack") {
        throw new ArfError(
          "DELIVERY_UNVERIFIED",
          "Message was accepted but no ARF-ACK was observed in assistant logs",
          { details: { seatId: seat.seatId, status: outcome.status, marker } },
        );
      }
      return result;
    } catch (error) {
      const arf = toArfError(error);
      if (!receiptCompleted) {
        try {
          await context.receipts.complete(input.idempotencyKey, requestHash, {
            accepted: false,
            code: arf.code,
            latencyMs: Date.now() - started,
          });
          receiptCompleted = true;
        } catch {
          receiptPersisted = false;
        }
      }
      context.telemetry.record({
        event: "delivery",
        outcome: "error",
        code: arf.code,
        seatId: seat.seatId,
        role: seat.role,
        kind,
        durationMs: Date.now() - started,
        hostRef: hostRef(seat.host),
      });
      throw arf;
    } finally {
      await unlinkIfExists(promptPath).catch(() => undefined);
    }
  }

  private resultFromReceipt(receipt: Receipt, seat: Seat, strictAck: boolean): RelayResult {
    if (receipt.state !== "complete") {
      throw new ArfError(
        "DELIVERY_IN_PROGRESS",
        "A delivery with this idempotency key is already in progress",
        { details: { key: receipt.key } },
      );
    }
    if (receipt.code && receipt.code !== "DELIVERY_UNVERIFIED") {
      if (isArfCode(receipt.code)) {
        throw new ArfError(receipt.code, `Delivery previously failed with ${receipt.code}`, {
          details: { deduplicated: true },
        });
      }
      throw new ArfError("DELIVERY_REJECTED", "Delivery previously failed", {
        details: { deduplicated: true },
      });
    }
    if (receipt.accepted !== true) {
      throw new ArfError("DELIVERY_REJECTED", "Delivery was not accepted", {
        details: { deduplicated: true },
      });
    }
    const status = receipt.verificationStatus ?? "unverified";
    if (strictAck && status !== "ack") {
      throw new ArfError(
        "DELIVERY_UNVERIFIED",
        "Message was accepted but no ARF-ACK was observed in assistant logs",
        { details: { seatId: receipt.seatId, status, deduplicated: true } },
      );
    }
    return {
      seatId: receipt.seatId,
      role: seat.role,
      kind: receipt.kind,
      accepted: true,
      ...(receipt.messageId ? { messageId: receipt.messageId } : {}),
      verification: {
        status,
        accepted: true,
        ackMatched: receipt.ackMatched ?? status === "ack",
        newItems: receipt.newItems ?? 0,
        latencyMs: receipt.latencyMs ?? 0,
        verifiedAt: receipt.updatedAt,
      },
      deduplicated: true,
      receiptPersisted: true,
      durationMs: receipt.latencyMs ?? 0,
    };
  }

  private async updateSeatDelivery(
    context: RuntimeContext,
    seatId: string,
    kind: DeliveryKind,
    status: DeliveryStatus,
    messageId?: string,
  ): Promise<void> {
    try {
      await context.registry.update((doc) => {
        const seat = doc.seats.find((entry) => entry.seatId === seatId);
        if (!seat) return;
        const now = this.now().toISOString();
        seat.lastDeliveryAt = now;
        seat.lastDeliveryStatus = status;
        seat.lastDeliveryKind = kind;
        seat.updatedAt = now;
        if (messageId) seat.lastMessageId = messageId;
      });
    } catch {
      // The message is already delivered; a stale seat summary must not fail the operation.
    }
  }

  private async resolveSeat(
    seats: readonly Seat[],
    seatId: string | undefined,
    kind: DeliveryKind,
  ): Promise<Seat> {
    if (seatId) {
      const seat = seats.find((entry) => entry.seatId === seatId);
      if (!seat) throw new ArfError("SEAT_NOT_FOUND", "Seat was not found");
      if (seat.lifecycle !== "active") {
        throw new ArfError("SEAT_NOT_ACTIVE", "Only an active seat can receive messages");
      }
      if (kind === "lane" && seat.role !== "ceo") {
        throw new ArfError(
          "ROLE_POLICY_VIOLATION",
          "Lane work must be routed through a CEO seat; relay-only seats only carry relay messages",
          { details: { seatId: seat.seatId, role: seat.role } },
        );
      }
      return seat;
    }

    const ceos = seats.filter(
      (seat) => seat.lifecycle === "active" && seat.role === "ceo",
    );
    if (ceos.length === 0) {
      throw new ArfError("NO_CEO_SEAT", "No active CEO seat is registered");
    }
    if (ceos.length > 1) {
      throw new ArfError(
        "AMBIGUOUS_CEO_SEAT",
        "More than one active CEO seat exists; choose a seatId explicitly",
        { details: { seatIds: ceos.slice(0, 20).map((seat) => seat.seatId) } },
      );
    }
    return ceos[0] as Seat;
  }

  private async inspectAgent(
    cli: PaseoCli,
    host: string,
    agentId: string,
    timeoutMs: number,
  ): Promise<InspectAgent | null> {
    const result = await cli.run(["inspect", agentId, "--json"], { host, timeoutMs });
    if (result.exitCode !== 0) {
      if (isAgentNotFound(result.stdout) || isAgentNotFound(result.stderr)) return null;
      throw new ArfError("PASEO_CLI_FAILED", "paseo inspect failed", {
        details: { command: "inspect", exitCode: result.exitCode },
      });
    }
    const parsed = parseInspectAgent(result.stdout);
    if (!parsed) {
      throw new ArfError("PASEO_CLI_FAILED", "paseo inspect returned an unrecognized payload", {
        details: { command: "inspect" },
      });
    }
    if (parsed.agentId !== agentId) {
      throw new ArfError("AGENT_ID_MISMATCH", "paseo inspect returned a different agent");
    }
    return parsed;
  }

  private async assertRuntime(host: string, settings: ArfSettings): Promise<RuntimeInfo> {
    const info = await this.runtimeInfo(host);
    if (info.mode === "unsupported") {
      throw new ArfError(
        "PASEO_VERSION_UNSUPPORTED",
        `Paseo ${info.daemonVersion ?? info.cliVersion ?? "unknown"} is older than the supported minimum 0.18.2`,
        {
          details: {
            daemonVersion: info.daemonVersion,
            cliVersion: info.cliVersion,
            minimum: "0.18.2",
            timeoutMs: settings.cliTimeoutMs,
          },
        },
      );
    }
    return info;
  }

  private parseHost(rawHost: string): string {
    const parsed = HostSchema.safeParse(rawHost);
    if (!parsed.success) throw new ArfError("HOST_INVALID", "Invalid host endpoint");
    return parsed.data;
  }

  private async assertHostApproved(host: string, context: RuntimeContext): Promise<void> {
    if (host === "local") return;
    if (!(await context.hosts.isApproved(host))) {
      throw new ArfError("HOST_NOT_APPROVED", "Remote host is not approved for this plugin", {
        details: { hostRef: hostRef(host) },
      });
    }
  }

  private async loadSettings(): Promise<{
    settings: ArfSettings;
    dataDir: string;
    context: RuntimeContext;
  }> {
    const state = await this.settings.read();
    if (state.status !== "ready") {
      throw new ArfError(
        "SETTINGS_INVALID",
        `Plugin settings are invalid: ${sanitizeText(state.error ?? "unknown error")}`,
      );
    }
    const parsed = arfSettingsSchema.safeParse(state.values);
    if (!parsed.success) {
      throw new ArfError("SETTINGS_INVALID", "Plugin settings do not match the schema");
    }
    const settings = parsed.data;
    const dataDir = resolveDataDir(settings.dataDir, this.homeDir);
    return { settings, dataDir, context: this.getContext(settings, dataDir) };
  }

  private getContext(settings: ArfSettings, dataDir: string): RuntimeContext {
    const key = [
      dataDir,
      settings.maxConcurrent,
      settings.maxQueue,
      settings.ratePerSecond,
      settings.telemetryEnabled ? "1" : "0",
      settings.receiptTtlMs,
    ].join("|");
    const existing = this.contexts.get(key);
    if (existing) return existing;
    const context: RuntimeContext = {
      key,
      dataDir,
      registry: new SeatRegistry({ dataDir, now: this.now }),
      receipts: new ReceiptStore({
        dataDir,
        ttlMs: settings.receiptTtlMs,
        now: this.now,
      }),
      hosts: new HostStore({ dataDir, now: this.now }),
      telemetry: new Telemetry({
        dataDir,
        enabled: settings.telemetryEnabled,
        now: this.now,
      }),
      limiter: new Limiter({
        maxConcurrent: settings.maxConcurrent,
        maxQueue: settings.maxQueue,
        ratePerSecond: settings.ratePerSecond,
      }),
    };
    if (this.contexts.size > 8) {
      this.contexts.clear();
    }
    this.contexts.set(key, context);
    return context;
  }

  private getCli(settings: ArfSettings): PaseoCli {
    if (this.cliFactory) {
      if (!this.factoryCli) this.factoryCli = this.cliFactory(settings);
      return this.factoryCli;
    }
    const key = `${settings.paseoCliPath}|${settings.paseoHome ?? ""}`;
    const existing = this.cliCache.get(key);
    if (existing) return existing;
    const cli = new RealPaseoCli({
      cliPath: settings.paseoCliPath,
      paseoHome: settings.paseoHome,
    });
    if (this.cliCache.size > 4) this.cliCache.clear();
    this.cliCache.set(key, cli);
    return cli;
  }

  private marker(): string {
    const hex = this.randomHex(6);
    if (!/^[0-9a-f]{12}$/i.test(hex)) {
      throw new ArfError("INTERNAL", "Marker generator returned invalid hex");
    }
    return `arf_${hex.toLowerCase()}`;
  }
}
