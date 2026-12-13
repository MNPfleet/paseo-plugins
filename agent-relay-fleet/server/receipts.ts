import path from "node:path";
import { z } from "zod";
import { DELIVERY_KINDS, DELIVERY_STATUSES, UuidSchema } from "../shared/schema";
import { ArfError } from "./errors";
import { ensurePrivateDir, readTextIfExists, writeFileAtomic } from "./fs-utils";
import { Mutex, withDirLock } from "./lock";

const ReceiptSchema = z.object({
  key: z.string().min(1).max(200),
  requestHash: z.string().length(64),
  state: z.enum(["pending", "complete"]),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  expiresAt: z.string().min(1),
  seatId: UuidSchema,
  hostRef: z.string().min(1).max(32),
  kind: z.enum(DELIVERY_KINDS),
  accepted: z.boolean().optional(),
  messageId: z.string().max(200).optional(),
  verificationStatus: z.enum(DELIVERY_STATUSES).optional(),
  latencyMs: z.number().min(0).optional(),
  newItems: z.number().int().min(0).optional(),
  ackMatched: z.boolean().optional(),
  code: z.string().max(80).optional(),
});

export type Receipt = z.infer<typeof ReceiptSchema>;

const ReceiptDocSchema = z.object({
  version: z.literal(1),
  entries: z.record(z.string(), ReceiptSchema),
});

type ReceiptDoc = z.infer<typeof ReceiptDocSchema>;

export interface ReceiptStoreOptions {
  dataDir: string;
  ttlMs: number;
  maxEntries?: number;
  now?: () => Date;
}

export interface ReserveInput {
  key: string;
  requestHash: string;
  seatId: string;
  hostRef: string;
  kind: (typeof DELIVERY_KINDS)[number];
}

export type ReserveResult =
  | { status: "new" }
  | { status: "complete"; receipt: Receipt }
  | { status: "pending"; receipt: Receipt };

export interface CompletePatch {
  accepted: boolean;
  messageId?: string;
  verificationStatus?: (typeof DELIVERY_STATUSES)[number];
  latencyMs?: number;
  newItems?: number;
  ackMatched?: boolean;
  code?: string;
}

export class ReceiptStore {
  private readonly dataDir: string;
  private readonly receiptsPath: string;
  private readonly backupPath: string;
  private readonly lockDir: string;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => Date;
  private readonly mutex = new Mutex();

  constructor(options: ReceiptStoreOptions) {
    this.dataDir = options.dataDir;
    this.receiptsPath = path.join(options.dataDir, "receipts.json");
    this.backupPath = path.join(options.dataDir, "receipts.json.bak");
    this.lockDir = path.join(options.dataDir, "locks", "receipts.lock");
    this.ttlMs = options.ttlMs;
    this.maxEntries = options.maxEntries ?? 1000;
    this.now = options.now ?? (() => new Date());
  }

  async get(key: string): Promise<Receipt | null> {
    return this.mutex.run(async () => {
      const { doc } = await this.loadUnlocked();
      const receipt = doc.entries[key];
      if (!receipt) return null;
      if (this.isExpired(receipt)) return null;
      return receipt;
    });
  }

  async reserve(input: ReserveInput): Promise<ReserveResult> {
    return this.mutex.run(() =>
      withDirLock(this.lockDir, async () => {
        const loaded = await this.loadUnlocked();
        this.prune(loaded.doc);
        const existing = loaded.doc.entries[input.key];
        if (existing) {
          if (existing.requestHash !== input.requestHash) {
            throw new ArfError(
              "IDEMPOTENCY_CONFLICT",
              "This idempotency key was already used with a different request",
            );
          }
          if (existing.state === "pending") {
            throw new ArfError(
              "DELIVERY_IN_PROGRESS",
              "A delivery with this idempotency key is already in progress",
              { details: { key: input.key } },
            );
          }
          return { status: "complete" as const, receipt: existing };
        }
        const now = this.now();
        const receipt: Receipt = {
          key: input.key,
          requestHash: input.requestHash,
          state: "pending",
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
          expiresAt: new Date(now.getTime() + this.ttlMs).toISOString(),
          seatId: input.seatId,
          hostRef: input.hostRef,
          kind: input.kind,
        };
        loaded.doc.entries[input.key] = receipt;
        this.prune(loaded.doc);
        await this.writeUnlocked(loaded.doc, loaded.raw);
        return { status: "new" as const };
      }),
    );
  }

  async complete(key: string, requestHash: string, patch: CompletePatch): Promise<Receipt> {
    return this.mutex.run(() =>
      withDirLock(this.lockDir, async () => {
        const loaded = await this.loadUnlocked();
        const existing = loaded.doc.entries[key];
        if (!existing || existing.requestHash !== requestHash) {
          throw new ArfError("INTERNAL", "Receipt reservation disappeared before completion");
        }
        const updated: Receipt = {
          ...existing,
          state: "complete",
          updatedAt: this.now().toISOString(),
          accepted: patch.accepted,
          ...(patch.messageId ? { messageId: patch.messageId } : {}),
          ...(patch.verificationStatus ? { verificationStatus: patch.verificationStatus } : {}),
          ...(patch.latencyMs !== undefined ? { latencyMs: patch.latencyMs } : {}),
          ...(patch.newItems !== undefined ? { newItems: patch.newItems } : {}),
          ...(patch.ackMatched !== undefined ? { ackMatched: patch.ackMatched } : {}),
          ...(patch.code ? { code: patch.code } : {}),
        };
        loaded.doc.entries[key] = updated;
        this.prune(loaded.doc);
        await this.writeUnlocked(loaded.doc, loaded.raw);
        return updated;
      }),
    );
  }

  async count(): Promise<number> {
    return this.mutex.run(async () => {
      const { doc } = await this.loadUnlocked();
      return Object.keys(doc.entries).length;
    });
  }

  private isExpired(receipt: Receipt): boolean {
    return Date.parse(receipt.expiresAt) <= this.now().getTime();
  }

  private prune(doc: ReceiptDoc): void {
    const now = this.now().getTime();
    for (const [key, receipt] of Object.entries(doc.entries)) {
      if (Date.parse(receipt.expiresAt) <= now) delete doc.entries[key];
    }
    const entries = Object.values(doc.entries);
    if (entries.length <= this.maxEntries) return;
    entries
      .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))
      .slice(0, entries.length - this.maxEntries)
      .forEach((receipt) => {
        delete doc.entries[receipt.key];
      });
  }

  private async loadUnlocked(): Promise<{ doc: ReceiptDoc; raw: string | null }> {
    const raw = await readTextIfExists(this.receiptsPath);
    if (raw === null) {
      return { doc: { version: 1, entries: {} }, raw: null };
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      throw new ArfError(
        "RECEIPTS_CORRUPT",
        "receipts.json is not valid JSON; refusing to reset it automatically",
      );
    }
    const parsed = ReceiptDocSchema.safeParse(parsedJson);
    if (!parsed.success) {
      throw new ArfError(
        "RECEIPTS_CORRUPT",
        "receipts.json does not match the receipt schema; refusing to reset it automatically",
      );
    }
    return { doc: parsed.data, raw };
  }

  private async writeUnlocked(doc: ReceiptDoc, previousRaw: string | null): Promise<void> {
    await ensurePrivateDir(this.dataDir);
    if (previousRaw !== null) {
      await writeFileAtomic(this.backupPath, previousRaw);
    }
    await writeFileAtomic(this.receiptsPath, `${JSON.stringify(doc, null, 2)}\n`);
  }
}
