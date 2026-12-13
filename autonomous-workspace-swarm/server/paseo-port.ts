import type { PaseoApi } from "@getpaseo/client";

/** The slice of daemon state the swarm needs. Kept narrow so it can be faked in tests. */
export interface PaseoAgentInfo {
  id: string;
  title: string | null;
  workspaceId: string | null;
  status: "initializing" | "idle" | "running" | "error" | "closed";
  archived: boolean;
  metadata: Record<string, unknown>;
}

export interface CreateAgentInput {
  config: { provider: string; systemPrompt?: string; options?: Record<string, unknown> };
  cwd: string;
  title: string;
  prompt: string;
  idempotencyKey: string;
  metadata: Record<string, unknown>;
  labels?: Record<string, string>;
  background?: boolean;
}

export type SendBehavior = "steer" | "queue" | "interrupt";

export interface PaseoPort {
  listAgents(): Promise<PaseoAgentInfo[]>;
  getAgent(id: string): Promise<PaseoAgentInfo | null>;
  createAgent(input: CreateAgentInput): Promise<PaseoAgentInfo>;
  send(id: string, text: string, behavior: SendBehavior): Promise<void>;
  archive(id: string): Promise<void>;
  workspaceDirectory(id: string): Promise<string | null>;
}

/** Metadata key Paseo stores verbatim; the swarm uses it to find its own agents after a restart. */
export const SWARM_METADATA_KEY = "autonomous-workspace-swarm";

function toInfo(agent: {
  id: string;
  title?: string | null;
  workspaceId?: string | null;
  status?: PaseoAgentInfo["status"];
  archivedAt?: string | null;
  metadata?: Record<string, unknown> | null;
}): PaseoAgentInfo {
  return {
    id: agent.id,
    title: agent.title ?? null,
    workspaceId: agent.workspaceId ?? null,
    status: agent.status ?? "idle",
    archived: Boolean(agent.archivedAt),
    metadata: agent.metadata ?? {},
  };
}

/** Adapts the real daemon API to the narrow port. Tested via the fake in test/spawner.test.ts. */
export function createPaseoPort(api: PaseoApi): PaseoPort {
  return {
    async listAgents() {
      const result = await api.agents.list();
      return result.entries.map((entry) => toInfo(entry.agent));
    },
    async getAgent(id) {
      const result = await api.agents.ref(id).refresh();
      if (!result) return null;
      return toInfo(result.agent);
    },
    async createAgent(input) {
      const handle = await api.agents.create({
        idempotencyKey: input.idempotencyKey,
        config: { provider: input.config.provider, systemPrompt: input.config.systemPrompt, options: input.config.options as never },
        cwd: input.cwd,
        title: input.title,
        prompt: input.prompt,
        metadata: input.metadata as never,
        labels: input.labels,
        background: input.background,
      });
      const result = await handle.refresh();
      return toInfo(result?.agent ?? { id: handle.id });
    },
    async send(id, text, behavior) {
      await api.agents.ref(id).send(text, { activeTurnBehavior: behavior });
    },
    async archive(id) {
      await api.agents.ref(id).archive();
    },
    async workspaceDirectory(id) {
      const workspace = await api.workspaces.ref(id).refresh();
      return workspace?.workspaceDirectory ?? null;
    },
  };
}
