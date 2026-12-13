import path from "node:path";
import { appendLineDurable, ensureDir, listDir, readJsonMaybe, readJsonl, removeFile, writeAtomic } from "./files";

export interface LogEntry<T> {
  seq: number;
  at: string;
  entry: T;
}

interface Snapshot<T> {
  seq: number;
  at: string;
  state: T;
}

/**
 * Append-only JSONL log with atomic snapshot compaction, used for every piece
 * of durable swarm state. Recovery is: read snapshot, replay segments with a
 * higher seq, tolerate a torn final line from a crash.
 *
 * Segments rotate on compaction so a reader never sees a truncated log.
 */
export class DurableLog<T> {
  private seq = 0;
  private segmentStart = 1;
  private readonly segment = (start: number) => path.join(this.dir, `${this.name}-${String(start).padStart(12, "0")}.jsonl`);
  private readonly snapshotFile = () => path.join(this.dir, `${this.name}.snapshot.json`);

  constructor(
    private readonly dir: string,
    private readonly name: string,
  ) {}

  get lastSeq(): number {
    return this.seq;
  }

  /** Loads the snapshot and every entry after it, in order. */
  async open(): Promise<{ snapshot: T | null; entries: LogEntry<T>[] }> {
    await ensureDir(this.dir);
    const snapshot = await readJsonMaybe<Snapshot<T>>(this.snapshotFile());
    const files = (await listDir(this.dir))
      .filter((file) => file.startsWith(`${this.name}-`) && file.endsWith(".jsonl"))
      .sort();
    const entries: LogEntry<T>[] = [];
    for (const file of files) {
      const chunk = await readJsonl<LogEntry<T>>(path.join(this.dir, file));
      for (const item of chunk) {
        if (typeof item?.seq !== "number") continue;
        if (snapshot && item.seq <= snapshot.seq) continue;
        entries.push(item);
      }
    }
    entries.sort((a, b) => a.seq - b.seq);
    for (let i = 1; i < entries.length; i += 1) {
      if (entries[i]!.seq <= entries[i - 1]!.seq) throw new Error(`duplicate seq in ${this.name} log`);
    }
    this.seq = entries.length > 0 ? entries[entries.length - 1]!.seq : (snapshot?.seq ?? 0);
    this.segmentStart = files.length > 0 ? Number(files[files.length - 1]!.slice(this.name.length + 1).replace(".jsonl", "")) : this.seq + 1;
    return { snapshot: snapshot?.state ?? null, entries };
  }

  /** Appends one entry durably. Callers serialize appends through their own queue. */
  async append(entry: T, at: string): Promise<LogEntry<T>> {
    const record: LogEntry<T> = { seq: this.seq + 1, at, entry };
    await appendLineDurable(this.segment(this.segmentStart), JSON.stringify(record));
    this.seq = record.seq;
    return record;
  }

  /**
   * Writes a snapshot of the compacted state and rotates to a fresh segment.
   * Old segments are deleted only after the snapshot and new segment exist.
   */
  async compact(state: T, at: string): Promise<void> {
    await writeAtomic(this.snapshotFile(), JSON.stringify({ seq: this.seq, at, state } satisfies Snapshot<T>));
    const nextStart = this.seq + 1;
    await writeAtomic(this.segment(nextStart), "");
    const files = (await listDir(this.dir)).filter((file) => file.startsWith(`${this.name}-`) && file.endsWith(".jsonl"));
    for (const file of files) {
      const start = Number(file.slice(this.name.length + 1).replace(".jsonl", ""));
      if (start < nextStart) await removeFile(path.join(this.dir, file));
    }
    this.segmentStart = nextStart;
  }
}
