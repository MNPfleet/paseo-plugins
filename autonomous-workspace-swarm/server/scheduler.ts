import { execCommand } from "@getpaseo/plugin/server";
import { ErrorCode, SwarmError } from "./errors";

/**
 * Cadence driver for in-process recurring work (leader renewal, rotation
 * expiry, task lease expiry, mail bridge polling).
 *
 * Ticks never overlap: a slow run skips the next beat. `stop()` waits for the
 * in-flight run, so plugin shutdown is deterministic.
 */
export class IntervalDriver {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private inFlight: Promise<void> | null = null;

  constructor(
    private readonly options: {
      intervalMs: number;
      run: () => Promise<void>;
      onError: (error: unknown) => void;
      unref?: boolean;
    },
  ) {}

  get isRunning(): boolean {
    return this.timer !== null;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = true;
      this.inFlight = this.options
        .run()
        .catch((error) => this.options.onError(error))
        .finally(() => {
          this.running = false;
          this.inFlight = null;
        });
    }, this.options.intervalMs);
    if (this.options.unref !== false && typeof this.timer === "object" && this.timer && "unref" in this.timer) {
      (this.timer as { unref(): void }).unref();
    }
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.inFlight) await this.inFlight.catch(() => undefined);
  }

  /** Runs one beat now (used by tests and by the first beat after startup). */
  async runNow(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.options.run();
    } catch (error) {
      this.options.onError(error);
    } finally {
      this.running = false;
    }
  }
}

export interface DaemonSchedule {
  id: string;
  name: string | null;
  cron: string | null;
  prompt: string;
}

/**
 * Thin, opt-in adapter over the `paseo schedule` CLI.
 *
 * The plugin SDK in Paseo 0.20.0 exposes no schedule API to plugins, so this
 * shells out to the same CLI a human would use. It is disabled by default:
 * scheduling agents is a side effect that needs explicit host approval.
 */
export class DaemonScheduler {
  constructor(
    private readonly options: {
      executable: string;
      env?: NodeJS.ProcessEnv;
      cwd?: string;
      timeoutMs?: number;
    },
  ) {}

  private async run(args: string[]): Promise<string> {
    try {
      const result = await execCommand(this.options.executable, args, {
        env: this.options.env,
        cwd: this.options.cwd,
        timeout: this.options.timeoutMs ?? 30_000,
        maxBuffer: 1024 * 1024,
      });
      return result.stdout;
    } catch (error) {
      throw new SwarmError(ErrorCode.UPSTREAM, `paseo CLI failed: ${args[0] ?? "schedule"}`, { retryable: true, cause: error });
    }
  }

  async available(): Promise<boolean> {
    try {
      await this.run(["--version"]);
      return true;
    } catch {
      return false;
    }
  }

  async create(input: { prompt: string; every?: string; cron?: string; name?: string; provider?: string; cwd?: string }): Promise<string> {
    const args = ["schedule", "create", input.prompt, "--json"];
    if (input.every) args.push("--every", input.every);
    if (input.cron) args.push("--cron", input.cron);
    if (input.name) args.push("--name", input.name);
    if (input.provider) args.push("--provider", input.provider);
    if (input.cwd) args.push("--cwd", input.cwd);
    const output = await this.run(args);
    const parsed = parseJson(output);
    const id = parsed?.id ?? (parsed?.schedule as Record<string, unknown> | undefined)?.id;
    if (typeof id !== "string" || id === "") throw new SwarmError(ErrorCode.UPSTREAM, "paseo schedule create returned no id");
    return id;
  }

  async list(): Promise<DaemonSchedule[]> {
    const parsed = parseJson(await this.run(["schedule", "ls", "--json"]));
    const rows: unknown[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.schedules) ? parsed.schedules : [];
    return rows.flatMap((row) => {
      const item = row as Record<string, unknown>;
      if (typeof item.id !== "string") return [];
      return [
        {
          id: item.id,
          name: typeof item.name === "string" ? item.name : null,
          cron: typeof item.cron === "string" ? item.cron : null,
          prompt: typeof item.prompt === "string" ? item.prompt : "",
        },
      ];
    });
  }

  async remove(id: string): Promise<void> {
    await this.run(["schedule", "delete", id, "--json"]);
  }
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
