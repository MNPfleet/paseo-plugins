import { spawn, type ChildProcess } from "node:child_process";
import { writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";

const STATE_FILE = join(homedir(), ".paseo", "opencode-rate-limit-state.json");
const PROXY_SCRIPT = join(
  homedir(),
  ".hermes",
  "profiles",
  "opencode-bot",
  "bin",
  "opencode-proxy.py",
);

interface ProjectConfig {
  projectId: string;
  port: number;
  ip: string;
  model: string;
  status: "running" | "stopped";
  url: string;
  pid?: number;
  // Reference to a secret stored in the Paseo secrets plugin (set via
  // `opencode-rate-limit.secrets-use`, backed by `secrets.submit`). The API key
  // value itself is never persisted to state.
  secretName?: string;
}

class ProxyManager {
  projects: Map<string, ProjectConfig> = new Map();
  processes: Map<string, ChildProcess> = new Map();
  nextPort: number = 49600;

  constructor() {
    this.loadState();
  }

  loadState() {
    if (!existsSync(STATE_FILE)) return;
    try {
      const data = JSON.parse(readFileSync(STATE_FILE, "utf-8"));
      for (const [projectId, config] of Object.entries(
        data.projects || {},
      ) as [string, Record<string, unknown>][]) {
        // Drop any legacy plaintext apiKey; only carry the secret reference.
        const c: ProjectConfig = {
          projectId,
          port: Number(config.port),
          ip: String(config.ip ?? "0.0.0.0"),
          model: String(
            config.model ?? "opencode/nemotron-3.5-lightning-free",
          ),
          status: config.status === "running" ? "running" : "stopped",
          url: String(config.url ?? ""),
          secretName:
            typeof config.secretName === "string"
              ? config.secretName
              : undefined,
        };
        if (Number.isFinite(c.port) && c.port > this.nextPort) {
          this.nextPort = c.port + 1;
        }
        this.projects.set(projectId, c);
      }
    } catch {
      // Ignore corrupt state
    }
  }

  saveState() {
    const stateDir = dirname(STATE_FILE);
    if (!existsSync(stateDir)) {
      mkdirSync(stateDir, { recursive: true });
    }
    const state = { projects: Object.fromEntries(this.projects) };
    writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  }

  allocatePort() {
    return this.nextPort++;
  }

  listProjects() {
    return Array.from(this.projects.values()).map((p) => {
      const running =
        this.processes.has(p.projectId) && !this.processes.get(p.projectId)!.killed;
      return {
        ...p,
        status: running ? "running" : "stopped",
        url: running ? p.url : undefined,
      };
    });
  }

  listSecrets(): { name: string; projectId?: string }[] {
    return Array.from(this.projects.entries())
      .filter(([, config]) => config.secretName)
      .map(([projectId, config]) => ({
        name: config.secretName!,
        projectId,
      }));
  }

  getProjectConfig(projectId: string): ProjectConfig | undefined {
    return this.projects.get(projectId);
  }

  resolveApiKey(secretName?: string): string | undefined {
    if (!secretName) return undefined;
    // The secrets plugin never returns secret values over RPC: a grant injects
    // the value into a child process environment and is consumed on use. The
    // daemon operator seeds the key into this process environment from the
    // secrets plugin (SECRET_<NAME>); the manager forwards it only into the
    // proxy's environment, never into persisted state.
    return process.env[`SECRET_${secretName}`];
  }

  useSecret(projectId: string, secretName: string) {
    const config = this.projects.get(projectId);
    if (!config) throw new Error(`Project ${projectId} not found`);
    config.secretName = secretName;
    this.saveState();
    return { projectId, secretName };
  }

  revokeSecret(projectId: string) {
    const config = this.projects.get(projectId);
    if (!config) throw new Error(`Project ${projectId} not found`);
    const revoked = config.secretName !== undefined;
    config.secretName = undefined;
    this.saveState();
    return { projectId, revoked };
  }

  setProjectConfig(projectId: string, config: ProjectConfig) {
    this.projects.set(projectId, config);
    this.saveState();
  }

  assignProject(
    projectId: string,
    opts: {
      port?: number;
      ip?: string;
      model?: string;
      autoStart?: boolean,
      secretName?: string,
      } = {},
  ) {
    if (this.projects.has(projectId)) {
      throw new Error(`Project ${projectId} already has a proxy assigned`);
    }

    const port = opts.port ?? this.allocatePort();
    const ip = opts.ip ?? "0.0.0.0";
    const model = opts.model ?? "opencode/nemotron-3.5-lightning-free";
    const url = `http://${ip === "0.0.0.0" ? "127.0.0.1" : ip}:${port}`;

    const config: ProjectConfig = {
      projectId,
      port,
      ip,
      model,
      status: "stopped",
      url,
      secretName: opts.secretName,
    };

    this.projects.set(projectId, config);
    this.saveState();

    if (opts.autoStart !== false) {
      this.startProcess(projectId);
    }

    return {
      ...config,
      status: this.processes.has(projectId) ? "running" : "stopped",
    };
  }

  startProcess(projectId: string) {
    const config = this.projects.get(projectId);
    if (!config) throw new Error(`Project ${projectId} not found`);
    if (this.processes.has(projectId)) return;

    const apiKey = this.resolveApiKey(config.secretName);
    const child = spawn("python3", [PROXY_SCRIPT], {
      env: {
        ...process.env,
        OPENAI_PROXY_MODEL: config.model,
        OPENAI_PROXY_PORT: String(config.port),
        OPENAI_PROXY_OPCODE: "opencode",
        OPENAI_PROXY_IP: config.ip === "0.0.0.0" ? "127.0.0.1" : config.ip,
        ...(config.secretName ? { OPENAI_PROXY_SECRET_NAME: config.secretName } : {}),
        ...(apiKey ? { OPENAI_PROXY_API_KEY: apiKey } : {}),
      },
      stdio: ["ignore", "pipe", "pipe"],
      detached: false,
    });

    this.processes.set(projectId, child);

    child.stdout.on("data", (data: Buffer) => {
      const text = data.toString();
      if (text.includes("listening on")) {
        config.status = "running";
        this.saveState();
      }
    });

    child.stderr.on("data", () => {
      // Ignore stderr noise
    });

    child.on("exit", () => {
      this.processes.delete(projectId);
      config.status = "stopped";
      this.saveState();
    });

    config.pid = child.pid;
    config.status = "running";
    this.saveState();
  }

  startProxy(projectId: string) {
    const config = this.projects.get(projectId);
    if (!config) throw new Error(`Project ${projectId} not found`);

    if (
      this.processes.has(projectId) &&
      !this.processes.get(projectId)!.killed
    ) {
      return { ...config, status: "running" };
    }

    this.startProcess(projectId);
    return { ...this.projects.get(projectId)!, status: "running" };
  }

  stopProxy(projectId: string) {
    const config = this.projects.get(projectId);
    if (!config) throw new Error(`Project ${projectId} not found`);

    const child = this.processes.get(projectId);
    if (child && !child.killed) {
      child.kill();
    }
    this.processes.delete(projectId);
    config.status = "stopped";
    this.saveState();
  }

  getProxyUrl(projectId: string) {
    const config = this.projects.get(projectId);
    if (!config) return { status: "unknown" };

    const running =
      this.processes.has(projectId) && !this.processes.get(projectId)!.killed;
    return {
      url: running ? config.url : undefined,
      status: running ? "running" : "stopped",
    };
  }
}

export const manager = new ProxyManager();
