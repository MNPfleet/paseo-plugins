# Contributing

See `AGENTS.md` for the binding rules (branch + PR flow, no secrets, gates before PR,
no install/enable without human GO). Short version:

1. `git config core.hooksPath .githooks` once per clone.
2. Branch: `agent/<short-task>` (or your name), one plugin per PR.
3. Run the gates for the plugin you touched:
   `npm run typecheck && npm run lint && npm run build && npm test && npm run test:load`
4. Open a PR with the template filled in; merge only when CI is green.
5. Versioning: SemVer in each plugin's `package.json`; tag releases as
   `<plugin>@v<x.y.z>` from `main` (e.g. `agent-relay-fleet@v1.0.0`).
