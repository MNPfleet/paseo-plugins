import path from "node:path";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { MailEnvelopeSchema, type MailEnvelope } from "../shared/protocol";
import type { Clock } from "./clock";
import { listDir } from "./files";
import type { SwarmMailbox } from "./mailbox";
import type { SeatRegistry } from "./seats";

interface PaseoMailFile {
  id?: string;
  from?: { agentId?: string | null; name?: string | null; title?: string | null };
  to?: { agentId?: string; address?: string };
  subject?: string;
  body?: string;
  createdAt?: string;
}

/**
 * Read-only bridge to the Paseo Mail plugin's data directory.
 *
 * The mail plugin owns its store; this bridge only reads `*.json` files and
 * never writes, moves or deletes them. It is disabled by default and takes a
 * path (never a secret). Ingested mail is deduplicated by its external id, so
 * polling repeatedly is safe.
 */
export class PaseoMailBridge {
  private processed = new Set<string>();

  constructor(
    private readonly options: {
      dir: string;
      mailbox: SwarmMailbox;
      seats: SeatRegistry;
      swarmId: string;
      clock: Clock;
      maxPerPoll?: number;
    },
  ) {}

  async poll(): Promise<{ ingested: number; skipped: number }> {
    let ingested = 0;
    let skipped = 0;
    const files = (await listDir(this.options.dir)).filter((file) => file.endsWith(".json")).slice(0, this.options.maxPerPoll ?? 200);
    const seatByAgent = new Map<string, string>();
    for (const seat of this.options.seats.list()) {
      if (seat.agentId) seatByAgent.set(seat.agentId, seat.seat);
    }
    for (const file of files) {
      if (file === "mailboxes.json" || this.processed.has(file)) continue;
      let mail: PaseoMailFile;
      try {
        mail = JSON.parse(await readFile(path.join(this.options.dir, file), "utf8")) as PaseoMailFile;
      } catch {
        skipped += 1; // partially written file; try again next poll
        continue;
      }
      const recipient = mail.to?.agentId;
      if (!mail.id || !recipient || !seatByAgent.has(recipient) || !mail.body) {
        this.processed.add(file);
        skipped += 1;
        continue;
      }
      const lamport = this.options.mailbox.lamportClock + 1;
      // Deterministic, collision-resistant ids derived from the external id.
      const digest = createHash("sha256").update(mail.id).digest("hex");
      const envelope: MailEnvelope = MailEnvelopeSchema.parse({
        v: 1,
        id: `pm_${digest.slice(0, 32)}`,
        swarmId: this.options.swarmId,
        from: { seat: "paseo-mail", agentId: mail.from?.agentId ?? "paseo-mail" },
        to: { kind: "agent", agentId: recipient },
        kind: "paseo-mail",
        subject: (mail.subject ?? "").slice(0, 200),
        body: mail.body.slice(0, 65536),
        sentAt: mail.createdAt && !Number.isNaN(Date.parse(mail.createdAt)) ? new Date(mail.createdAt).toISOString() : this.options.clock.iso(),
        lamport,
        senderSeq: lamport,
        nonce: digest.slice(32, 48),
        inReplyTo: null,
        externalId: `paseo-mail:${mail.id}`,
      });
      const result = await this.options.mailbox.observe(envelope);
      this.processed.add(file);
      if (result.accepted) ingested += 1;
      else skipped += 1;
    }
    if (this.processed.size > 10_000) this.processed = new Set([...this.processed].slice(-5_000));
    return { ingested, skipped };
  }
}
