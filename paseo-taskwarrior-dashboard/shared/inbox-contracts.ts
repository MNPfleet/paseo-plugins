import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { LastExchangeSchema } from "./inbox-support/last-exchange.ts";

export const ItemKind = z.enum(["agent", "note", "scratch"]);
export type ItemKind = z.infer<typeof ItemKind>;

export const AgentSnapshot = z.object({
  title: z.string().nullable(),
  provider: z.string(),
  model: z.string().nullable(),
  workspaceId: z.string().nullable(),
  cwd: z.string(),
  /** When the agent itself was created; missing on items starred before sorting existed. */
  createdAt: z.string().nullable().optional(),
});
export type AgentSnapshot = z.infer<typeof AgentSnapshot>;

export const Item = z.object({
  id: z.string(),
  kind: ItemKind,
  title: z.string().nullable(),
  body: z.string(),
  projectKey: z.string().nullable(),
  projectLabel: z.string().nullable(),
  agentId: z.string().nullable(),
  agentSnapshot: AgentSnapshot.nullable(),
  /** Workspace tag; always within the project tag. */
  workspaceId: z.string().nullable(),
  /** Last known workspace name, kept for archived workspaces. */
  workspaceLabel: z.string().nullable(),
  pinned: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Item = z.infer<typeof Item>;

export const ProjectSummary = z.object({
  key: z.string(),
  label: z.string(),
  count: z.number(),
  archived: z.boolean(),
});
export type ProjectSummary = z.infer<typeof ProjectSummary>;

export const WorkspaceSummary = z.object({
  id: z.string(),
  label: z.string(),
  count: z.number(),
  archived: z.boolean(),
});
export type WorkspaceSummary = z.infer<typeof WorkspaceSummary>;

/**
 * `starred`: added to the Inbox; `created`: the agent's own creation time for agents,
 * otherwise when the item was added; `updated`: last change; `name`: title A→Z.
 */
export const ItemSort = z.enum(["starred", "created", "updated", "name"]);
export type ItemSort = z.infer<typeof ItemSort>;

/**
 * `unknown` means the host could not be reached or answered with an error, so
 * the agent's fate is genuinely undetermined. It is deliberately NOT `missing`:
 * a dropped connection must never paint a live agent as deleted.
 */
export const AgentState = z.enum(["active", "archived", "missing", "unknown"]);
export type AgentState = z.infer<typeof AgentState>;

export const listItems = defineRpc({
  name: "items.list",
  input: z.object({
    kind: ItemKind.optional(),
    projectKey: z.string().optional(),
    query: z.string().optional(),
    /** Items tagged with exactly this workspace. */
    workspaceId: z.string().optional(),
    /**
     * A workspace's Inbox: items tagged with this workspace, plus items tagged
     * only with its project.
     */
    inboxOf: z.string().optional(),
    /** Defaults to `updated`. Pinned items always come first. */
    sort: ItemSort.optional(),
    /** Max rows. Absent means unlimited. Must be a positive int. */
    limit: z.number().int().positive().optional(),
    /** Rows to skip. Requires `limit`. Must be a non-negative int. */
    offset: z.number().int().nonnegative().optional(),
  }),
  output: z.object({
    items: z.array(Item),
    projects: z.array(ProjectSummary),
    /** Workspaces tagged on items of the requested kind, archived ones included. */
    workspaces: z.array(WorkspaceSummary),
    /** Tags of the listed items that are no longer active on the host. */
    archived: z.object({ projects: z.array(z.string()), workspaces: z.array(z.string()) }),
    /**
     * The host directory could not be read, so `archived` and every `archived`
     * flag in this response are INCOMPLETE rather than empty: nothing is known
     * to be archived, which is not the same as everything being active. Writes
     * never set this — they fail loudly instead of guessing.
     *
     * Optional, NOT defaulted, because the client validates every reply
     * (`contract.output.parseAsync`, @getpaseo/plugin rpc.js) and the plugin is
     * deployed per-checkout: a required field means a new client talking to an
     * un-deployed server throws on EVERY items.list — a broken list rather than
     * a missing badge. Absent means "no degradation reported"; treat it as
     * healthy, and let the server speak up when it cannot read the host.
     */
    hostDegraded: z.boolean().optional(),
  }),
});

export const saveNote = defineRpc({
  name: "items.save",
  input: z.object({
    id: z.string().optional(),
    kind: z.enum(["note", "scratch"]),
    title: z.string().nullable().optional(),
    body: z.string(),
    /** On create: tag this workspace and its project. */
    workspaceId: z.string().optional(),
    /** On create: tag only this workspace's project. */
    projectOfWorkspace: z.string().optional(),
  }),
  output: z.object({ item: Item }),
});
// Write-RPC split (deliberate, not a gap): `items.save` owns CONTENT — create,
// or full title/body/kind edit by id (the editor always holds the body, so
// resending it is cheap). `items.update` owns FLAGS — pin and scratch→note
// promotion without touching content. Do not merge them: autosave diffing in
// the editor relies on save being idempotent full-content, and flag toggles
// must never risk rewriting a body.

/**
 * Sets a note's tags. A workspace must belong to the project; with only a
 * workspace, the project follows it. Agents' tags come from the agent itself.
 */
export const tagItem = defineRpc({
  name: "items.tag",
  input: z.object({
    id: z.string(),
    projectKey: z.string().nullable(),
    workspaceId: z.string().nullable(),
  }),
  output: z.object({ item: Item }),
});

export const TagProject = z.object({ key: z.string(), label: z.string() });
export type TagProject = z.infer<typeof TagProject>;

export const TagWorkspace = z.object({ id: z.string(), label: z.string(), projectKey: z.string() });
export type TagWorkspace = z.infer<typeof TagWorkspace>;

/** Active projects and workspaces that can be picked as tags. */
export const tagOptions = defineRpc({
  name: "tags.options",
  input: z.object({}),
  output: z.object({ projects: z.array(TagProject), workspaces: z.array(TagWorkspace) }),
});

export const updateItem = defineRpc({
  name: "items.update",
  input: z.object({
    id: z.string(),
    pinned: z.boolean().optional(),
    /** Only `note` is accepted: promotes a scratch entry. */
    kind: z.literal("note").optional(),
  }),
  output: z.object({ item: Item }),
});
// See the split note on `saveNote` above: flags here never touch title/body.

export const deleteItem = defineRpc({
  name: "items.delete",
  input: z.object({ id: z.string() }),
  output: z.object({}),
});

export const starAgent = defineRpc({
  name: "agents.star",
  /** Tags follow the agent's own workspace and project. */
  input: z.object({ agentId: z.string() }),
  output: z.object({ item: Item, created: z.boolean() }),
});

export const AgentCandidate = z.object({
  id: z.string(),
  title: z.string().nullable(),
  provider: z.string(),
});
export type AgentCandidate = z.infer<typeof AgentCandidate>;

export const agentCandidates = defineRpc({
  name: "agents.candidates",
  input: z.object({ workspaceId: z.string() }),
  output: z.object({ agents: z.array(AgentCandidate) }),
});

/** Live host status; `attention` is a pending permission or an unseen finish / error. */
export const AgentLive = z.object({
  status: z.string(),
  attention: z.enum(["permission", "finished", "error"]).nullable(),
  permissions: z.number().optional(),
});
export type AgentLive = z.infer<typeof AgentLive>;

export const agentStates = defineRpc({
  name: "agents.states",
  input: z.object({ agentIds: z.array(z.string()) }),
  output: z.object({
    states: z.record(z.string(), AgentState),
    /** Only agents the host still knows. */
    live: z.record(z.string(), AgentLive).optional(),
    /**
     * Why a lookup failed, per agent id. Present only when something went wrong
     * reading the host, so `states[id] === "unknown"` can be explained in a
     * tooltip instead of guessed at.
     */
    errors: z.record(z.string(), z.string()).optional(),
    /** A starred agent was renamed on the host and the stored title updated; the list is stale. */
    titlesChanged: z.boolean().optional(),
  }),
});

/**
 * Latest user prompt and agent reply, batched.
 *
 * Batched rather than per-agent to match {@link agentStates}: the inbox polls
 * every starred agent on a timer, and one round trip per agent is what made this
 * worth moving server-side in the first place. Keyed by agent id, so a caller
 * can ask about a subset without losing the rest.
 *
 * `errors` is per agent for the same reason `agentStates` has one: a host that
 * cannot answer for one agent says nothing about the others.
 */
export const agentLastExchange = defineRpc({
  name: "agents.last-exchange",
  input: z.object({ agentIds: z.array(z.string()) }),
  output: z.object({
    /** Absent for agents the host could not answer for; see `errors`. */
    exchanges: z.record(z.string(), LastExchangeSchema),
    errors: z.record(z.string(), z.string()).optional(),
  }),
});

export const unarchiveAgent = defineRpc({
  name: "agents.unarchive",
  input: z.object({ agentId: z.string() }),
  output: z.object({ restoredWorkspace: z.boolean() }),
});
