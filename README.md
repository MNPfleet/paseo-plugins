# paseo-plugins

Private monorepo of Paseo plugins (MNPfleet/paseo-plugins). Every subdirectory is a standalone plugin package with its own `paseo-plugin.json`, `package.json`, and gates. There are no Node workspaces — run `npm ci` inside the plugin directory you touch (see [Layout](#layout)).

## Plugins

One line per plugin directory: name, purpose (from `paseo-plugin.json`), and gate status notes where known.

| Plugin | Purpose | Gate status |
|---|---|---|
| advisor-suggestions | — | Full gates green |
| agent-relay-fleet | — | Full gates green |
| agentchat-htmlframe | — | Full gates green |
| autonomous-workspace-swarm | Cross-agent coordination for Paseo: swarm seats with leader election, durable ordered agent mail, a task board, background-task stop guarantees, and daemon-restart-safe recovery. | Full gates green |
| dev-ports | — | Full gates green |
| inbox | Personal inbox: starred agents, notes, project records, and quick scratch captures | No build by design (tsx/strip-types runtime; typecheck is the gate) |
| linear | — | Full gates green |
| model-gate | — | Full gates green |
| paperclip-paseo-plugin | — | Full gates green |
| paseo-agent-manager | — | Full gates green |
| paseo-dashboard | — | Typecheck-only gate; 24 pre-existing unused-symbol warnings documented as debt |
| paseo-git-status | — | Full gates green |
| paseo-opencode-designs | OpenDesigns | Full gates green |
| paseo-opencode-rate-limit | OpenCode Rate Limit Isolation | Full gates green |
| paseo-paperclip-encrypted-link | — | Full gates green |
| paseo-paperclip-mobile | — | Full gates green |
| paseo-quick-notes | — | Full gates green |
| paseo-session-reader | — | PUBLIC alpha: https://github.com/MNPfleet/paseo-session-reader (release v0.1.0-alpha.1). Private monorepo copy remains as a mirror pending a dedupe decision. |
| paseo-task-inbox | — | Full gates green |
| paseo-taskwarrior-dashboard | — | No build by design (tsx/strip-types runtime; typecheck is the gate) |
| paseo-wg | — | SENSITIVE — see `paseo-wg/README.md`. Imported for preservation and audit only; do not enable without an explicit owner GO. |
| playbook | — | Full gates green |
| plugin-ui-framework | A reusable plugin layer for Paseo 0.20.0 providing keyboard shortcuts, sidebar views, composer controls, and scoped browser tabs. Template any plugin can adopt. | Full gates green |
| quality-gate | — | Full gates green |
| session-restore | — | Full gates green |
| shared-browser | One real Chromium session per Paseo workspace, shared live across every connected client. | Full gates green |
| tunnel-command-center | Tunnel Command Center | Full gates green |
| workspace-companion | — | Full gates green |

28 plugin directories total. Dash (`—`) means `paseo-plugin.json` carries no `description` for that plugin.

## Guardrails

- [`AGENTS.md`](AGENTS.md) — hard rules: never push directly to `main` (branch as `agent/<short-task>`, open a PR, merge after CI is green); never commit secrets; never commit generated artifacts (`node_modules/`, `dist/`, logs, files >10 MB); run the gates before opening a PR; one plugin per PR where possible.
- [`.githooks/`](.githooks/) — pre-commit and pre-push hooks (secret scan, artifact-size block). `core.hooksPath` is set to `.githooks`; do not disable the hooks to force a commit.
- CI — [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs typecheck/lint/build/test/test:load per plugin on every PR.

## Layout

Monorepo of independent plugin packages, per-plugin `npm ci`. No workspace hoisting: each plugin dir owns its `node_modules` and its gates run per-directory. Publishing code here does not authorize `paseo plugin install/enable` on any host — that needs a separate explicit human GO per plugin.
