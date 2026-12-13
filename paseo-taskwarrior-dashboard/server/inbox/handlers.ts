import type { PaseoApi } from "@getpaseo/client";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  agentCandidates,
  agentLastExchange,
  agentStates,
  deleteItem,
  listItems,
  saveNote,
  starAgent,
  tagItem,
  tagOptions,
  unarchiveAgent,
  updateItem,
} from "../../shared/inbox-contracts.ts";
import {
  agentState,
  resolveAgent,
  unarchiveAgent as runUnarchive,
  workspaceAgents,
  type AgentStateResult,
} from "./agents.ts";
import { AGENT_STATE_TTL_MS, createTtlCache, DIRECTORY_TTL_MS, EXCHANGE_TTL_MS } from "./cache.ts";
import { fetchLastExchange } from "./last-exchange.ts";
import type { LastExchange } from "../../shared/inbox-support/last-exchange.ts";
import type { createDaemonConnection } from "./daemon.ts";
import { type Directory, loadDirectory } from "./directory.ts";
import type { createProjectResolver } from "./project-key.ts";
import type { InboxStore } from "./store.ts";
import { resolveTags } from "./tags.ts";

interface Deps {
  store: InboxStore;
  resolveProject: ReturnType<typeof createProjectResolver>;
  daemon: ReturnType<typeof createDaemonConnection>;
  /**
   * Host-read caches. Injected rather than module-level so each plugin process
   * owns its own, and so tests can pass TTL 0 (no caching) or a fake clock.
   */
  directoryTtlMs?: number;
  agentStateTtlMs?: number;
  exchangeTtlMs?: number;
  clock?: () => number;
}

export function registerHandlers(server: PluginServerContext, { store, resolveProject, daemon, ...options }: Deps): void {
  const directory = (paseo: PaseoApi) => loadDirectory(paseo, resolveProject);
  const directoryCache = createTtlCache<Directory>(options.directoryTtlMs ?? DIRECTORY_TTL_MS, options.clock);
  const agentStateCache = createTtlCache<AgentStateResult>(
    options.agentStateTtlMs ?? AGENT_STATE_TTL_MS,
    options.clock,
  );
  const exchangeCache = createTtlCache<LastExchange>(options.exchangeTtlMs ?? EXCHANGE_TTL_MS, options.clock);

  /**
   * Reads degrade, writes do not.
   *
   * A failed directory read used to collapse into `null`, which the caller could
   * not tell apart from "there is nothing archived" -- so one daemon blip made
   * every archived tag look active. Reads now report `hostDegraded`; mutations
   * refuse and name the real cause instead of blaming the user's workspace.
   */
  const readDirectory = async (
    paseo: PaseoApi,
  ): Promise<{ directory: Directory | null; degraded: boolean }> => {
    try {
      return { directory: await directoryCache.get("host", () => directory(paseo)), degraded: false };
    } catch (error) {
      console.error("[inbox] host directory unavailable; archived state is undetermined", error);
      return { directory: null, degraded: true };
    }
  };

  /** For mutations: an unreadable host is an error, never an empty directory. */
  const requireDirectory = async (paseo: PaseoApi): Promise<Directory> => {
    try {
      return await directoryCache.get("host", () => directory(paseo));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Cannot reach the Paseo host to check workspaces: ${detail}`);
    }
  };

  server.handle(listItems, async ({ inboxOf, ...filter }, { paseo }) => {
    const { directory: known, degraded } = await readDirectory(paseo);
    if (known) {
      store.refreshLabels(
        known.projects,
        new Map([...known.workspaces].map(([id, workspace]) => [id, workspace.label])),
      );
    }
    const items = store.list({
      ...filter,
      ...(inboxOf
        ? { inboxOf: { workspaceId: inboxOf, projectKey: known?.workspaces.get(inboxOf)?.project.key ?? null } }
        : {}),
    });
    const projectArchived = (key: string) => Boolean(known && !known.projects.has(key));
    const workspaceArchived = (id: string) => Boolean(known && !known.workspaces.has(id));
    const archived = { projects: new Set<string>(), workspaces: new Set<string>() };
    for (const item of items) {
      if (item.projectKey && projectArchived(item.projectKey)) archived.projects.add(item.projectKey);
      if (item.workspaceId && workspaceArchived(item.workspaceId)) archived.workspaces.add(item.workspaceId);
    }
    return {
      items,
      projects: store.projects(filter.kind).map((entry) => ({ ...entry, archived: projectArchived(entry.key) })),
      workspaces: store.workspaces(filter.kind).map((entry) => ({ ...entry, archived: workspaceArchived(entry.id) })),
      archived: { projects: [...archived.projects], workspaces: [...archived.workspaces] },
      hostDegraded: degraded,
    };
  });

  server.handle(saveNote, async ({ id, kind, title, body, workspaceId, projectOfWorkspace }, { paseo }) => {
    if (id) return { item: store.updateNote(id, { kind, title, body }) };
    const target = workspaceId ?? projectOfWorkspace;
    if (!target) return { item: store.createNote({ kind, title, body }) };
    const found = (await requireDirectory(paseo)).workspaces.get(target);
    if (!found && workspaceId) throw new Error("This workspace is archived or no longer on this host");
    return {
      item: store.createNote({
        kind,
        title,
        body,
        project: found?.project ?? null,
        workspace: workspaceId && found ? { id: workspaceId, label: found.label } : null,
      }),
    };
  });

  server.handle(tagItem, async ({ id, projectKey, workspaceId }, { paseo }) => {
    const item = store.get(id);
    if (!item) throw new Error(`Inbox item ${id} not found`);
    const tags = resolveTags(item, { projectKey, workspaceId }, await directory(paseo));
    return { item: store.setTags(id, tags) };
  });

  server.handle(tagOptions, async (_input, { paseo }) => {
    const known = await directory(paseo);
    return {
      projects: [...known.projects].map(([key, label]) => ({ key, label })),
      workspaces: [...known.workspaces].map(([id, { label, project }]) => ({
        id,
        label,
        projectKey: project.key,
      })),
    };
  });

  server.handle(updateItem, ({ id, ...patch }) => ({ item: store.update(id, patch) }));

  server.handle(deleteItem, ({ id }) => {
    store.delete(id);
    return {};
  });

  server.handle(starAgent, async ({ agentId }, { paseo }) => {
    const existing = store.findByAgent(agentId);
    if (existing) return { item: existing, created: false };
    const resolved = await resolveAgent(paseo, agentId);
    if (resolved.kind === "unavailable") {
      throw new Error(`Cannot reach the Paseo host to read agent ${agentId}: ${resolved.reason}`);
    }
    if (resolved.kind === "missing") throw new Error("Agent not found on this host");
    const found = resolved.lookup;
    const workspaceId = found.snapshot.workspaceId;
    const workspace = workspaceId ? (await requireDirectory(paseo)).workspaces.get(workspaceId) : undefined;
    const project = workspace?.project ?? (await resolveProject(found.snapshot.cwd));
    return store.starAgent(
      agentId,
      found.snapshot,
      project,
      workspaceId ? { id: workspaceId, label: workspace?.label ?? workspaceId } : null,
    );
  });

  server.handle(agentCandidates, async ({ workspaceId }, { paseo }) => ({
    agents: (await workspaceAgents(paseo, workspaceId)).filter((agent) => !store.findByAgent(agent.id)),
  }));

  server.handle(agentStates, async ({ agentIds }, { paseo }) => {
    const entries = await Promise.all(
      agentIds.map(async (id) => [id, await agentStateCache.get(id, () => agentState(paseo, id))] as const),
    );
    const titlesChanged = store.refreshAgentTitles(
      new Map(entries.flatMap(([id, { title }]) => (title?.trim() ? [[id, title]] : []))),
    );
    // Only agents we actually heard back about may refresh a stored title; an
    // unreadable host must never rewrite the inbox from a guess.
    const errors = entries.flatMap(([id, { error }]) => (error ? [[id, error] as const] : []));
    return {
      states: Object.fromEntries(entries.map(([id, { state }]) => [id, state])),
      live: Object.fromEntries(entries.flatMap(([id, { live }]) => (live ? [[id, live]] : []))),
      ...(errors.length ? { errors: Object.fromEntries(errors) } : {}),
      ...(titlesChanged ? { titlesChanged } : {}),
    };
  });

  server.handle(agentLastExchange, async ({ agentIds }, { paseo }) => {
    const settled = await Promise.all(
      agentIds.map(async (id) => {
        try {
          return [id, await exchangeCache.get(id, () => fetchLastExchange(paseo, id)), undefined] as const;
        } catch (error) {
          // One unreadable agent must not blank the exchange panel of every other.
          return [id, undefined, error instanceof Error ? error.message : String(error)] as const;
        }
      }),
    );
    const failures = settled.flatMap(([id, , error]) => (error ? [[id, error] as const] : []));
    return {
      exchanges: Object.fromEntries(settled.flatMap(([id, value]) => (value ? [[id, value] as const] : []))),
      ...(failures.length ? { errors: Object.fromEntries(failures) } : {}),
    };
  });

  server.handle(unarchiveAgent, async ({ agentId }) => runUnarchive(await daemon.get(), agentId));
}
