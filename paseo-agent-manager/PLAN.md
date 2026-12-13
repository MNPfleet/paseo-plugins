# Paseo Agent Manager Plugin — Refined Implementation Plan

**Plugin ID:** `paseo-agent-manager`  
**Location:** `/home/x/paseo-agent-manager/` (separate from paseo-taskwarrior-dashboard)  
**Paseo SDK:** `@getpaseo/plugin` 0.9.2, `@getpaseo/client` 0.9.2, `@getpaseo/protocol` 0.9.2  
**Paseo requirement:** `>=0.9.0`  
**Status:** Implemented and verified — plugin installed and running on Paseo daemon 0.15.0

---

## Mission

One plugin install per daemon exposing your **agent manager protocol** (six departments: insight/forge/studio/atelier/growth/investment; groups: Global Main, CEO, CTO, Security, Librarian, Project Coordinator, Quality Project, Quality Global; catch-all: other) as a first-class Paseo surface, with a **protocol-routed agent loop** that routes each iteration through the correct department.

**Differentiation vs. 493 existing plugins:**
- `getpaseo/paseo-loop` (official): generic loop, no protocol awareness. → We add department-aware routing.
- `gyuha/agent-team`, `lerenn/playbooks`, `gpambrozio/firstmate`: role/team orchestration, not department hierarchy. → We use your `agent-protocol.ts` logic.
- None of the 493 expose your six-department protocol. → This is the moat.

**One install, not many:** A Paseo plugin is installed once per daemon (keyed by `id` in `paseo-plugin.json`). That single instance serves all workspaces. Reload with `paseo plugin reload <id>`. Per-workspace/per-department config lives inside the plugin's state, not via multiple installs.

---

## File Structure

```
paseo-agent-manager/
├── paseo-plugin.json          # {id: "paseo-agent-manager", requirements: {paseo: ">=0.9.0"}}
├── package.json               # devDeps: @getpaseo/plugin, tsx, typescript, zod, @types/node
├── tsconfig.json              # strict TS, noEmit
├── index.client.tsx           # contribute(client): panels, commands, surfaces
├── index.server.ts            # contribute(server): RPC handlers, loop engine lifecycle
├── shared/
│   ├── contracts.ts           # defineRpc + zod schemas (client+server)
│   └── agent-protocol.ts      # adapted protocol logic (departments/groups/resolution/sorting)
├── server/
│   ├── handlers.ts            # RPC handler implementations
│   ├── loop-engine.ts         # daemon-side protocol-routed loop state machine
│   └── loop-store.ts          # persistent loop run state (plugin data dir)
└── client/
    ├── manager-panel.tsx      # WorkspacePanel: agents grouped by dept/group
    ├── command-center.ts      # Command Center + slash command registrations
    └── use-agent-manager.ts   # React hooks (useRpc, polling, cache)
```

---

## Component-by-Component Review

### 1. `paseo-plugin.json`
**Review:** Minimal manifest. Must match Paseo 0.9 schema: `id` + `requirements.paseo`.  
**Risk:** Low.  
**Decision:** `"id": "paseo-agent-manager"`, `"requirements": { "paseo": ">=0.9.0" }`.

### 2. `shared/contracts.ts`
**Review:** All RPCs use `defineRpc` + zod. Client and server both import this — no `node:` imports, no server-only modules.  
**Risk:** Medium (zod schema mismatches between client/server cause runtime errors).  
**Mitigation:** Shared file, compiled once, imported by both. Strict zod `.parse()` on all inputs.

RPCs:
- `agent.manager.list` → `tw.agent.manager.list`
- `agent.manager.route` → `tw.agent.manager.route`
- `agent.loop.start` → `tw.agent.loop.start`
- `agent.loop.stop` → `tw.agent.loop.stop`
- `agent.loop.status` → `tw.agent.loop.status`

### 3. `shared/agent-protocol.ts`
**Review:** Adapted copy of your existing `shared/agent-protocol.ts` from paseo-taskwarrior-dashboard. Pure functions, no side effects, testable.  
**Risk:** Low.  
**Content:** `PROTOCOL_DEPARTMENTS` (6), `PROTOCOL_GROUPS` (8), `PROTOCOL_OTHER`, `stripLaneTag`, `protocolGroupForName`, `protocolGroupForTitle`, `protocolSortKey`.

### 4. `server/handlers.ts`
**Review:** Each RPC handler validates input with zod, calls business logic, returns typed output. Wrapped in try/catch returning safe error shapes.  
**Risk:** Medium (uncaught handler errors crash the plugin subprocess).  
**Mitigation:** Top-level try/catch in every handler; return `{ error: string }` shape rather than throwing.

### 5. `server/loop-engine.ts`
**Review:** State machine: `idle` → `running` → `completed|stopped|failed`. Each iteration resolves department, finds agents, delegates, checks exit condition.  
**Risk:** High (infinite loops, runaway agents, state corruption).  
**Mitigation:** `maxIterations` cap, per-iteration timeout, exit-condition evaluation, persistent state after each iteration, stop command halts immediately.

### 6. `server/loop-store.ts`
**Review:** Persists loop run state to plugin data dir so loops survive daemon restarts.  
**Risk:** Medium (file corruption, concurrent writes).  
**Mitigation:** Atomic write (write temp + rename), file-per-loop, JSON with schema version.

### 7. `index.server.ts`
**Review:** `contribute(server)` registers all 5 RPC handlers + returns cleanup that stops running loops and closes the store.  
**Risk:** Low.

### 8. `index.client.tsx`
**Review:** `contribute(client)` registers workspace panel + Command Center item + optional slash command. No `node:` imports outside `client/web.ts`.  
**Risk:** Low.

### 9. `client/manager-panel.tsx`
**Review:** React Native panel, tree view grouped by department → group → other. Status dots, model chips, "Route work" action. Auto-refresh 12s, paused when hidden.  
**Risk:** Medium (re-render performance with many agents).  
**Mitigation:** Memoized grouping, `useMemo` for department buckets, flat list rendering.

### 10. `client/use-agent-manager.ts`
**Review:** React hooks wrapping `useRpc` for each RPC, with caching (5s TTL) and debounced filter state.  
**Risk:** Low.

### 11. `client/command-center.ts`
**Review:** Command Center item "Open Agent Manager" (global context). Optional slash command `/agent-route <text>` (agent context).  
**Risk:** Low.

---

## Quality & Performance Standards (Industry)

| Standard | Implementation |
|----------|---------------|
| TypeScript strict | `strict: true` in tsconfig; no implicit any; explicit return types |
| Zod validation | All RPC inputs/outputs validated with zod `.parse()` |
| Error boundaries | Every server handler wrapped in try/catch; client catches RPC errors gracefully |
| No memory leaks | `contribute()` returns cleanup; intervals cleared; event listeners removed |
| Caching | Server agent list cached 5s TTL; client debounced filters |
| Cross-platform | No `node:` imports from client code; `client/web.ts` for browser APIs |
| Secrets | Never logged; masked in UI; read-only access to agent metadata |
| Testable | Pure functions in `agent-protocol.ts` and `loop-engine.ts` unit-testable |

---

## Acceptance Criteria

1. `paseo plugin add /home/x/paseo-agent-manager` installs and reports `running`.
2. Workspace panel "Agent Manager" appears in every workspace, agents grouped by protocol departments.
3. `tw.agent.manager.list` RPC returns agents resolved to department/group via `agent-protocol.ts`.
4. `tw.agent.loop.start`/`stop`/`status` RPCs manage a protocol-routed loop with max-iteration cap.
5. `npm run typecheck` passes with zero errors.
6. `npm test` passes (unit tests for contracts, protocol, loop engine).
7. Plugin reload works without daemon restart; cleanup stops running loops.

---

## Implementation Order

1. Scaffold: `paseo-plugin.json`, `package.json`, `tsconfig.json`
2. `shared/agent-protocol.ts` (adapted from existing)
3. `shared/contracts.ts` (zod schemas + defineRpc)
4. `server/loop-store.ts` + `server/loop-engine.ts`
5. `server/handlers.ts`
6. `index.server.ts` (register all)
7. `client/use-agent-manager.ts` + `client/manager-panel.tsx`
8. `client/command-center.ts`
9. `index.client.tsx` (register all)
10. Tests + typecheck + install + verify
