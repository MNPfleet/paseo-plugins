> **This is a prototype / template, not a product feature.** It is meant to be kept installed and ready: when a feature needs "an embedded page that feeds structured input into an agent chat", start from here and customize:
> - `client/frame-html.ts` - the embedded page itself,
> - `shared/bridge.ts` (and `bridge-core.ts`) - the message schema between page and plugin,
> - `client/csp.ts` - what the page may load,
> - the composer controls / footer / panel in `client/`.
> Nothing here auto-sends: the human always presses Send.

# AgentChat + HtmlFrame plugin

A Paseo plugin that puts a live agent conversation and a structured input device in one screen. The HtmlFrame checklist posts a bounded JSON message to the plugin; the plugin validates it, normalizes it through a daemon RPC, and inserts the result into the embedded AgentChat composer. **The human presses Send.** Nothing in this plugin sends a prompt to the agent.

This lane built the source only. It did **not** install or enable the plugin; that needs a separate explicit GO. See `EVIDENCE.md` for the before/after `paseo plugin ls` snapshots and every verification command.

## Requirements

- Paseo daemon **>= 0.20.0** (`requirements.paseo: ">=0.20.0"` applies to both daemon and app).
- The Paseo app must export `AgentChat` and `HtmlFrame` (0.20.0 or newer). Older apps get a graceful fallback: an "Open agent" button when `AgentChat` is missing, and a notice when `HtmlFrame` is missing.
- Plugins must be enabled on the target daemon. `pluginsEnabled` is a **per-daemon** root switch in `<daemon home>/config.json`; a missing field means `false`. Check it before installing: `paseo daemon status --json` gives `home`, then read that `config.json`.

Plugins are trusted, unsandboxed code. Backend code can reach the daemon machine's files, processes, credentials, and network. Only install from a source you have read and on a daemon you are authorized to change.

## How the loop works

```
HtmlFrame checklist / ping
  -> window.parent.postMessage(value, "*")        (frame, narrow allowlist, <=4 MiB)
  -> HtmlFrame onMessage                           (plugin client)
  -> Zod frameMessageSchema.safeParse              (unknown types / extra fields rejected)
  -> dedupe + token bucket                         (idempotent + backpressure)
  -> normalizeRpc (daemon)                         (re-validate, sanitize, 5 s timeout)
  -> client.composers({ agentId })[0].insertText   (embedded AgentChat composer)
  -> composer.focus()                              (focus only)
  -> HUMAN PRESSES SEND IN AGENTCHAT
```

`frame.ready` announces the page first so a late-registered host listener still sees it; the host answers with `ref.postMessage`. `frame.ping` exercises a full round trip without touching a composer. `frame.cancel` unmounts the frame via `active={false}`. The page reads `document.documentElement.dataset.paseoPlatform` (`ios`, `android`, or `web`) and reports it in its messages.

## Install (requires explicit GO)

Install into one daemon by path, keeping the runtime id:

```bash
paseo plugin install /home/x/2BFD-AF42-command/plugins/agentchat-htmlframe --id agentchat-htmlframe
paseo plugin ls agentchat-htmlframe
paseo plugin reload agentchat-htmlframe   # after any source edit
paseo plugin logs agentchat-htmlframe
```

If `pluginsEnabled` is `false` or missing, get permission before changing it, set the root field to `true`, keep the rest of `config.json`, then run `paseo reload --json` and confirm `appliedPaths` contains `pluginsEnabled`. With `pluginsEnabled=true`, `paseo plugin install` executes immediately — do not run it until the GO is given.

### Per-host approval

Installation and trust are per daemon, not global:

- Local daemon: the commands above.
- Remote daemon: put `--host <url>` **before** the subcommand, for example `paseo --host https://daemon.example:6767 plugin install <path> --id agentchat-htmlframe`. The remote daemon's `config.json` must be edited on that machine (or via Settings → Plugins → Enable plugins); `paseo reload --host <url>` reloads the remote config but does not edit it.
- Each connected app checks `requirements` independently. A daemon at 0.20.0 with an older app shows incompatibility in Settings → Plugins. Mobile apps may lag the daemon.
- With several hosts running the plugin, Paseo shows its screen once and adds a host picker. It does not fall back when the selected host is offline; an agent id resolves on the selected host.

## Usage

1. Open **Agent chat + structured input** from the sidebar or Command Center (`Open agent chat with structured input`).
2. Enter an **agent id** in the field. The embedded `AgentChat` shows that agent's live conversation with `composer={{ controls: "none" }}`.
3. Tick the checklist items, optionally add a short note, and press **Insert into composer**. The summary appears in the AgentChat text box. Press **Send** there when you are ready.
4. **Round-trip ping** checks the `postMessage` -> `onMessage` -> `ref.postMessage` path. **Close frame (unmount)** sets `active={false}` and unmounts the frame; **Reopen frame** mounts it again.
5. **Reset counters** clears the client counters; **Refresh daemon stats** reads aggregate RPC counters. Both display counts only.

If the app predates `AgentChat`, use **Open agent** instead. If it predates `HtmlFrame`, the screen explains that an update is needed.

## Modern surfaces

The plugin also registers the following on Paseo 0.21.2+ clients:

- **Settings screen** (Settings → Plugins → cog): toggle the bridge status panel and set a default agent id, saved per host.
- **Composer controls**: "Insert checklist" and "Needs review" controls in every agent, draft, and new-workspace composer. Review is saved to the agent's metadata.
- **Chat footer**: a per-agent row at the bottom of each running agent's chat showing the last structured-input insertion; press it to open that agent's chat screen.
- **Workspace panel**: a "Structured input" workspace tab that inserts a starter checklist into the focused agent's composer by reference.
- **Actions and keybindings**: `Mod+Shift+S` opens the structured input screen; `Mod+Shift+C` inserts a checklist into the focused agent's composer. Both are also Command Center rows and can be re-bound in Settings → Shortcuts.
- **Timeline**: each insertion appends a daemon-pushed plugin row to the agent's timeline, rendered as a "Structured input inserted" chip.

These surfaces are additive: the frame-to-composer bridge and its safety limits are unchanged.

## Safety and limits

- **CSP:** `resourceDomains` and `connectDomains` are both explicitly empty. The document is fully self-contained. A validator rejects IP literals, wildcards, quoted entries, paths, queries, fragments, `http`, `ws`, and schemes without a host; only explicit `https` (resources) and `https`/`wss` (connect) origins with a dotted hostname are accepted.
- **4 MiB per message** in both directions, enforced on JSON byte length before parse and before `ref.postMessage`.
- **Narrow allowlist:** every inbound value must pass Zod `frameMessageSchema`. Only `checklist.submit` can reach a composer. Unknown types, extra fields, and out-of-range values are rejected. No auto-send, no prompt API, no agent tool call.
- **No frame capabilities:** no storage, cookies, popups, forms, downloads, or navigation are used in the frame document, and no external resource can load.
- **Backpressure:** token bucket (12 tokens, 6/s refill), bounded 512-id LRU dedupe shared across remounts, 5 s RPC timeout. Structured errors expose fixed codes, never payloads or secrets.
- **Telemetry:** aggregate counters and latency only. No prompt text, note text, agent ids, or host identifiers are recorded or logged.
- **No secrets in `html`:** `FRAME_HTML` is a static literal with no runtime interpolation and no environment access.

## Rollback

```bash
paseo plugin disable agentchat-htmlframe   # stop it; source and settings are kept
paseo plugin ls agentchat-htmlframe        # confirm status
# after fixing source in the local folder:
paseo plugin reload agentchat-htmlframe
# or restore the previous source revision in the folder and reload again
paseo plugin enable agentchat-htmlframe
```

A failed reload stays failed: read `paseo plugin ls` and `paseo plugin logs agentchat-htmlframe`, fix the source, typecheck, and reload again. Do not restart the daemon to load a change; it can stop the agent doing the work.

## Uninstall

```bash
paseo plugin remove agentchat-htmlframe
paseo plugin ls agentchat-htmlframe   # no row for this id
```

`remove` keeps the local development folder and deletes the managed installation and its saved settings. Removing the plugin also removes its screens, sidebar item, Command Center item, and RPC handlers. To disable plugins entirely on that daemon, set `pluginsEnabled` to `false`, run `paseo reload --json`, and verify `paseo plugin ls` reports the plugins as disabled.

## Development and verification

```bash
npm install
npm run typecheck
node --no-warnings --import ./tests/register.mjs --test tests/bridge-core.test.mjs
node --no-warnings --import ./tests/register.mjs tests/load-smoke.mjs
```

`tests/register.mjs` is test-only; it lets Node import the plugin's extensionless TypeScript specifiers. The plugin source is unchanged for Paseo's bundler. The load smoke exercises 50 concurrent message round trips plus backpressure, replay idempotency, double-mount idempotency, and the 4 MiB guard. Full command output is in `EVIDENCE.md`.
