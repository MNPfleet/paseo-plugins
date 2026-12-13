# Inbox plugin — rebuild guide

Source: https://github.com/koinzhang/paseo-plugins, directory `inbox`.
Published as npm `@koinzhang/paseo-plugin-inbox` v0.1.0, MIT license.
This folder holds the complete published package (32 files) — everything
needed to rebuild, fork, or reinstall it from source.

## What it is

Personal inbox for Paseo: starred agents, per-project notes, scratch capture.
Requires Paseo >= 0.9.0 and a daemon Node runtime with `node:sqlite`.
Data lives in `~/.paseo/plugin-data/inbox/inbox.db` (SQLite, table `items`).

## Layout

- `paseo-plugin.json` — manifest: id `inbox`, requirements `paseo >=0.9.0`
- `package.json` — deps: `@getpaseo/client`, `ws`; dev: `@getpaseo/plugin`,
  React 19, react-native, zod, TanStack Query, TypeScript
- `index.client.tsx` — client entry: sidebar surface, workspace panel,
  Command Center items (Inbox, Add agent to Inbox, New Inbox note),
  `/inbox` slash command
- `index.server.ts` — server entry: settings, SQLite store, RPC handlers
- `shared/` — Zod RPC contracts (`contracts.ts`), slash parser, filters,
  titles, project keys (9 files)
- `server/` — SQLite store with schema, handlers, daemon connection,
  project resolver, tags, agent lookup (7 files)
- `client/` — inbox surface, workspace panel, filters, selection,
  header buttons (9 files)

## Database schema

```sql
CREATE TABLE items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('agent','note','scratch')),
  title TEXT,
  body TEXT NOT NULL DEFAULT '',
  project_key TEXT, project_label TEXT,
  agent_id TEXT, agent_snapshot TEXT,
  workspace_id TEXT, workspace_label TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
```

## Rebuild from source

```bash
git clone https://github.com/koinzhang/paseo-plugins
cd paseo-plugins/inbox
npm install
npm run typecheck   # tsc --noEmit
npm test            # node --test shared/ server/ client tests
paseo plugin install "$PWD"
# or: paseo plugin install npm:@koinzhang/paseo-plugin-inbox
paseo plugin ls     # expect inbox: running
paseo plugin logs inbox
```

Copy in this folder = published v0.1.0. For latest upstream, clone the repo
above instead — specs/ and tests live there but are excluded from the npm
package (`files` list in package.json drops `*.test.ts`).
