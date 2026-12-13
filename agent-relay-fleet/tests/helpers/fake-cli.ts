import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { CliResult, CliRunOptions, PaseoCli } from "../../server/cli";

export interface FakeAgent {
  id: string;
  name: string;
  status: string;
  provider: string;
  archived: boolean;
}

export interface FakeLogItem {
  type: string;
  text?: string;
}

export interface FakeSendCall {
  agentId: string;
  behavior: string;
  prompt: string;
  host?: string;
}

const MARKER_RE = /ARF-ACK (arf_[0-9a-f]{12})/;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * An in-memory Paseo CLI double. It exercises the real service parsing paths without touching
 * the network or the developer's live Paseo daemon.
 */
export class FakePaseoCli implements PaseoCli {
  readonly executable = "fake-paseo";
  readonly agents = new Map<string, FakeAgent>();
  readonly logs = new Map<string, FakeLogItem[]>();
  readonly sendCalls: FakeSendCall[] = [];

  daemonVersion: string | null = "0.20.0";
  cliVersion: string | null = "0.20.0";
  delayMs = 0;
  ack = true;
  activityWithoutAck = false;
  sendError: { code: string; message?: string } | null = null;
  active = 0;
  peakActive = 0;

  private sendCounter = 0;

  addAgent(partial: Partial<Omit<FakeAgent, "id">> = {}): FakeAgent {
    const agent: FakeAgent = {
      id: randomUUID(),
      name: partial.name ?? `Agent ${this.agents.size + 1}`,
      status: partial.status ?? "running",
      provider: partial.provider ?? "codex",
      archived: partial.archived ?? false,
    };
    this.agents.set(agent.id, agent);
    this.logs.set(agent.id, []);
    return agent;
  }

  clearLogs(agentId?: string): void {
    if (agentId) {
      this.logs.set(agentId, []);
      return;
    }
    for (const key of this.logs.keys()) this.logs.set(key, []);
  }

  async run(args: readonly string[], options: CliRunOptions): Promise<CliResult> {
    this.active += 1;
    this.peakActive = Math.max(this.peakActive, this.active);
    try {
      if (this.delayMs > 0) await sleep(this.delayMs);
      const [command, ...rest] = args;
      switch (command) {
        case "status":
          return this.status();
        case "ls":
          return this.list();
        case "inspect":
          return this.inspect(rest[0] ?? "");
        case "logs":
          return this.tail(rest[0] ?? "", Number(rest[3] ?? 100));
        case "send":
          return this.send(rest, options);
        case "wait":
          return { stdout: JSON.stringify({ ok: true }), stderr: "", exitCode: 0 };
        default:
          return {
            stdout: "",
            stderr: `unsupported fake command ${String(command)}`,
            exitCode: 2,
          };
      }
    } finally {
      this.active -= 1;
    }
  }

  async version(): Promise<string> {
    if (this.cliVersion === null) throw new Error("fake CLI version unavailable");
    return this.cliVersion;
  }

  private status(): CliResult {
    if (this.daemonVersion === null) {
      return { stdout: "", stderr: "daemon unavailable", exitCode: 1 };
    }
    return {
      stdout: JSON.stringify({ daemonVersion: this.daemonVersion }),
      stderr: "",
      exitCode: 0,
    };
  }

  private list(): CliResult {
    const agents = [...this.agents.values()].map((agent) => ({
      id: agent.id,
      shortId: agent.id.slice(0, 8),
      name: agent.name,
      status: agent.status,
      provider: agent.provider,
      labels: [],
      cwd: "/tmp",
      workspaceId: null,
      archivedAt: agent.archived ? new Date().toISOString() : null,
    }));
    return { stdout: JSON.stringify(agents), stderr: "", exitCode: 0 };
  }

  private inspect(agentId: string): CliResult {
    const agent = this.agents.get(agentId);
    if (!agent) {
      return {
        stdout: JSON.stringify({
          error: { code: "AGENT_NOT_FOUND", message: "Agent not found" },
        }),
        stderr: "",
        exitCode: 1,
      };
    }
    return {
      stdout: JSON.stringify({
        Id: agent.id,
        Name: agent.name,
        Status: agent.status,
        Provider: agent.provider,
        Archived: agent.archived,
      }),
      stderr: "",
      exitCode: 0,
    };
  }

  private tail(agentId: string, tail: number): CliResult {
    if (!this.agents.has(agentId)) {
      return {
        stdout: JSON.stringify({
          error: { code: "AGENT_NOT_FOUND", message: "Agent not found" },
        }),
        stderr: "",
        exitCode: 1,
      };
    }
    const items = this.logs.get(agentId) ?? [];
    return {
      stdout: JSON.stringify({ agentId, items: items.slice(-tail) }),
      stderr: "",
      exitCode: 0,
    };
  }

  private async send(rest: readonly string[], options: CliRunOptions): Promise<CliResult> {
    const agentId = rest[0] ?? "";
    const promptIndex = rest.indexOf("--prompt-file");
    const promptPath = promptIndex >= 0 ? rest[promptIndex + 1] : undefined;
    const behaviorIndex = rest.indexOf("--behavior");
    const behavior = behaviorIndex >= 0 ? (rest[behaviorIndex + 1] ?? "queue") : "queue";
    if (!this.agents.has(agentId)) {
      return {
        stdout: JSON.stringify({
          error: { code: "AGENT_NOT_FOUND", message: "Agent not found" },
        }),
        stderr: "",
        exitCode: 1,
      };
    }
    if (this.sendError) {
      return {
        stdout: JSON.stringify({ error: this.sendError }),
        stderr: "",
        exitCode: 1,
      };
    }
    if (!promptPath) {
      return { stdout: "", stderr: "missing prompt file", exitCode: 2 };
    }
    const prompt = await readFile(promptPath, "utf8");
    this.sendCalls.push({ agentId, behavior, prompt, host: options.host });
    const marker = MARKER_RE.exec(prompt)?.[1] ?? "arf_missing";
    const items = this.logs.get(agentId) ?? [];
    if (this.ack) {
      items.push({ type: "assistant_message", text: `ARF-ACK ${marker}` });
    } else if (this.activityWithoutAck) {
      items.push({ type: "reasoning", text: `Working on the request ${marker}` });
    }
    this.logs.set(agentId, items);
    this.sendCounter += 1;
    return {
      stdout: JSON.stringify({ accepted: true, messageId: `msg-${this.sendCounter}` }),
      stderr: "",
      exitCode: 0,
    };
  }
}
