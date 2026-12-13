# paseo-taskwarrior-dashboard

Paseo dashboard plugin that mirrors TaskStrider's TaskChampion sync view — pending tasks/board, sync status, and manual Sync button. Reuses existing TaskChampion sync server (not a new deployment) so TaskStrider keeps working.

## What it shows
- **Tasks** tab: Board (grouped by project / priority / status) and List views, filtered via `task export`. Search, project & priority chips, add task, Done.
- **Sync** tab: TaskChampion sync status — server health (http://127.0.0.1:8080/ desktop, http://192.168.1.157:8080/ LAN), container `taskchampion-sync` status, .taskrc & secrets 0600 check, pending/total counts, last sync log, TaskStrider handoff block, quadlet info.
- Sync is **manual** (`Sync` / `Run Sync Now` → `task sync` RPC) — no background auto-sync that would race TaskStrider. Stats auto-refresh every 15s; tasks every 12s when visible.

## Reuses existing infra
- Taskwarrior 3.5.0 at `~/.local/bin/task`
- Sync server: `ghcr.io/gothenburgbitfactory/taskchampion-sync-server v0.7.1` via podman quadlet `~/.config/containers/systemd/taskchampion-sync.container`, port 0.0.0.0:8080, volume `taskchampion-data`
- Secrets: `~/task-sync-secrets.env` (0600) & `~/.taskrc` (`sync.server.url`, `sync.server.client_id`, `sync.encryption_secret`) — read-only, secret masked as `KURR…pwQ= (44c)` in UI.
- Tested `task sync` 3× Success! + continuous sync verified.

## Paseo integration
- **Sidebar**: `TaskWarrior` (ClipboardCheck) → surface `tw-dashboard` (`DashboardSurface`)
- **Workspace panel**: `Tasks` per workspace (`WorkspacePanel`, same component with workspace header)
- **Command Center**: `Open TaskWarrior Dashboard` (keywords: task, taskwarrior, taskchampion, sync, board, kanban, taskstrider)
- Themed via `theme.colors` + `layout.compact`, Lucide icons, no hardcoded colors.

## RPCs (contracts.shared.ts)
- `tw.dashboard.tasks.list` — filter pending/waiting/all, search, project, priority, limit
- `tw.dashboard.board.get` — groupBy project|priority|status → `{groups: {key,label,tasks}[], total}`
- `tw.dashboard.tasks.done` — uuid → done
- `tw.dashboard.tasks.add` — description, project, priority, tags, due
- `tw.dashboard.sync.status` — serverUrl, serverUrlLan, clientId, encryptionSecretMasked, secretsFile, taskrc, serverHealthy, container, pendingCount, etc.
- `tw.dashboard.sync.run` — runs `task sync` (20s timeout) → `{success, output, durationMs}`
- `tw.dashboard.stats.get` — pending/waiting/completed/total, byProject, byPriority, overdue, dueToday

## Server (tw.server.ts)
- Bin discovery: `/home/x/.local/bin/task` → `/usr/bin/task`
- `execSync` with timeouts, JSON parse of `task export` (handles warning prefix), `task sync` with success detection.
- Health: `curl --max-time 3 http://127.0.0.1:8080/` → TaskChampion banner, plus `podman ps` parsing, `task count` queries, `~/task-sync-test.log` tail, `task --version`.
- Never writes secrets; only reads.

## Client (main.client.tsx)
- `DashboardSurface`: tabs Tasks|Sync, board/list toggle, groupBy pills, search + chips, stats badges, sync banner + sync output, add form, TaskCard with priority/project/tags/due/urgency/annotations + Done.
- `WorkspacePanel`: wrapper adds workspace header then renders DashboardSurface.
- `useRpc` for all RPCs, `RefreshControl`, `layout.compact` aware, auto-refresh intervals tab-gated.

## Development
```bash
cd ~/paseo-taskwarrior-dashboard
npm install
npm run typecheck
paseo plugin add ~/paseo-taskwarrior-dashboard   # first install
paseo plugin reload paseo-taskwarrior-dashboard  # after edits
paseo plugin logs paseo-taskwarrior-dashboard
paseo plugin ls | grep taskwarrior
```

## TaskStrider handoff
1. Phone LAN: `http://192.168.1.157:8080/` (or tailscale IP if needed)
2. Same `CLIENT_ID=2ae0e66d-d521-4175-ac9c-4472ad880664` and `ENCRYPTION_SECRET=KURR…` from `~/task-sync-secrets.env` (keep 0600, never regenerate)
3. TaskStrider → TaskChampion sync (NOT legacy taskd) → same server. Desktop `task sync` + TaskStrider sync share ops; manual Sync in Paseo triggers same `task sync`.

## Security
- Encryption secret never sent in clear; masked in UI & logs.
- Secrets file perms checked (expects 0600).
- No credential write, no new server, no volume mount changes.
- Sync container `taskchampion-data` untouched.

## Verification
- `npx tsx /tmp/test_tw.ts` — list 351 pending, board 18 groups (company 281), sync healthy true, stats pending 351/overdue 2
- `npx tsx /tmp/test_add_done.ts` — add L task → done → sync 13 ops → 351 stable
- `paseo plugin ls` → paseo-taskwarrior-dashboard running, Plugin ready
- `task sync` still Success! (3+ verified post-install)

## File map
- `paseo-plugin.json` — {id: paseo-taskwarrior-dashboard}
- `package.json` / `tsconfig.json` / `paseo-plugin.d.ts` — v0.7 plugin contract
- `contracts.shared.ts` — 7 RPCs with zod
- `tw.server.ts` — handlers (loadAll/mapTask/applyFilters/health/container)
- `main.client.tsx` — DashboardSurface + WorkspacePanel
- `index.ts` — contribute() registers surfaces, sidebar, panel, command, handlers
