# Inbox on Taskwarrior — design spec

Date: 2026-10-01
Status: approved in chat (architecture + full design), pending written-spec review
Target repo: `paseo-taskwarrior-dashboard` (currently v0.6.0, Paseo `>=0.8.0`, `@getpaseo/* 0.8.0`)
Reference: `/home/x/audit-project/inbox-rebuild/` — full copy of published `@koinzhang/paseo-plugin-inbox` v0.1.0 (MIT), source `https://github.com/koinzhang/paseo-plugins`, directory `inbox` (32 files + REBUILD.md)

## 1. Intent

Embed full inbox parity (starred agents, per-project notes, scratch capture, project/workspace tags, sorting, pinning, workspace panel, header buttons, Command Center items, `/inbox` slash command) directly into the Taskwarrior dashboard plugin as a standalone subsystem, with no runtime dependency on the `inbox` plugin.

Agreed constraints (from brainstorming):
- Full parity ("all the same"), not a subset or a link to the separate plugin.
- Fresh isolated SQLite DB under the Taskwarrior plugin-data dir. No migration from `~/.paseo/plugin-data/inbox/inbox.db`. Existing inbox data is not carried over (operator has a backup).
- Bump Taskwarrior plugin to Paseo `>=0.9.0` with `@getpaseo/* 0.9.2` and daemon `node:sqlite`. Operator confirmed daemon already on latest.
- Reuse exact inbox IDs (surface `inbox`, panel `workspace-inbox`, commands `open` / `star-agent` / `quick-note`, slash `/inbox`) because the standalone inbox plugin has been removed; no coexistence handling.
- Existing Taskwarrior behavior (Tasks board/list, stats, ports/network/measure/health, `tw.dashboard.*` RPCs) keeps working unchanged.

Success: `npm run typecheck` passes on 0.9.2; inbox store/contracts tests pass against a temp dir; `paseo plugin reload paseo-taskwarrior-dashboard` shows running; Taskwarrior tabs unchanged; Inbox surface + workspace panel + commands + slash all work against the fresh DB with no `inbox` plugin installed.

## 2. Approaches considered

1. **Direct port, isolated store (selected).** Vendor the 25 inbox source files into the Taskwarrior plugin, point `InboxStore` at the Taskwarrior plugin-data dir, wire existing `registerHandlers` / header-button contributor alongside current `tw.dashboard.*` handlers. Exact parity, no runtime dep, smallest interface risk. Cost is vendored code to own.
2. **npm/vendor dependency, re-export.** Depend on `@koinzhang/paseo-plugin-inbox` and call its `contribute(client/server)` with a data-dir override. Rejected: violates "without the inbox plugin", adds version lock, and the override hook does not exist upstream.
3. **Unified task+inbox model.** Merge Taskwarrior tasks and inbox items into one list/store. Rejected: restructures both subsystems and changes depended-on interfaces; fails YAGNI for "all the same, just embedded".

## 3. Architecture

Side-by-side subsystems in one plugin. Taskwarrior files stay in place except for wiring and the platform bump:

- Keep: `index.client.tsx` (`tw-dashboard` surface/sidebar/panel/command), `index.server.ts` (11× `tw.dashboard.*` handlers), `client/main.tsx`, `server/tw.server.ts`, `shared/contracts.shared.ts`.
- Add vendored inbox code (25 files, MIT attribution kept in LICENSE/notice):
  - `shared/inbox-contracts.ts` — from `shared/contracts.ts` (Item, ItemKind `agent|note|scratch`, AgentSnapshot, ProjectSummary/WorkspaceSummary, ItemSort `starred|created|updated|name`, AgentState, RPCs `items.list`, `items.save`, `items.tag`, `tags.options`, `items.update`, `items.delete`, `agents.star`, `agents.candidates`, `agents.states`, `agents.unarchive`).
  - `shared/inbox-support/` — from `shared/`: `slash-command.ts` (`parseInboxCommand`: empty trims to star-agent, otherwise scratch text, no options), `filter-settings.ts` (`inboxFilterSettings` id `list-filters`, host scope, version 2, kind/projectKey/workspaceId/panelKind/sort), `item-title.ts`, `note.ts` (`isEmptyNote`), `project-key.ts`, `agent-status.ts`, `last-exchange.ts`.
  - `server/inbox/` — from `server/`: `store.ts` (`InboxStore`), `handlers.ts` (`registerHandlers`), `daemon.ts`, `project-key.ts`, `tags.ts` (`resolveTags`), `agents.ts` (`lookupAgent`, `agentState`, `unarchiveAgent`, `workspaceAgents`), `directory.ts`.
  - `client/inbox/` — from `client/`: `inbox-surface.tsx`, `workspace-panel.tsx`, `header-button.ts` (`contributeHeaderButtons`), `selection.ts` (`requestSelection`, `requestDraft`, `takeSelection`, `notifyItemsChanged`), `use-inbox-filters.ts`, `panel-visibility.ts`, `agent-status.tsx`, `last-exchange.ts`, `web.ts`.
- Platform bump: `paseo-plugin.json` requirement to `>=0.9.0`; `package.json` `@getpaseo/client` + `@getpaseo/plugin` to `0.9.2`; add `ws ^8.18.3` runtime dep and `@types/ws` dev dep (inbox daemon connection needs it); keep React 19, react-native 0.81.5, zod, TanStack Query.
- Data isolation: same `items` table schema (`id, kind CHECK(agent,note,scratch), title, body DEFAULT '', project_key/label, agent_id + agent_snapshot JSON, workspace_id/label, pinned DEFAULT 0, created_at, updated_at`; indexes `items_agent_id UNIQUE WHERE agent_id NOT NULL`, `items_project`, `items_updated`, `items_workspace`; `PRAGMA journal_mode = WAL`; migrate adds `workspace_id`/`workspace_label` when missing; boot janitor `deleteEmptyNotes`). Change only the data dir: replace `PLUGIN_ID = "inbox"` root with the Taskwarrior plugin id so the fresh file is `~/.paseo/plugin-data/paseo-taskwarrior-dashboard/inbox.db`.
- RPC coexistence: inbox RPC names kept verbatim (10 RPCs). Verified disjoint from Taskwarrior names: `items.*`, `agents.*`, `tags.options` vs `tw.dashboard.tasks.list`, `tw.dashboard.board.get`, `tw.dashboard.tasks.done/add/update`, `tw.dashboard.stats.get`, `tw.dashboard.get`, `tw.dashboard.ports`, `tw.dashboard.network`, `tw.dashboard.measure`, `tw.dashboard.health`.
- Client IDs reused verbatim: surface `inbox`, sidebar `inbox`, workspace panel `workspace-inbox` (explorer location), command-center `open` (global), `star-agent` (agent context), `quick-note` (workspace context), slash `/inbox` (agent context), header button `workspace-inbox` per workspace. Multi-host switching stays platform-provided (no inbox-client host-picker file exists in the reference); nothing extra to port for it.

## 4. Components

- **Store (`server/inbox/store.ts`).** Constructor `(dir, now)` creates dir, opens `DatabaseSync(join(dir, "inbox.db")))`, runs schema + migrate + workspace index. Methods: `get`, `findByAgent`, `list(filter)` (kind/projectKey/workspaceId/inboxOf/query/sort; SQL `WHERE` + `ORDER BY pinned DESC, updated_at DESC, id`, then in-memory `sortItems` for `starred|created|name`, pinned-first, stable), `projects(kind?)`, `workspaces(kind?)`, `refreshLabels`, `refreshAgentTitles` (returns titlesChanged), `createNote` (rejects empty, rejects workspace-without-project), `updateNote` (rejects agent body edit), `setTags` (rejects agent tags, rejects workspace-without-project), `update` (pin + scratch→note promotion only), `starAgent` (idempotent by `agent_id` unique index; repeat returns existing unchanged), `delete`.
- **Handlers (`server/inbox/handlers.ts`).** `items.list` refreshes labels from directory (best-effort `tryDirectory`, logs and treats nothing as archived on failure), expands `inboxOf` workspace to `{workspaceId, projectKey}`, returns items + project/workspace summaries + archived sets. `items.save` creates or updates; on create resolves `workspaceId ?? projectOfWorkspace` via directory, throws when a workspace tag is archived. `items.tag` loads item, resolves via `resolveTags` (workspace must belong to project; workspace-alone sets its project), writes via `setTags`. `tags.options` returns active projects/workspaces. `items.update` / `items.delete` delegate. `agents.star` returns existing when already starred, else `lookupAgent` + workspace/project resolve + `store.starAgent`. `agents.candidates` lists unstarred workspace agents. `agents.states` refreshes titles and returns states + live (permission/finished/error) + `titlesChanged`. `agents.unarchive` delegates to daemon (restores workspace first when needed).
- **Client surface (`client/inbox/inbox-surface.tsx`).** Global Inbox page: kind tabs, search, project/workspace chips (Agents tab only, tap to narrow, tap again to clear, persisted across tab switches via settings), sort cycle button (`updated` default, `starred`, `created`, `name`), `+ Note` button, drag divider resize, pinned-first list, item detail (title/body autosave, tag tap-to-change with project/workspace constraint, promote scratch→note, pin, delete, agent live state + unarchive).
- **Workspace panel (`workspace-panel.tsx` + `header-button.ts`).** Explorer `workspace-inbox` panel shows `inboxOf` view (workspace tag OR project-only tag). Note added in panel is tagged with that workspace. Header Inbox button per workspace opens the panel and hides while the panel is mounted (presence subscription + 15s poll fallback). Note + add-agent buttons sit right of search.
- **Commands/slash/selection.** `star-agent` command and `/inbox` (no text) star the current agent then `requestSelection` + open `inbox`. `quick-note` and `+ Note` call `requestDraft({projectOfWorkspace})` + open `inbox`. `/inbox <text>` saves scratch with current project tag and calls `notifyItemsChanged` without opening anything.
- **Wiring.** `index.client.tsx` keeps all `tw-dashboard` registrations and appends the inbox removers (surface, sidebar, panel, 3 commands, slash, header buttons) into one remover list. `index.server.ts` keeps all 11 `server.handle(tw.*)` calls and adds `server.registerSettings(inboxFilterSettings)` + `registerHandlers(server, {store (dir override), resolveProject, daemon})`; dispose closes daemon then store. Taskwarrior 5s `dashCache` and `TASK_BIN` discovery are untouched.

## 5. Data flow

- Star agent: agent-context command or `/inbox` empty → `rpc(agents.star, {agentId})` → `lookupAgent` → workspace/project resolve → `starAgent` → open `inbox` surface with selection.
- Scratch: `/inbox <text>` → `rpc(items.save, {kind: "scratch", body, projectOfWorkspace})` → directory resolve → `createNote` → `notifyItemsChanged` → mounted lists refetch.
- Note: draft → `items.save` (create with `workspaceId` or `projectOfWorkspace`, or update by id) → autosave; boot janitor drops title-less/body-less notes.
- List: `items.list` with kind/query/workspaceId/inboxOf/sort → filtered SQL + pinned-first sort → UI chips; archived projects/workspaces struck through from live directory diff.
- Tags: `tags.options` → picker → `items.tag` → `resolveTags` constraint → `setTags`.
- Agent liveness: `agents.states(agentIds)` → states + live attention + title refresh; `agents.unarchive(agentId)` → daemon restore.

## 6. Error handling

Ported verbatim from the reference: unreadable host directory never marks tags archived (console error only); archived-workspace note creation throws; missing item throws `Inbox item <id> not found`; agent body edit throws; agent tag edit throws; workspace-without-project throws at create and tag time; empty note throws; scratch→note promotion rejects non-scratch; `starAgent` throws `Agent not found on this host`; missing `node:sqlite` throws at store construction; RPC failures surface via `useRpc` error states; workspace pagination guards against incomplete pages (200/page, 99-page cap). No secrets are involved in inbox paths; Taskwarrior sync secret handling is unchanged and untouched.

## 7. Testing and rollout

- `npm install`, `npm run typecheck` (`tsc --noEmit`) on `@getpaseo/* 0.9.2` must pass.
- Port the inbox `node --test` suites to the new paths (store CRUD, list filters, pinned-first sorting across all four sorts, tag constraints, empty-note guard, slash parse, filter-settings helpers) running against a temp dir; no migration tests (fresh DB by decision).
- Manual: `paseo plugin install "$PWD"` (or reload), `paseo plugin ls` shows `paseo-taskwarrior-dashboard: running`, `paseo plugin logs` clean; Taskwarrior tabs (Tasks/Sync/ports/network/measure/health) unchanged; Inbox page/panel/commands/slash verified; fresh `~/.paseo/plugin-data/paseo-taskwarrior-dashboard/inbox.db` created; no `inbox` plugin installed.
- Rollout: single commit for the port plus this spec; operator holds a backup and has already removed the standalone inbox plugin, so no phased coexistence.
- Explicitly out of scope (YAGNI): data migration from old `inbox.db`, side-by-side coexistence, unified task+inbox model, UI restyle beyond path renames, new sorts/filters.

## 8. License

Inbox source is MIT (`@koinzhang/paseo-plugin-inbox`). Keep its LICENSE attribution when vendoring; the port stays within the Taskwarrior plugin repo as vendored MIT code.
