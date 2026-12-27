# paseo-plugins

Private monorepo of Paseo plugins (MNPfleet/paseo-plugins). Every subdirectory is a standalone plugin package with its own `paseo-plugin.json`, `package.json`, and gates. There are no Node workspaces — run `npm ci` inside the plugin directory you touch (see [Layout](#layout)).

## Guardrails

- [`AGENTS.md`](AGENTS.md) — hard rules: never push directly to `main` (branch as `agent/<short-task>`, open a PR, merge after CI is green); never commit secrets; never commit generated artifacts (`node_modules/`, `dist/`, logs, files >10 MB); run the gates before opening a PR; one plugin per PR where possible.
- [`.githooks/`](.githooks/) — pre-commit and pre-push hooks (secret scan, artifact-size block). `core.hooksPath` is set to `.githooks`; do not disable the hooks to force a commit.
- CI — [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs typecheck/lint/build/test/test:load per plugin on every PR.

## Layout

Monorepo of independent plugin packages, per-plugin `npm ci`. No workspace hoisting: each plugin dir owns its `node_modules` and its gates run per-directory. Publishing code here does not authorize `paseo plugin install/enable` on any host — that needs a separate explicit human GO per plugin.
