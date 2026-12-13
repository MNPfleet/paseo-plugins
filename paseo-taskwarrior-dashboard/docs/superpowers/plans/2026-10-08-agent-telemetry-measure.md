# Agent Telemetry Measure Tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Measure tab's Taskwarrior A/B project comparison with a dashboard showing every Paseo agent's cumulative tokens, context pressure, and status, in an all-workspaces view and a 6-department protocol view.

**Architecture:** A new `tw.dashboard.agents` RPC is served from `server/agents.ts`, which reuses the existing `createDaemonConnection()` to call the daemon's `fetchAgents` and map `lastUsage` into a flat telemetry shape. A SQLite `AgentSnapshotStore` records each poll for history. `AgentsView` replaces `MeasureView` in the client with a toggle between the two views. Masking happens server-side so no unmasked value reaches a phone.

**Tech Stack:** TypeScript, Node `node:test` runner via `tsx --test`, `node:sqlite` (`DatabaseSync`), zod contracts, Paseo plugin SDK (`@getpaseo/client` 0.9.2), React Native primitives.

**Spec:** `docs/superpowers/specs/2026-10-08-agent-telemetry-measure-design.md`

## Global Constraints

- Branch is `taskwarrior-restore`. Commit every task; never force-push.
- Tests run with `npm test` (see Task 0); typecheck with `npm run typecheck`.
- `tsx` is currently neither a devDependency nor a `test` script, so every `npx tsx` invocation silently downloads an unpinned tool. Task 0 fixes this before any test runs.
- Test files import with explicit `.ts` extensions, matching `server/inbox/store.test.ts`.
- `Taskwarrior` is excluded from this dashboard. Do not import task data anywhere.
- zod strips undeclared output fields. Every field in the RPC output schema MUST be declared, or it silently vanishes at runtime.
- `totalCostUsd` is `0` for every agent on this machine (all free models). Display cost only when non-zero; tokens are the primary metric.
- Context percentage is always relative to that agent's own `contextWindowMaxTokens`. Never compare raw token counts across agents as if they shared one budget.
- Agents with `status: "closed"` or empty `lastUsage` render "no data", never `0`. `hasUsage: false` is the discriminator; `inputTokens` alone cannot express this.
- Masking is server-side and mandatory: provider/model reduced to provider only, home paths collapsed to `~`.
- Optional sources (`progress-tracker.md`, `decision-log.json`, `lane.log`) show when present and are skipped silently when absent. Never hard-fail on them.
- Tool-call counting is explicitly OUT of scope for this plan.
- Preserve `MeasureView` and `getMeasure` in git history; do not delete `handleGetMeasure` from `server/tw.server.ts` in this plan (the client stops rendering it, but the RPC stays registered so an older client build does not break).

## Review Focus

These are inputs and conditions the spec implies but no happy-path task tests. Each has a test pinned to the task that owns the code.

1. **Closed agent with empty `lastUsage`** — a finished agent must show "no data", not `0` tokens or a 0% bar. It reads as "spent nothing" otherwise, which is a lie.
2. **`contextWindowMaxTokens: 0` or missing** — a division by zero yields `NaN`, which renders as a blank or literal "NaN%" on the phone. Percentage must be `null`.
3. **Daemon unreachable** — the dashboard must show the last cached snapshot marked stale. An empty list here reads as "all your agents vanished", which is alarming and wrong.
4. **Two agents with different context windows** — 171,579/1,048,576 (16%) and 101,203/200,000 (51%) are both healthy, but a shared-scale bar would render the first as nearly full. Bars must scale per-agent.
5. **Full model id and absolute home path in the payload** — `opencode/opencode/mimo-v2.6-flash-free` and `/home/x/2BFD-AF42-command` must never appear in the response, since the response goes to a phone.

---

## File Structure

**New files:**
- `server/agents.ts` — daemon fetch, mapping of `lastUsage` to the flat telemetry shape, masking, protocol grouping. No storage, no rendering.
- `server/agents.ts.test.ts` — mapper, masking, and protocol-grouping tests.
- `server/agents-store.ts` — `AgentSnapshotStore`: SQLite schema, insert, and retention pruning.
- `server/agents-store.test.ts` — store tests against a temp dir.
- `client/agents-view.tsx` — `AgentsView`: both views, context bars, token formatting.

**Modified files:**
- `shared/contracts.shared.ts` — add `getAgents` RPC with the full output schema.
- `index.server.ts` — import and register `getAgents`.
- `client/main.tsx` — swap `MeasureView` for `AgentsView` in both render sites.

**Deliberately unchanged:** `server/tw.server.ts` (`handleGetMeasure` stays), `server/inbox/*` (reused, not modified).

---

### Task 0: Pin the test runner

Every later task assumes `npm test` exists. It does not — `package.json` has only `typecheck`, and `tsx` is not a devDependency, so `npx tsx` downloads an unpinned tool on every run.

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Add the devDependency and the script**

Add to `devDependencies`: `"tsx": "^4.23.15"`. Add to `scripts`:

```json
"test": "tsx --test 'server/**/*.test.ts' 'client/**/*.test.ts' 'shared/**/*.test.ts'"
```

The glob must recurse — all five pre-existing tests sit in subdirectories, so `server/*.test.ts` matches nothing.

- [ ] **Step 2: Install and verify the runner works against existing tests**

Run: `npm install && npm test`
Expected: the five pre-existing tests pass, before any new code exists.

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: pin tsx and add a recursive test script"
```

---

### Task 1: Telemetry mapper and masking

The mapping from raw daemon agent entries to the client-facing shape, with masking. This is the highest-risk logic (closed agents, zero context window, leakage) so it lands first and gets the most tests.

**Files:**
- Create: `shared/agent-protocol.ts` — department names, shared by server and client
- Create: `server/agents.ts`
- Test: `server/agents.ts.test.ts`

**Interfaces:**
- Consumes: `createDaemonConnection()` from `server/inbox/daemon.ts`, whose `.get()` resolves a `DaemonClient` exposing `fetchAgents({ page: { limit, cursor? } })` returning `{ entries: [{ agent }], pageInfo: { hasMore, nextCursor } }`.
- Produces:
  - `shared/agent-protocol.ts`: `export const PROTOCOL_DEPARTMENTS: readonly string[]` and `export const PROTOCOL_OTHER = "other"`.
  - `mapAgent(raw: RawAgent): AgentTelemetry`
  - `maskProvider(provider: string | null | undefined): string`
  - `maskModel(model: string | null | undefined, provider: string): string`
  - `maskPath(cwd: string | null | undefined): string`
  - `protocolGroup(title: string, provider: string): string`
  - `export interface AgentTelemetry { id: string; title: string; provider: string; model: string; status: string; attention: string | null; workspaceId: string | null; workspaceName: string; cwd: string; inputTokens: number; cachedInputTokens: number; outputTokens: number; totalCostUsd: number; contextUsed: number; contextMax: number; contextPercent: number | null; hasUsage: boolean }`

**Why `shared/` for the department constant:** the React client needs it to render the protocol groups. Defining it in `server/agents.ts` would make the client import a server module that pulls in `ws` and `@getpaseo/client/internal/daemon-client` — the first server→client import in this repo, and a bundling failure. `shared/agent-protocol.ts` has no imports at all.

**Why `hasUsage` exists:** without it, a closed agent with empty `lastUsage` is indistinguishable from one that genuinely spent zero tokens, and the UI renders a literal "0" for it. `hasUsage: false` is what lets the client say "no data" instead. This is Review Focus item 1.

- [ ] **Step 1: Write the failing tests**

Create `server/agents.ts.test.ts`:

```ts
import test from "node:test";
import assert from "node:assert/strict";
import { mapAgent, maskProvider, maskModel, maskPath, protocolGroup } from "./agents.ts";
import { PROTOCOL_DEPARTMENTS, PROTOCOL_OTHER } from "../shared/agent-protocol.ts";

const raw = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  title: "CEO (command)",
  provider: "opencode/opencode/mimo-v2.6-flash-free",
  model: "opencode/opencode/mimo-v2.6-flash-free",
  status: "running",
  workspaceId: "w1",
  cwd: "/home/x/2BFD-AF42-command",
  lastUsage: { inputTokens: 1383822, outputTokens: 20811, cachedInputTokens: 5, totalCostUsd: 0, contextWindowUsedTokens: 172632, contextWindowMaxTokens: 1048576 },
  ...over,
});

test("maps cumulative tokens from lastUsage", () => {
  const m = mapAgent(raw());
  assert.equal(m.inputTokens, 1383822);
  assert.equal(m.outputTokens, 20811);
});

test("closed agent is flagged no-data rather than zero usage", () => {
  const m = mapAgent(raw({ status: "closed", lastUsage: {} }));
  assert.equal(m.hasUsage, false);
  assert.equal(m.contextPercent, null);
});

test("an agent with real usage is flagged as having usage", () => {
  assert.equal(mapAgent(raw()).hasUsage, true);
});

test("null title and model from the daemon are coerced, never passed through", () => {
  const m = mapAgent(raw({ title: null, model: null }));
  assert.equal(m.title, "untitled");
  assert.equal(m.model, "");
});

test("zero context window yields null percent instead of NaN", () => {
  const m = mapAgent(raw({ lastUsage: { inputTokens: 5, contextWindowUsedTokens: 0, contextWindowMaxTokens: 0 } }));
  assert.equal(m.contextPercent, null);
  assert.ok(!Number.isNaN(m.contextPercent as unknown as number));
});

test("context percent is relative to this agent's own window", () => {
  const big = mapAgent(raw({ lastUsage: { contextWindowUsedTokens: 171579, contextWindowMaxTokens: 1048576 } }));
  const small = mapAgent(raw({ id: "a2", lastUsage: { contextWindowUsedTokens: 101203, contextWindowMaxTokens: 200000 } }));
  assert.equal(big.contextPercent, 16);
  assert.equal(small.contextPercent, 51);
});

test("maskProvider reduces a full model path to the provider only", () => {
  assert.equal(maskProvider("opencode/opencode/mimo-v2.6-flash-free"), "opencode");
  assert.equal(maskProvider(null), "");
});

test("maskPath collapses the home directory to ~", () => {
  assert.equal(maskPath("/home/x/2BFD-AF42-command"), "~/2BFD-AF42-command");
});

test("masked telemetry leaks neither a full model id nor an absolute home path", () => {
  const m = mapAgent(raw());
  const wire = JSON.stringify(m);
  assert.ok(!wire.includes("mimo-v2.6-flash-free"), wire);
  assert.ok(!wire.includes("/home/x"), wire);
});

test("maskModel never returns a full model id", () => {
  assert.equal(maskModel("opencode/opencode/mimo-v2.6-flash-free", "opencode"), "opencode");
  assert.equal(maskModel(null, "opencode"), "");
});

test("protocolGroup buckets a known dept and does not invent a bucket", () => {
  assert.ok(PROTOCOL_DEPARTMENTS.includes(protocolGroup("CEO (command)", "opencode")));
  assert.equal(protocolGroup("some unrelated thing", "opencode"), PROTOCOL_OTHER);
});

test("department list matches the agreed protocol count exactly", () => {
  assert.equal(PROTOCOL_DEPARTMENTS.length, AGREEED_DEPARTMENT_COUNT);
  assert.equal(new Set(PROTOCOL_DEPARTMENTS).size, AGREEED_DEPARTMENT_COUNT);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- server/agents.ts.test.ts`
Expected: FAIL — `Cannot find module './agents.ts'`

- [ ] **Step 3: Implement `shared/agent-protocol.ts` and `server/agents.ts`**

`shared/agent-protocol.ts` has no imports. Export `PROTOCOL_OTHER = "other"` and `PROTOCOL_DEPARTMENTS` as a readonly array.

**BLOCKED — confirm the department list with the human partner before writing this file.** The original chain was `Global Main → CEO → Coordinator → Junior → Quality → CEO`, which repeats CEO, and the follow-up answers ("protocol", "7") did not resolve it. Write the confirmed names into `PROTOCOL_DEPARTMENTS` and set `AGREEED_DEPARTMENT_COUNT` to their length in the test above. Guessing here silently misgroups agents.

`server/agents.ts`:

- `maskProvider` splits on `/`, returns the first segment.
- `maskModel(model, provider)` returns `""` for a null/empty model, else the provider family — never any part of the model id.
- `maskPath` replaces a leading `os.homedir()` with `~`; a path already starting `~` is returned unchanged.
- `workspaceName` derives from the masked cwd's last segment (`maskPath(raw.cwd).split("/").pop() ?? ""`), so `maskPath` covers it too. Set it to `""` when cwd is absent.
- `title` is `raw.title ?? "untitled"`. `model` is `maskModel(raw.model, maskProvider(raw.provider))`.
- `hasUsage` is `true` when `raw.lastUsage` is present and has at least one numeric token field. Empty `{}` gives `false`.
- `contextPercent` is `null` unless `contextMax > 0`, else `Math.round((used / max) * 100)`.
- `attention: string | null`, derived by copying the `liveAttention` logic from `server/inbox/agents.ts:14` — that function is **not exported**, so the ~7 lines are duplicated deliberately rather than shared.
- `protocolGroup` lowercases `title + " " + provider` and returns the first matching department, else `PROTOCOL_OTHER`. Match most-specific first so "Global Main" is not swallowed by a bare `main` rule.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- server/agents.ts.test.ts`
Expected: PASS, 8 tests

- [ ] **Step 5: Commit**

```bash
git add server/agents.ts server/agents.ts.test.ts
git commit -m "feat: agent telemetry mapper with masking and protocol grouping"
```

---

### Task 2: Snapshot store for history

The daemon exposes no historical usage, so this table is the only source of spend-over-time.

**Files:**
- Create: `server/agents-store.ts`
- Test: `server/agents-store.test.ts`

**Interfaces:**
- Consumes: `AgentTelemetry` from `server/agents.ts`.
- Produces:
  - `defaultAgentsDataDir(): string` — `join(homedir(), ".paseo", "plugin-data", "paseo-taskwarrior-dashboard", "agents")`
  - `export class AgentSnapshotStore { constructor(options?: { dir?: string; retentionDays?: number }); record(rows: AgentTelemetry[], at?: string): void; latest(): AgentTelemetry[]; recent(agentId: string, limit?: number): SnapshotRow[]; prune(cutoffIso: string): void; close(): void }`
  - `export interface SnapshotRow { agent_id: string; snapshot_at: string; input_tokens: number; output_tokens: number; context_used: number; context_max: number }`

**Why the table carries every scalar field:** the stale path in Task 4 must return rows that satisfy the full 18-field RPC schema. A snapshot holding only 6 columns cannot be rebuilt into a valid agent row, and `department` — which the protocol view needs — would be absent, so that view would break specifically when serving cached data. `latest()` therefore returns full `AgentTelemetry`-shaped rows.

**Note on `defaultAgentsDataDir`:** the inbox already exports `defaultDataDir()` resolving to `~/.paseo/plugin-data/paseo-taskwarrior-dashboard` (`server/inbox/store.ts:83`). Reuse that exact prefix and add an `agents` subdirectory, so both stores sit under one plugin directory. Do not re-derive the plugin id.

- [ ] **Step 1: Write the failing tests**

```ts
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentSnapshotStore, defaultAgentsDataDir } from "./agents-store.ts";

const row = (id: string, at: string) => ({
  id, title: "t", provider: "opencode", model: "", status: "idle", attention: null,
  workspaceId: null, workspaceName: "", cwd: "", inputTokens: 10, cachedInputTokens: 0,
  outputTokens: 2, totalCostUsd: 0, contextUsed: 5, contextMax: 100, contextPercent: 5,
  department: "CEO", hasUsage: true,
});

test("data dir sits under the plugin data dir", () => {
  assert.match(defaultAgentsDataDir(), /plugin-data.paseo-taskwarrior-dashboard.agents$/);
});

test("record then recent returns the row", () => {
  const store = new AgentSnapshotStore({ dir: mkdtempSync(join(tmpdir(), "tw-agents-")) });
  store.record([row("a1", "2026-10-08T10:00:00Z")], "2026-10-08T10:00:00Z");
  const got = store.recent("a1");
  assert.equal(got.length, 1);
  assert.equal(got[0].input_tokens, 10);
  store.close();
});

test("recent returns newest first and honours limit", () => {
  const store = new AgentSnapshotStore({ dir: mkdtempSync(join(tmpdir(), "tw-agents-")) });
  store.record([row("a1", "2026-10-08T10:00:00Z")], "2026-10-08T10:00:00Z");
  store.record([row("a1", "2026-10-08T11:00:00Z")], "2026-10-08T11:00:00Z");
  const got = store.recent("a1", 1);
  assert.equal(got.length, 1);
  assert.equal(got[0].snapshot_at, "2026-10-08T11:00:00Z");
  store.close();
});

test("prune drops rows older than retention", () => {
  const dir = mkdtempSync(join(tmpdir(), "tw-agents-"));
  const store = new AgentSnapshotStore({ dir, retentionDays: 1 });
  store.record([row("a1", "2026-10-01T00:00:00Z")], "2026-10-01T00:00:00Z");
  store.prune("2026-10-08T00:00:00Z");
  assert.equal(store.recent("a1").length, 0);
  store.close();
});

test("record prunes on write so the table cannot grow unbounded", () => {
  const store = new AgentSnapshotStore({ dir: mkdtempSync(join(tmpdir(), "tw-agents-")), retentionDays: 1 });
  store.record([row("a1")], "2026-10-01T00:00:00Z");
  store.record([row("a1")], "2026-10-08T00:00:00Z");
  assert.equal(store.recent("a1").length, 1);
  store.close();
});

test("latest returns a full agent row including department and hasUsage", () => {
  const store = new AgentSnapshotStore({ dir: mkdtempSync(join(tmpdir(), "tw-agents-")) });
  store.record([{ ...row("a1"), department: "CEO" }], "2026-10-08T10:00:00Z");
  const got = store.latest();
  assert.equal(got.length, 1);
  assert.equal(got[0].department, "CEO");
  assert.equal(got[0].contextPercent, 5);
  assert.equal(got[0].hasUsage, true);
  store.close();
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- server/agents-store.test.ts`
Expected: FAIL — `Cannot find module './agents-store.ts'`

- [ ] **Step 3: Implement `server/agents-store.ts`**

Follow `server/inbox/store.ts` exactly: `mkdirSync(dir, { recursive: true })`, `loadSqlite()` via `process.getBuiltinModule("node:sqlite")`, `PRAGMA journal_mode = WAL`, `DatabaseSync`. Default `retentionDays` to 30.

Table — every field needed to rebuild a schema-valid agent row:
```sql
CREATE TABLE IF NOT EXISTS agent_snapshots (
  agent_id TEXT NOT NULL,
  snapshot_at TEXT NOT NULL,
  title TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL,
  attention TEXT,
  workspace_id TEXT,
  workspace_name TEXT NOT NULL,
  cwd TEXT NOT NULL,
  input_tokens INTEGER NOT NULL,
  cached_input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  total_cost_usd REAL NOT NULL,
  context_used INTEGER NOT NULL,
  context_max INTEGER NOT NULL,
  department TEXT NOT NULL,
  has_usage INTEGER NOT NULL,
  PRIMARY KEY (agent_id, snapshot_at)
);
CREATE INDEX IF NOT EXISTS idx_agent_snapshots_agent ON agent_snapshots(agent_id, snapshot_at DESC);
```

`record` uses an upsert (`INSERT ... ON CONFLICT(agent_id, snapshot_at) DO UPDATE`) so a repeat poll at the same timestamp does not throw. `recent` orders `snapshot_at DESC` with `LIMIT ?`. `latest()` returns the newest row per agent as camelCase `AgentTelemetry` objects, recomputing `contextPercent` and `hasUsage` from the stored columns. `prune(cutoffIso)` deletes where `snapshot_at < ?`.

**Retention is wired, not dead:** `record()` calls `prune()` on every write using `retentionDays` (default 30, a new choice — `InboxStore` has no retention logic to copy). Without this the table grows unbounded, since nothing else prunes.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- server/agents-store.test.ts`
Expected: PASS, 4 tests

- [ ] **Step 5: Commit**

```bash
git add server/agents-store.ts server/agents-store.test.ts
git commit -m "feat: AgentSnapshotStore for per-agent usage history"
```

---

### Task 3: The RPC contract, with every field declared

**Files:**
- Modify: `shared/contracts.shared.ts` (append after `getSystemHealth`, ~line 265)
- Test: `server/agents-contract.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `export const getAgents: Rpc` named `tw.dashboard.agents`.

- [ ] **Step 1: Write the failing round-trip test**

The zod-stripping bug that hit `tw.dashboard.health` must not recur, so this test parses a full fixture and asserts nothing was dropped.

```ts
import test from "node:test";
import assert from "node:assert/strict";
import { getAgents } from "../shared/contracts.shared.ts";

test("every declared field survives the output schema", () => {
  const row = {
    id: "a1", title: "CEO (command)", provider: "opencode", model: "mimo",
    status: "running", attention: null, workspaceId: "w1", workspaceName: "2BFD-command",
    cwd: "~/x", inputTokens: 1, cachedInputTokens: 2, outputTokens: 3, totalCostUsd: 0,
    contextUsed: 4, contextMax: 5, contextPercent: 80, department: "CEO", hasUsage: true,
  };
  const parsed: any = (getAgents as any).output.parse({
    agents: [row],
    totals: { agents: 1, inputTokens: 1, outputTokens: 3, contextPercent: 80 },
    snapshotAt: "2026-10-08T10:00:00Z",
    stale: false,
    error: null,
  });
  assert.deepEqual(Object.keys(parsed.agents[0]).sort(), Object.keys(row).sort());
  assert.equal(parsed.agents[0].contextPercent, 80);
});

test("null contextPercent is allowed through the schema", () => {
  const parsed: any = (getAgents as any).output.parse({
    agents: [{ id: "a", title: "t", provider: "p", model: "", status: "closed", attention: null,
      workspaceId: null, workspaceName: "", cwd: "", inputTokens: 0, cachedInputTokens: 0,
      outputTokens: 0, totalCostUsd: 0, contextUsed: 0, contextMax: 0, contextPercent: null,
      department: "other", hasUsage: false }],
    totals: { agents: 1, inputTokens: 0, outputTokens: 0, contextPercent: null },
    snapshotAt: "2026-10-08T10:00:00Z",
    stale: true,
    error: "daemon down",
  });
  assert.equal(parsed.agents[0].contextPercent, null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- server/agents-contract.test.ts`
Expected: FAIL — `getAgents` is not exported

- [ ] **Step 3: Add `getAgents` to `shared/contracts.shared.ts`**

`input: z.object({ view: z.enum(["all", "protocol"]).default("all"), workspaceId: z.string().nullable().default(null) })`.

`output` declares exactly: `agents`, `totals`, `snapshotAt`, `stale`, `error`. Every agent field from Task 1's `AgentTelemetry` is required — no `.optional()` — including `department` and `hasUsage`.

`contextPercent` is `z.number().nullable()`. `hasUsage` is `z.boolean()`. `title`, `provider`, `model`, `status`, `workspaceName`, `cwd` are `z.string()` (already coerced in `mapAgent`, so non-null by construction). `attention` and `workspaceId` are nullable. `totals.contextPercent` is also nullable, and is the mean of non-null agent percentages, or `null` when none exist. `stale` is `z.boolean()`. `error` is `z.string().nullable()`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- server/agents-contract.test.ts`
Expected: PASS, 2 tests

- [ ] **Step 5: Commit**

```bash
git add shared/contracts.shared.ts server/agents-contract.test.ts
git commit -m "feat: tw.dashboard.agents RPC with fully declared output schema"
```

---

### Task 4: Handler, registration, and stale fallback

**Files:**
- Modify: `server/agents.ts` (append `handleGetAgents`)
- Modify: `index.server.ts` (import + `server.handle`)
- Test: `server/agents.ts.test.ts` — **append** the three tests below after the Task 1 block, hoisting the two new imports to the existing header. Do not re-open the file with `import` statements mid-file.

**Interfaces:**
- Consumes: `getAgents` (Task 3), `mapAgent` + `AgentTelemetry` (Task 1), `AgentSnapshotStore` (Task 2), `createDaemonConnection()`.
- Produces: `export function handleGetAgents(input: { view: "all" | "protocol"; workspaceId: string | null }, store: AgentSnapshotStore, daemon: ReturnType<typeof createDaemonConnection>): Promise<unknown>`

**Note:** the handler takes `store` and `daemon` as parameters rather than importing singletons. That keeps it testable and matches how `registerHandlers` in `server/inbox/handlers.ts` receives its dependencies.

- [ ] **Step 1: Write the failing handler tests**

```ts
// Appended to server/agents.ts.test.ts — imports hoisted to the existing header.
import { handleGetAgents } from "./agents.ts";
import { AgentSnapshotStore } from "./agents-store.ts";
import { getAgents } from "../shared/contracts.shared.ts";

const agent = (over: Record<string, unknown> = {}) => ({
  id: "a1", title: "CEO (command)", provider: "opencode/opencode/mimo-v2.6-flash-free",
  status: "running", workspaceId: "w1", cwd: "/home/x/2BFD-AF42-command",
  lastUsage: { inputTokens: 10, outputTokens: 2, contextWindowUsedTokens: 5, contextWindowMaxTokens: 100, totalCostUsd: 0 },
  ...over,
});

function harness(entries: any[]) {
  const store = new AgentSnapshotStore({ dir: mkdtempSync(join(tmpdir(), "tw-agents-")) });
  const daemon: any = { get: async () => ({ fetchAgents: async () => ({ entries, pageInfo: { hasMore: false } }) }) };
  return { store, daemon, close: () => store.close() };
}

test("returns masked telemetry and records a snapshot", async () => {
  const h = harness([{ agent: agent() }]);
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, h.daemon);
  assert.equal(res.agents.length, 1);
  assert.equal(res.agents[0].provider, "opencode");
  assert.ok(!res.agents[0].cwd.includes("/home/x"));
  assert.equal(h.store.recent("a1").length, 1);
  h.close();
});

test("daemon failure returns schema-valid cached rows rather than an empty list", async () => {
  const h = harness([{ agent: agent() }]);
  await handleGetAgents({ view: "all", workspaceId: null }, h.store, h.daemon);
  const broken: any = { get: async () => { throw new Error("daemon down"); } };
  const res: any = await handleGetAgents({ view: "all", workspaceId: null }, h.store, broken);
  assert.equal(res.stale, true);
  assert.equal(res.error, "daemon down");
  assert.equal(res.agents.length, 1);
  assert.equal(res.agents[0].department, "CEO");
  (getAgents as any).output.parse(res);
});

test("workspaceId filters to agents in that workspace", async () => {
  const h = harness([{ agent: agent() }, { agent: agent({ id: "a2", workspaceId: "w2" }) }]);
  const res: any = await handleGetAgents({ view: "all", workspaceId: "w2" }, h.store, h.daemon);
  assert.deepEqual(res.agents.map((a: any) => a.id), ["a2"]);
  h.close();
});

test("protocol view groups by department and keeps strays under other", async () => {
  const h = harness([{ agent: agent() }, { agent: agent({ id: "a2", title: "mystery" }) }]);
  const res: any = await handleGetAgents({ view: "protocol", workspaceId: null }, h.store, h.daemon);
  assert.equal(res.agents.find((a: any) => a.id === "a1").department, "CEO");
  assert.equal(res.agents.find((a: any) => a.id === "a2").department, "other");
  h.close();
});
```

Note: add `department: string` to the agent row in Task 3's output schema, declared and required, so this field survives zod too.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- server/agents.ts.test.ts`
Expected: FAIL — `handleGetAgents` is not exported

- [ ] **Step 3: Implement `handleGetAgents` in `server/agents.ts`**

Page `fetchAgents` with `limit: 50`, following `pageInfo.nextCursor` while `hasMore`, capped at 10 pages to bound a pathological fleet.

On success: map every entry with `mapAgent`, attach `department` via `protocolGroup`, filter by `workspaceId` when it is non-null, snapshot via `store.record`, return `{ agents, totals, snapshotAt, stale: false, error: null }`.

On daemon failure: return `store.latest()` with `stale: true` and `error` set to the message. Never return an empty agent list on a daemon error — that reads as "all agents vanished". If the store is also empty, return `{ agents: [], totals: zeroTotals(), snapshotAt, stale: true, error: message }`.

`totals.contextPercent` is the rounded mean of non-null agent percentages, else `null`.

- [ ] **Step 4: Register in `index.server.ts`**

Add `getAgents` to the contracts import and `handleGetAgents` to the handlers import. In `contribute`, construct `const agentsStore = new AgentSnapshotStore();` next to `inboxStore`, and register:

```ts
server.handle(getAgents, ((input: any) => handleGetAgents(input, agentsStore, inboxDaemon)) as any);
```

Reuse the existing `inboxDaemon` — one daemon connection serves both stores. Add `agentsStore.close()` to the returned teardown function next to `inboxStore.close()`.

- [ ] **Step 5: Run tests to verify they pass**

Run: `npm test -- server/agents.ts.test.ts`
Expected: PASS, 11 tests

- [ ] **Step 6: Typecheck and commit**

Run: `npm run typecheck`
Expected: clean

```bash
git add server/agents.ts index.server.ts shared/contracts.shared.ts
git commit -m "feat: handleGetAgents with snapshot recording and stale fallback"
```

---

### Task 5: AgentsView client component

**Files:**
- Create: `client/agents-view.tsx`
- Test: `client/agents-view.test.ts`

**Interfaces:**
- Consumes: `getAgents` (Task 3), `PROTOCOL_DEPARTMENTS` and `PROTOCOL_OTHER` from `shared/agent-protocol.ts` (Task 1), `useRpc`, the `theme` object and `SAYR` palette already used by `MeasureView` (`client/main.tsx:1241`).
- Produces: `export function AgentsView({ theme, compact }: { theme: any; compact: boolean })`

- [ ] **Step 1: Write the failing tests for formatters**

Rendering is verified manually; unit-test the pure formatting helpers.

```ts
import test from "node:test";
import assert from "node:assert/strict";
import { formatTokens, formatCost, contextLabel, tokenLabel } from "./agents-view.tsx";

test("abbreviates millions and thousands", () => {
  assert.equal(formatTokens(1824621), "1.82M");
  assert.equal(formatTokens(936), "936");
  assert.equal(formatTokens(0), "0");
});

test("cost renders as dash when zero, since all models are free", () => {
  assert.equal(formatCost(0), "—");
  assert.equal(formatCost(0.42), "$0.42");
});

test("context label shows no data rather than NaN or 0%", () => {
  assert.equal(contextLabel(16), "16%");
  assert.equal(contextLabel(null), "no data");
});

test("token label shows no data when the agent reported no usage", () => {
  assert.equal(tokenLabel(0, false), "no data");
  assert.equal(tokenLabel(1824621, true), "1.82M");
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- client/agents-view.test.ts`
Expected: FAIL — module not found

- [ ] **Step 3: Implement `client/agents-view.tsx`**

Export the three helpers plus the component.

`formatTokens(n)`: `>= 1_000_000` → `(n/1e6).toFixed(2) + "M"`; `>= 1000` → `(n/1000).toFixed(1) + "k"`; else `String(n)`.

`formatCost(n)`: `n <= 0` → `"—"`; else `"$" + n.toFixed(2)`.

`contextLabel(pct)`: `null` → `"no data"`, else `pct + "%"`.

`tokenLabel(tokens, hasUsage)`: `hasUsage === false` → `"no data"`, else `formatTokens(tokens)`. **This is the only thing preventing a closed agent from rendering a bare "0",** which would read as "spent nothing" — a lie, since usage was never recorded. Do not render `formatTokens(inputTokens)` directly.

Component: `useState<"all" | "protocol">("all")`, a `useRpc(getAgents)` call, poll every 30s on an interval cleared on unmount (copy `MeasureView`'s pattern at `client/main.tsx:1254-1264`).

When `stale` is true, show a small muted "stale" tag next to the total so cached data is never mistaken for live.

Each row: status dot, title, context bar, `tokenLabel(row.inputTokens, row.hasUsage)`, `formatCost(row.totalCostUsd)`.

**The bar must be per-agent**: `width: contextPercent + "%"` where the percentage already comes from the agent's own window, with `contextPercent === null` rendering an empty track and the "no data" label. Do not compare raw `contextUsed` across rows.

Protocol view groups rows under `PROTOCOL_DEPARTMENTS` imported from `shared/agent-protocol.ts`, then a `PROTOCOL_OTHER` section, each collapsible.

Masking is already applied server-side; do not add client-side masking.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- client/agents-view.test.ts`
Expected: PASS, 3 tests

- [ ] **Step 5: Commit**

```bash
git add client/agents-view.tsx client/agents-view.test.ts
git commit -m "feat: AgentsView with all-workspaces and protocol views"
```

---

### Task 6: Swap MeasureView for AgentsView

**Files:**
- Modify: `client/main.tsx` (both render sites, ~lines 2522-2524 and ~2863-2864)

- [ ] **Step 1: Replace both render sites**

At each site change `viewMode === "measure"` to render `<AgentsView theme={theme} compact={compact} />`, importing it from `./agents-view`.

Do NOT delete `MeasureView` or `getMeasure` in this task. The tab label stays "Measure"; only the rendered view changes. Leaving the old component in place keeps it recoverable and lets us diff behaviour if the user wants the A/B comparison back.

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: clean. An unused `MeasureView` is not a type error under this tsconfig; if it is, keep the function and reference it in a comment-only export rather than deleting it.

- [ ] **Step 3: Run the full test suite**

Run: `npm test`
Expected: all pass, including the **five** pre-existing test files — `server/inbox/store.test.ts`, `server/inbox/tags.test.ts`, `shared/inbox-support/note.test.ts`, `shared/inbox-support/project-key.test.ts`, `shared/inbox-support/slash-command.test.ts`.

Note the glob must recurse: a bare `server/*.test.ts` matches nothing, because every pre-existing test lives one level down in a subdirectory.

- [ ] **Step 4: Reload the plugin and verify live**

Run: `paseo plugin reload paseo-taskwarrior-dashboard`, then `paseo plugin logs paseo-taskwarrior-dashboard`
Expected: `Plugin ready`, no error.

Then confirm the UI shows live agents. Cross-check the numbers against a dump taken at the same moment:

```bash
cd /home/x/paseo-taskwarrior-dashboard && npx tsx -e "
import { createDaemonConnection } from './server/inbox/daemon';
(async () => {
  const c: any = await createDaemonConnection().get();
  const r = await c.fetchAgents({ page: { limit: 10 } });
  for (const { agent } of r.entries) console.log(agent.title?.slice(0,30), JSON.stringify(agent.lastUsage?.inputTokens));
  process.exit(0);
})();
"
```

The agent titles and token figures in the UI must match this dump. If the UI shows `--` or zeros while this dump has values, the cause is a field missing from the zod schema — re-check Task 3.

- [ ] **Step 5: Commit**

```bash
git add client/main.tsx
git commit -m "feat: Measure tab renders AgentsView"
```

---

## Manual Verification Checklist

- [ ] Measure shows one row per live agent, matching a same-moment `fetchAgents` dump
- [ ] A `closed` agent shows "no data", not `0`
- [ ] An agent with no context window shows "no data", never `NaN%`
- [ ] Two agents with different window sizes show correctly proportioned bars
- [ ] Stopping the daemon leaves the last snapshot visible with a `stale` tag, not an empty list
- [ ] No full model id and no `/home/<user>` path appears anywhere in the rendered view
- [ ] Cost shows `—` for every agent (all models free) and never `$0.00`
- [ ] Protocol view shows all six departments plus an `other` bucket; no agent disappears
- [ ] Taskwarrior data does not appear anywhere in the new view