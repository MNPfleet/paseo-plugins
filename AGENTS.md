# Agent guardrails — paseo-plugins repo

This repo holds the five custom Paseo plugins. Humans and agents alike must follow:

## Hard rules
1. **Never push directly to `main`.** Branch as `agent/<short-task>`, open a PR, merge after CI is green. (`GUARD_ALLOW`/`ALLOW_MAIN_PUSH` overrides are for the repo owner only.)
2. **Never commit secrets.** No keys, tokens, passwords, `.env` files, or credential dumps — ever. Reference secrets by path/env var only. The pre-commit hook enforces this; do not bypass it to land a secret.
3. **Never commit generated artifacts:** no `node_modules/`, `dist/`, logs, or files >10 MB (hook-enforced).
4. **Run the gates before opening a PR** for the plugin you touched:
   `npm run typecheck && npm run lint && npm run build && npm test && npm run test:load`
   (Lane B `test:live` is opt-in/local-daemon only — never in CI.)
5. **One plugin per PR** where possible; name the lane in the PR title (`[agent-relay-fleet] …`).
6. **Do not edit another lane's files** in the same PR unless the task explicitly spans lanes.
7. **Install/enable is not part of code changes.** Publishing code here does not authorize `paseo plugin install/enable` on any host — that needs a separate explicit human GO per plugin.

## Safety invariants (from the build rubric)
- Lane A (`tunnel-command-center`): zero paseo-wg RPCs, zero root operations, rotation stays dead code until the single-owner marker + coordinator decision exist. Never create that marker.
- Lane B (`agent-relay-fleet`): CLI allowlist only (`ls/inspect/send/logs/wait/status`); never bypass host approval; receipts never store message text.
- Lane C (`autonomous-workspace-swarm`): every daemon call timeout-wrapped; guaranteed stop path preserved.
- Lane D (`plugin-ui-framework`): UI-only library; no network/RPC/telemetry claims beyond what the code does.
- Lane E (`agentchat-htmlframe`): Zod allowlist only, **no auto-send**, explicit https/wss CSP, 4 MiB cap.

## Hooks
Activate once per clone: `git config core.hooksPath .githooks`
Hooks live in `.githooks/` and are committed — do not disable them to force a commit.
