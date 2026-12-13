# Inbox on Taskwarrior Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Vendor the inbox plugin (MIT v0.1.0) into `paseo-taskwarrior-dashboard` as an isolated subsystem with a fresh SQLite DB.

**Architecture:** Direct port (Approach 1): copy 25 inbox source files under new `client/inbox/`, `server/inbox/`, `shared/inbox-*` paths, point `InboxStore` at the Taskwarrior plugin-data dir, wire existing `registerHandlers`/button contributors alongside the 11 `tw.dashboard.*` handlers.

**Tech Stack:** TypeScript, React 19 + react-native, `@getpaseo/* 0.9.2`, `node:sqlite` (WAL), zod, `ws` (daemon socket), `node --test` for committed unit tests.

**Spec:** `docs/superpowers/specs/2026-10-01-inbox-on-taskwarrior-design.md`

## Global Constraints

- Paseo requirement becomes `>=0.9.0`; `@getpaseo/client` + `@getpaseo/plugin` become `0.9.2`.
- Daemon runtime must provide `node:sqlite` (verified present on node v25.7.0 here).
- Fresh DB at `~/.paseo/plugin-data/paseo-taskwarrior-dashboard/inbox.db`; no migration from `.../inbox/inbox.db`.
- Reuse inbox IDs verbatim: surface `inbox`, panel `workspace-inbox`, commands `open`/`star-agent`/`quick-note`, slash `/inbox`.
- Inbox RPC names verbatim (`items.*`, `agents.*`, `tags.options`); `tw.dashboard.*` handlers untouched.
- MIT attribution for vendored inbox code kept (LICENSE notice).
- Existing Taskwarrior tabs/RPCs keep working unchanged (YAGNI: no unified model, no coexistence handling, no migration).

## Review Focus

- Starring an already-starred agent returns the existing item unchanged (idempotent by `agent_id` unique index) — pinned by store test in Task 3.
- Tagging a note with an archived workspace throws instead of writing — pinned by `resolveTags`/handlers test in Task 4.
- Saving a note with whitespace-only title+body throws and boot janitor deletes such rows — pinned by store test in Task 3.
- Pinned-first ordering holds under every sort (`updated`/`starred`/`created`/`name`) — pinned by store sort test in Task 3.
- `/inbox` with whitespace-only args stars the agent (trims to empty) instead of saving empty scratch — pinned by slash-command test in Task 2.

---

## File Structure

- Modify: `paseo-plugin.json` (requirement bump), `package.json` (0.9.2 + `ws`), `index.server.ts` (append inbox wiring), `index.client.tsx` (append inbox removers), `LICENSE` (MIT attribution line).
- Create: `shared/inbox-contracts.ts`, `shared/inbox-support/slash-command.ts`, `filter-settings.ts`, `item-title.ts`, `note.ts`, `project-key.ts`, `agent-status.ts`, `last-exchange.ts` (+ `shared/inbox-support/*.test.ts` for slash/note/project-key).
- Create: `server/inbox/store.ts` (+ `server/inbox/store.test.ts`), `server/inbox/tags.ts`, `project-key.ts`, `daemon.ts`, `agents.ts`, `directory.ts`, `handlers.ts` (+ `server/inbox/tags.test.ts`).
- Create: `client/inbox/` (9 files: `inbox-surface.tsx`, `workspace-panel.tsx`, `header-button.ts`, `selection.ts`, `use-inbox-filters.ts`, `panel-visibility.ts`, `agent-status.tsx`, `last-exchange.ts`, `web.ts`).
- No committed tests for daemon/socket UI paths (no harness in repo; covered by typecheck + manual reload in Task 6).

### Task 1: Platform bump to Paseo 0.9.2 + ws

**Files:**
- Modify: `paseo-plugin.json`, `package.json`

**Interfaces:**
- Consumes: nothing.
- Produces: `@getpaseo/* 0.9.2` types, `ws` runtime dep, `paseo >=0.9.0` floor for all later tasks.

- [ ] **Step 1: Bump manifests**
  Set `paseo-plugin.json` requirements to `>=0.9.0`; `package.json` `@getpaseo/client` → `0.9.2`, `@getpaseo/plugin` → `0.9.2`, add `ws ^8.18.3` deps + `@types/ws` devDeps.
- [ ] **Step 2: Install and typecheck**
  Run: `npm install && npm run typecheck`
  Expected: PASS with no errors (Taskwarrior code compiles against 0.9.2 untouched).
- [ ] **Step 3: Commit**
```bash
git add paseo-plugin.json package.json package-lock.json
git commit -m "chore: bump to Paseo >=0.9.0 with ws for inbox port"
```

### Task 2: Shared inbox contracts + pure helpers

**Files:**
- Create: `shared/inbox-contracts.ts` (from reference `shared/contracts.ts`), `shared/inbox-support/slash-command.ts`, `filter-settings.ts`, `item-title.ts`, `note.ts`, `project-key.ts`, `agent-status.ts`, `last-exchange.ts`
- Test: `shared/inbox-support/slash-command.test.ts`, `note.test.ts`, `project-key.test.ts`

**Interfaces:**
- Consumes: Task 1 types (`defineRpc`, `defineSettings`, zod).
- Produces: `parseInboxCommand(args: string) -> { text: string }`; `isEmptyNote(title, body) -> boolean`; `normalizeRemoteUrl`, `pathProject`, `remoteProject`, `ProjectRef`; `Item`, `ItemKind`, `ItemSort`, `listItems`, `saveNote`, `tagItem`, `tagOptions`, `updateItem`, `deleteItem`, `starAgent`, `agentCandidates`, `agentStates`, `unarchiveAgent`; `inboxFilterSettings`, `INBOX_FILTER_DEFAULTS`, `visibleInboxFilters`, `inboxListSort`.

- [ ] **Step 1: Write failing tests** (`node --test` with type stripping, no new deps)
```ts
// slash-command.test.ts
import test from "node:test"; import assert from "node:assert/strict";
import { parseInboxCommand } from "./slash-command.ts";
test("whitespace-only args trim to empty (stars agent)", () => { assert.equal(parseInboxCommand("   ").text, ""); });
test("scratch text preserved as typed", () => { assert.equal(parseInboxCommand("  buy milk ").text, "buy milk"); });
// note.test.ts
test("whitespace title+body is empty", () => { assert.equal(isEmptyNote("  ", " \n "), true); });
test("body text is not empty", () => { assert.equal(isEmptyNote(null, "x"), false); });
```
- [ ] **Step 2: Run tests, verify they fail**
  Run: `node --experimental-strip-types --test shared/inbox-support/*.test.ts`
  Expected: FAIL (`not defined` / `not found`) before files exist.
- [ ] **Step 3: Port the 8 shared files verbatim** (only path fix: contracts import becomes `../inbox-contracts.ts`; keep `PLUGIN_ID`-independent code as-is).
- [ ] **Step 4: Run tests + typecheck**
  Run: `node --experimental-strip-types --test shared/inbox-support/*.test.ts && npm run typecheck`
  Expected: all PASS.
- [ ] **Step 5: Commit**
```bash
git add shared/inbox-contracts.ts shared/inbox-support/
git commit -m "feat: vendor inbox shared contracts and helpers"
```

### Task 3: InboxStore with Taskwarrior data dir

**Files:**
- Create: `server/inbox/store.ts` (from reference `server/store.ts`; only change: default dir joins `paseo-taskwarrior-dashboard`, not `inbox`)
- Test: `server/inbox/store.test.ts` (temp dir via `node:os tmpdir`, `now` stub)

**Interfaces:**
- Consumes: Task 2 (`AgentSnapshot`, `ItemKind`, `ItemSort`, `ProjectRef`, `isEmptyNote`, `itemTitle`).
- Produces: `InboxStore` with `get/findByAgent/list/projects/workspaces/refreshLabels/refreshAgentTitles/createNote/updateNote/setTags/update/starAgent/delete/close`; `defaultDataDir() -> ~/.paseo/plugin-data/paseo-taskwarrior-dashboard`.

- [ ] **Step 1: Write failing store tests**
```ts
test("starAgent is idempotent on repeat star", () => { /* star twice, same id, created=false second time */ });
test("empty note throws and janitor deletes empties", () => { /* createNote({title:" ",body:"  "}) rejects; deleteEmptyNotes()>0 */ });
test("pinned-first under name sort", () => { /* pinned A→Z item sorts above unpinned */ });
test("workspace tag without project throws", () => { /* createNote({workspace, no project}) rejects */ });
```
- [ ] **Step 2: Run tests, verify they fail**
  Run: `node --experimental-strip-types --test server/inbox/store.test.ts`
  Expected: FAIL (module missing).
- [ ] **Step 3: Implement `InboxStore`** — port reference verbatim except data dir; keep schema, WAL, migrate, `SORT_KEY`/`sortItems`, unique `items_agent_id` index.
- [ ] **Step 4: Run tests + typecheck**
  Run: `node --experimental-strip-types --test server/inbox/store.test.ts && npm run typecheck`
  Expected: all PASS.
- [ ] **Step 5: Commit**
```bash
git add server/inbox/store.ts server/inbox/store.test.ts
git commit -m "feat: vendor InboxStore with isolated Taskwarrior data dir"
```

### Task 4: Server support modules + handlers + index.server wiring

**Files:**
- Create: `server/inbox/tags.ts`, `project-key.ts`, `daemon.ts`, `agents.ts`, `directory.ts`, `handlers.ts`
- Modify: `index.server.ts` (keep 11 `tw.dashboard.*` handles; add `registerSettings` + `registerHandlers` + dispose)
- Test: `server/inbox/tags.test.ts` (`resolveTags` archived/foreign-workspace cases)

**Interfaces:**
- Consumes: Tasks 2–3 (`InboxStore`, contracts, `ProjectRef`, `Tags`); `PaseoApi`, `DaemonClient` via `ws`.
- Produces: `registerHandlers(server, {store, resolveProject, daemon})`; `createProjectResolver() -> (cwd) => Promise<ProjectRef>`; `resolveTags(item, request, directory) -> Tags`; `createDaemonConnection() -> {get, close}`; `loadDirectory`, `lookupAgent`, `agentState`, `workspaceAgents`, `unarchiveAgent`.

- [ ] **Step 1: Write failing tags tests**
```ts
test("archived workspace pick throws", () => { assert.throws(() => resolveTags(item, {projectKey:null, workspaceId:"gone"}, dir)); });
test("workspace from another project throws", () => { /* workspaceProjectKey mismatch */ });
test("workspace-alone sets its project", () => { /* project follows workspace */ });
```
- [ ] **Step 2: Run tests, verify they fail**
  Run: `node --experimental-strip-types --test server/inbox/tags.test.ts`
  Expected: FAIL (module missing).
- [ ] **Step 3: Port the 5 support modules verbatim** (import paths retargeted to `../shared/inbox-contracts.ts`, `../shared/inbox-support/*`, `./store.ts`).
- [ ] **Step 4: Port `handlers.ts` verbatim** (retargeted imports only; keep `tryDirectory` null-tolerant archived logic, `starAgent` idempotent early-return, daemon unarchive).
- [ ] **Step 5: Wire `index.server.ts`** — construct `new InboxStore()` (no dir arg → Taskwarrior default), `createDaemonConnection()`, `registerHandlers`; dispose closes daemon then store; keep the existing `console.log` line updated to mention inbox.
- [ ] **Step 6: Run tests + typecheck**
  Run: `node --experimental-strip-types --test server/inbox/tags.test.ts && npm run typecheck`
  Expected: all PASS.
- [ ] **Step 7: Commit**
```bash
git add server/inbox/ index.server.ts
git commit -m "feat: vendor inbox handlers and wire inbox RPCs alongside tw.dashboard"
```

### Task 5: Client port + index.client wiring

**Files:**
- Create: `client/inbox/inbox-surface.tsx`, `workspace-panel.tsx`, `header-button.ts`, `selection.ts`, `use-inbox-filters.ts`, `panel-visibility.ts`, `agent-status.tsx`, `last-exchange.ts`, `web.ts`
- Modify: `index.client.tsx` (append inbox surface/panel/commands/slash/header-buttons to remover list; keep all `tw-dashboard` registrations)

**Interfaces:**
- Consumes: Task 2 contracts (`saveNote`, `starAgent`, `parseInboxCommand`); Task 4 RPCs at runtime; existing `tw-dashboard` surface untouched.
- Produces: `InboxSurface`, `WorkspaceInboxPanel`, `contributeHeaderButtons(client)`, `requestDraft/requestSelection/notifyItemsChanged` mounted in Taskwarrior plugin.

- [ ] **Step 1: Port the 9 client files verbatim** (import paths retargeted to `../shared/inbox-contracts.ts`, `../shared/inbox-support/*`; no logic changes).
- [ ] **Step 2: Wire `index.client.tsx`** — add `SURFACE="inbox"` sidebar/panel/commands/slash/header-buttons exactly as reference; merge into existing `removers` array.
- [ ] **Step 3: Typecheck**
  Run: `npm run typecheck`
  Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add client/inbox/ index.client.tsx
git commit -m "feat: vendor inbox client and register inbox surfaces"
```

### Task 6: End-to-end verification (no code)

- [ ] **Step 1: Fresh install + reload**
  Run: `npm install && npm run typecheck && paseo plugin install "$PWD" && paseo plugin ls | grep taskwarrior && paseo plugin logs paseo-taskwarrior-dashboard`
  Expected: typecheck PASS; `paseo-taskwarrior-dashboard: running`; logs show server ready with inbox; fresh `~/.paseo/plugin-data/paseo-taskwarrior-dashboard/inbox.db` created.
- [ ] **Step 2: Inbox parity check** — open Inbox surface (sidebar + ⌘K `Inbox`), star an agent (⌘K + `/inbox` empty), `/inbox hello` scratch, `+ Note`, tag taps, pin, all four sorts, workspace Explorer panel + header button, unarchive flow.
  Expected: all work against the fresh DB; no `inbox` plugin installed.
- [ ] **Step 3: Taskwarrior regression** — Tasks board/list, search/chips, add/done, stats, ports/network/measure/health tabs.
  Expected: unchanged behavior.

## Self-Review

- Spec coverage: §3 layout→Tasks 2–5; §3 platform bump→Task 1; §3 data isolation→Task 3; §3 RPC/ID reuse→Tasks 4–5; §4 store→Task 3; §4 handlers→Task 4; §4 client/commands→Task 5; §5 flows→Tasks 4–5 + verified in Task 6; §6 errors→Tasks 3–4 tests + Task 6; §7 testing/rollout→Tasks 1–6 steps; §8 license→Task 4/5 commit includes LICENSE attribution (do not forget the line).
- Step scan: each step names one action with a checkable outcome; no step asks for two deliverables.
- Type consistency: names shared across tasks (`InboxStore`, `registerHandlers`, `resolveTags`, `parseInboxCommand`, `isEmptyNote`, `inboxFilterSettings`, RPC consts) match the reference signatures already read; retargeted imports verified during Tasks 2–5 typechecks.
- Proportion: plan is shorter than the spec; bodies live in the reference files, the plan carries only paths, signatures, and assertions.
