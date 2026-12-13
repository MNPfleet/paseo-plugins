# Agent Telemetry — replacing the Measure tab

Status: draft for review
Date: 2026-10-08
Branch: `taskwarrior-restore`

## Intent

Replace the Measure tab's Taskwarrior A/B project comparison with a tracking
dashboard for the user's Paseo agents: token usage, context pressure, and
status, fleet-wide or filtered to the 6-department protocol structure.

Success looks like: opening Measure shows every live agent, its cumulative
tokens and context percentage, and whether anything needs attention — without
the user running a CLI.

## Verified data source

The only source of usage numbers is the daemon RPC `fetchAgents`. Verified
against the live daemon on 2026-10-08 across 7 agents.

`paseo ls --format json` does **not** carry usage. Its entry keys are only
`created, cwd, id, name, provider, shortId, status, thinking`. It is usable for
status and cwd, not for tokens.

### lastUsage is cumulative

`AgentUsage` (protocol `agent-types.d.ts:161`):

```ts
interface AgentUsage {
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  totalCostUsd?: number;
  contextWindowMaxTokens?: number;
  contextWindowUsedTokens?: number;
}
```

The daemon writes it two ways in
`@getpaseo/server/dist/server/server/agent/agent-manager.js`:

- **line 3047**, on `usage_updated`: `agent.lastUsage = event.usage` — plain
  replacement, a mid-stream running total.
- **line 3177**, on `turn_completed`: `agent.lastUsage = { ...agent.lastUsage,
  ...event.usage }` — spread over the prior value, so it **accumulates**.

Consequence: `lastUsage` is a true per-agent cumulative total, so no
self-built accumulator is needed. Observed live: one agent at 1.82M input
tokens, far exceeding any single turn.

### Data availability

| Capability | Available | How | Caveat |
|---|---|---|---|
| Cumulative tokens | Yes | `fetchAgents` → `lastUsage` | one call, all agents |
| Context used / max | Yes | same call | see comparability note |
| Status, provider, model | Yes | same call | |
| Attention / permissions | Yes | same call | |
| Workspace id | Yes | same call | used for grouping |
| Cost | Present but useless | `totalCostUsd` | `0` for every agent; fleet runs free models |
| Tool-call counts | Unverified | `timeline.refetch()` | one call **per agent**; pagination behaviour unconfirmed |
| Historical spend | No daemon source | — | we snapshot it ourselves |

### Two caveats that shape the UI

**Cost is not a usable metric on this machine.** Every live agent reports
`totalCostUsd: 0` despite one at 1.82M tokens, because the fleet runs free
models. Tokens are the real signal. Cost may be displayed only when non-zero.

**Context percentages are not comparable across agents.** Observed 171,579 of
1,048,576 (16%) on a 1M-window model versus 101,203 of 200,000 (51%) on a 200K
model. Always render as a fraction of that agent's own window, and sort by
percentage — never compare raw token counts as if they share a budget.

**Closed agents return `{}`.** Agents in `closed` status carry empty usage.
They must render as "no data", not as zero. A `hasUsage: boolean` carries this
discriminator, because `inputTokens: 0` cannot distinguish "no data recorded"
from "genuinely spent nothing".

## Scope

In scope:

- New `tw.dashboard.agents` RPC returning per-agent telemetry.
- Snapshot store for history, per-workspace display, existing retention.
- Measure tab replaced by an agent dashboard with two views.
- Masking of model ids and home paths.

Out of scope:

- **Taskwarrior.** Explicitly excluded. No task import.
- Tool-call counting in the first version (see Deferred).
- Sub-agent hierarchy beyond grouping agents by workspace.

## Architecture

### RPC

`tw.dashboard.agents` — input `{ view: "all" | "protocol", workspaceId?: string }`.
output:

```ts
{
  agents: Array<{
    id: string;
    title: string;
    provider: string;      // masked for phone display
    model: string;         // masked
    status: string;
    attention: string | null;
    workspaceId: string | null;
    workspaceName: string; // masked
    cwd: string;           // masked
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    totalCostUsd: number;
    contextUsed: number;
    contextMax: number;
    contextPercent: number | null; // null when contextMax is 0
    department: string;           // protocol bucket, "other" when unmatched
    hasUsage: boolean;            // false when lastUsage was empty/absent
  }>;
  totals: { agents: number; inputTokens: number; outputTokens: number; contextPercent: number | null };
  snapshotAt: string;
  stale: boolean;                 // true when served from cache after a daemon failure
  error: string | null;           // populated on a stale response
}
```

zod strips undeclared fields, so **every** field above must appear in the
contract or it will silently vanish at runtime. This exact failure already bit
us once on the health RPC.

### Server

`server/agents.ts`, following the `server/inbox/agents.ts` pattern:
`createDaemonConnection()` from `server/inbox/daemon.ts` gives a live
`DaemonClient`; call `fetchAgents` with pagination and map entries.

Filtering for the `protocol` view maps agents onto the six departments
(Global Main → CEO → Coordinator → Junior → Quality → CEO) by matching
provider/workspace name. Unmatched agents fall into an "other" group rather
than being hidden, so the view can never silently under-report the fleet.

Masking happens server-side, so no unmasked value ever crosses the wire to a
phone.

### Storage

`AgentSnapshotStore` in `server/agents-store.ts`, SQLite via the existing
`loadSqlite()` helper, under the same default data dir `InboxStore` uses
(`server/inbox/store.ts:142`). Table keyed by `(agent_id, snapshot_at)` with an
index on `agent_id`. Retention unchanged from existing behaviour.

The daemon exposes no historical usage, so this table is the only source of
spend-over-time.

### Client

`AgentsView` replaces `MeasureView`. Two views behind a toggle:

- **All workspaces** — flat list grouped by workspace, each row: title, status
  dot, context bar, token totals.
- **Protocol** — the same rows arranged under the six departments.

Context renders as a bar scaled to that agent's own window, with the
percentage as text. Token figures use tabular numerals, abbreviated (1.82M) to
survive a narrow phone column.

## Error handling

- Daemon unreachable → return cached snapshot with a stale marker, never an
  empty list that reads as "no agents".
- `lastUsage` missing or `{}` → render "no data" for that agent.
- `contextMax === 0` → `contextPercent` is null; render the bar as empty
  rather than dividing by zero.
- Optional sources (`progress-tracker.md`, `decision-log.json`, `lane.log`) show
  when present and are skipped silently when absent — never a hard failure.

## Masking

Server-side, before the response is built:

- Provider/model ids → provider only. Verified live, `paseo ls` emits
  `opencode/opencode/mimo-v2.6-flash-free`; we render `opencode`.
- Home paths collapsed to `~`. Note the CLI **already** tildes `cwd`
  (`~/2BFD-AF42-command`), so this applies mainly to the daemon RPC's `cwd`
  field and to workspace names, which are not pre-tilded.

This is deliberately broader than masking phone numbers and secrets: full
model ids and absolute home paths both leak identifying detail to a phone
display.

## Testing

- `npm run typecheck`.
- A unit test for the masking function asserting a full model id and an
  absolute home path never appear in output.
- A contract round-trip test parsing a fixture through the zod schema and
  asserting every declared field survives — the failure mode that already bit
  the health RPC.
- A mapper test asserting an agent with `lastUsage: {}` yields "no data", and
  `contextMax: 0` yields a null percentage rather than NaN.
- Manual: reload the plugin, open Measure, confirm live agent rows appear and
  match a `fetchAgents` dump taken at the same moment.

## Deferred

**Tool-call counts** are deferred to a later version. They require
`timeline.refetch()` once per agent per poll, and pagination behaviour is
unconfirmed, so the polling cost is unknown. Build them only after the cheap
tier ships and the actual cost is measured.

## Reversibility

Replacing Measure removes the A/B project comparison from the UI. It remains
recoverable from git at commit `52aedea` ("feat: Measure tab - AB protocol
compare + per-project activity log"), verified reachable in this repo. It
cannot be restored from the app.