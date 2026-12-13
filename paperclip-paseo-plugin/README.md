# Paperclip for Paseo (mobile + desktop)

Paseo plugin that brings your Paperclip board into Paseo — works in Paseo
mobile and desktop. Sidebar entry **Paperclip** with Board / Tasks tabs,
task detail, advance-status button, and commenting.

## What it does

Tabs in the Paseo sidebar view:

- **Board** — company overview (open / in-progress / blocked, agents, approvals) + "Open full Paperclip UI ↗" deep-link button (phone browser, same LAN)
- **Tasks** — open task list, task detail + comments, advance-status button, **new-task composer** (title + description)
- **Agents** — roster with **Pause / Resume / Wake** per agent (optional wake reason)
- **Approvals** — pending first with full context (type, description, plan/ref,
  requested-by, linked issues, comments) + recent decisions with decision notes;
  **Approve / Reject** with optional decision note. Approving is board-only in
  Paperclip: it needs a **board** API key — an agent key gets "Board access
  required" (the plugin tells you this instead of failing silently).

RPCs (client → daemon server → Paperclip API): `paperclip.status`,
`paperclip.dashboard`, `paperclip.issues`, `paperclip.issue_detail`,
`paperclip.update_issue`, `paperclip.add_comment`, `paperclip.create_issue`,
`paperclip.agents`, `paperclip.agent_action`, `paperclip.approvals`,
`paperclip.resolve_approval`.

All Paperclip calls run from the plugin **server** (on the daemon host), so
your API key never leaves the server. The mobile client only talks to Paseo.

## Setup (one time)

1. **Create a dedicated agent + API key in Paperclip** (so mobile access is
   scoped, not your personal session). Either:
   - Paperclip UI → Agents → create e.g. `paseo-mobile` → API keys → create
     key named `paseo-mobile`, or
   - `paperclipai agent local-cli <agent-shortname> --company-id <id> --key-name paseo-mobile --no-install-skills`
     and copy the printed `PAPERCLIP_API_KEY`.
2. **Add the key to the daemon env** (the plugin server runs inside the Paseo
   daemon, so this is where the key must live):
   ```
   echo 'PAPERCLIP_API_KEY=<paste-key-here>' >> ~/.config/paseo/env
   ```
   `PAPERCLIP_API_URL` and `PAPERCLIP_COMPANY_ID` are already set there.
3. **Restart the daemon** so the plugin server picks it up:
   ```
   systemctl --user restart paseo-daemon
   # then verify:
   paseo plugin ls
   paseo plugin logs paperclip-paseo-plugin
   ```
4. **Open Paseo** (mobile or desktop) → sidebar **Paperclip**. If it shows
   "Not connected", the error text tells you which env var is missing.

## Local dev

```
npm install --no-audit --no-fund
npm run typecheck
paseo plugin reload paperclip-paseo-plugin   # or: paseo plugin install /home/x/paperclip-workspace/paperclip-paseo-plugin
paseo plugin logs paperclip-paseo-plugin
```

## Notes

- Paperclip runs in authenticated mode: unauthenticated `/api/companies`
  returns `403 Board access required`. The plugin surfaces this as
  "Not connected" with a hint instead of crashing.
- Writes (`update_issue`, `add_comment`) use the dedicated agent identity —
  they appear in Paperclip's audit trail as that agent.
