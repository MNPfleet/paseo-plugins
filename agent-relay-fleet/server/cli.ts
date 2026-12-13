import { execFile } from "node:child_process";
import path from "node:path";
import { HostSchema } from "../shared/schema";
import { ArfError } from "./errors";
import { isErrno } from "./fs-utils";

export interface CliResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface CliRunOptions {
  host?: string;
  timeoutMs: number;
}

export interface PaseoCli {
  readonly executable: string;
  run(args: readonly string[], options: CliRunOptions): Promise<CliResult>;
  version(options?: { timeoutMs?: number }): Promise<string>;
}

export interface RealPaseoCliOptions {
  cliPath: string;
  paseoHome?: string;
  maxBufferBytes?: number;
}

const ALLOWED_COMMANDS = new Set(["ls", "inspect", "send", "logs", "wait", "status"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const MAX_ARG_LENGTH = 4096;

function invalid(message: string): ArfError {
  return new ArfError("INVALID_INPUT", message);
}

function assertAgentId(value: string): void {
  if (!UUID_RE.test(value)) throw invalid("agentId must be a UUID");
}

function assertArgToken(value: string): void {
  if (value.length === 0 || value.length > MAX_ARG_LENGTH || CONTROL_CHARS.test(value)) {
    throw invalid("CLI arguments must be non-empty, bounded, and free of control characters");
  }
}

function assertHost(host: string): void {
  const parsed = HostSchema.safeParse(host);
  if (!parsed.success) throw new ArfError("HOST_INVALID", "Invalid host endpoint");
}

/**
 * Validate the command shape before it reaches a process. Only read/contact commands are allowed;
 * there is deliberately no path to archive, stop, delete, create, or reconfigure an agent.
 */
export function assertAllowedInvocation(args: readonly string[]): void {
  if (args.length === 0) throw invalid("Missing Paseo command");
  args.forEach(assertArgToken);
  const command = args[0];
  if (!command || !ALLOWED_COMMANDS.has(command)) {
    throw new ArfError(
      "INVALID_INPUT",
      `Command '${String(command).slice(0, 40)}' is not allowed by the relay allowlist`,
    );
  }

  if (command === "ls" || command === "status") {
    if (args.length !== 2 || args[1] !== "--json") {
      throw invalid(`paseo ${command} supports only --json`);
    }
    return;
  }

  if (command === "inspect") {
    if (args.length !== 3 || args[2] !== "--json") {
      throw invalid("paseo inspect requires <agent-id> --json");
    }
    assertAgentId(args[1] ?? "");
    return;
  }

  if (command === "logs") {
    if (args.length !== 5 || args[2] !== "--json" || args[3] !== "--tail") {
      throw invalid("paseo logs requires <agent-id> --json --tail <n>");
    }
    assertAgentId(args[1] ?? "");
    const tail = Number(args[4]);
    if (!Number.isInteger(tail) || tail < 1 || tail > 1000) {
      throw invalid("logs tail must be an integer between 1 and 1000");
    }
    return;
  }

  if (command === "wait") {
    if (args.length !== 5 || args[2] !== "--timeout" || args[4] !== "--json") {
      throw invalid("paseo wait requires <agent-id> --timeout <seconds> --json");
    }
    assertAgentId(args[1] ?? "");
    const timeout = Number(args[3]);
    if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 300) {
      throw invalid("wait timeout must be between 0 and 300 seconds");
    }
    return;
  }

  if (command === "send") {
    assertSendInvocation(args);
    return;
  }

  throw invalid("Unsupported Paseo command");
}

function assertSendInvocation(args: readonly string[]): void {
  if (args.length < 2) throw invalid("paseo send requires <agent-id>");
  assertAgentId(args[1] ?? "");
  const rest = args.slice(2);
  const allowedFlags = new Set(["--prompt-file", "--no-wait", "--behavior", "--json"]);
  let promptFile: string | undefined;
  let behavior: string | undefined;
  let hasNoWait = false;
  let hasJson = false;

  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token?.startsWith("--")) {
      throw invalid("send accepts only flags after the agent id");
    }
    if (!allowedFlags.has(token)) {
      throw invalid(`send flag '${token.slice(0, 40)}' is not allowed`);
    }
    if (token === "--no-wait") {
      hasNoWait = true;
      continue;
    }
    if (token === "--json") {
      hasJson = true;
      continue;
    }
    const value = rest[index + 1];
    if (!value || value.startsWith("--")) throw invalid(`${token} requires a value`);
    index += 1;
    if (token === "--prompt-file") {
      if (!path.isAbsolute(value)) throw invalid("prompt file must be an absolute path");
      promptFile = value;
    } else if (token === "--behavior") {
      if (!["queue", "steer", "interrupt"].includes(value)) {
        throw invalid("send behavior must be queue, steer, or interrupt");
      }
      behavior = value;
    }
  }

  if (!promptFile) throw invalid("send must use --prompt-file; message text is never passed as argv");
  if (!hasNoWait) throw invalid("send must use --no-wait");
  if (!hasJson) throw invalid("send must use --json");
  if (!behavior) throw invalid("send must set --behavior");
}

export function buildInvocation(args: readonly string[], host?: string): string[] {
  assertAllowedInvocation(args);
  if (host && host !== "local") {
    assertHost(host);
    return ["--host", host, ...args];
  }
  return [...args];
}

export class RealPaseoCli implements PaseoCli {
  readonly executable: string;
  private readonly paseoHome?: string;
  private readonly maxBufferBytes: number;

  constructor(options: RealPaseoCliOptions) {
    const cliPath = options.cliPath?.trim();
    if (!cliPath || cliPath.length > 512 || CONTROL_CHARS.test(cliPath) || cliPath.startsWith("-")) {
      throw new ArfError("INVALID_INPUT", "paseoCliPath is invalid");
    }
    this.executable = cliPath;
    this.paseoHome = options.paseoHome?.trim() || undefined;
    this.maxBufferBytes = options.maxBufferBytes ?? 2 * 1024 * 1024;
  }

  async run(args: readonly string[], options: CliRunOptions): Promise<CliResult> {
    const invocation = buildInvocation(args, options.host);
    return this.execute(invocation, options.timeoutMs);
  }

  async version(options: { timeoutMs?: number } = {}): Promise<string> {
    const result = await this.execute(["--version"], options.timeoutMs ?? 10_000);
    if (result.exitCode !== 0) {
      throw new ArfError("PASEO_CLI_FAILED", "paseo --version failed", {
        details: { command: "version", exitCode: result.exitCode },
      });
    }
    return result.stdout.trim().split(/\r?\n/)[0] ?? "";
  }

  private execute(args: string[], timeoutMs: number): Promise<CliResult> {
    if (!Number.isFinite(timeoutMs) || timeoutMs < 250 || timeoutMs > 120_000) {
      return Promise.reject(invalid("CLI timeout is out of range"));
    }
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NO_COLOR: "1",
      FORCE_COLOR: "0",
      ...(this.paseoHome ? { PASEO_HOME: this.paseoHome } : {}),
    };
    return new Promise((resolve, reject) => {
      execFile(
        this.executable,
        args,
        {
          encoding: "utf8",
          timeout: timeoutMs,
          maxBuffer: this.maxBufferBytes,
          windowsHide: true,
          env,
        },
        (error, stdout, stderr) => {
          if (!error) {
            resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), exitCode: 0 });
            return;
          }
          if (isErrno(error, "ENOENT")) {
            reject(
              new ArfError("PASEO_CLI_NOT_FOUND", "Paseo CLI executable was not found", {
                details: { command: args[0] ?? "unknown" },
              }),
            );
            return;
          }
          const maybeKilled = Boolean((error as { killed?: boolean }).killed);
          if (maybeKilled) {
            reject(
              new ArfError("PASEO_CLI_TIMEOUT", `paseo ${args[0] ?? "command"} timed out`, {
                details: { command: args[0] ?? "unknown", timeoutMs },
              }),
            );
            return;
          }
          const rawCode = (error as { code?: unknown }).code;
          const exitCode = typeof rawCode === "number" ? rawCode : 1;
          const errorStdout = (error as { stdout?: unknown }).stdout;
          const errorStderr = (error as { stderr?: unknown }).stderr;
          resolve({
            stdout: String(errorStdout ?? stdout ?? ""),
            stderr: String(errorStderr ?? stderr ?? ""),
            exitCode,
          });
        },
      );
    });
  }
}
