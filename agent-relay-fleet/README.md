# Agent Relay Fleet

A Paseo plugin for running a small fleet of CEO and relay-only agent seats across one or more
Paseo hosts. It keeps a durable seat registry, sends relay messages to relay seats, routes lane
work only through a CEO seat, and verifies every send by reading the target agent's logs.

The plugin is deliberately conservative: it never archives, stops, or deletes another agent,
never resends automatically, and treats `paseo send` acceptance as "accepted", not "processed".

## Requirements

- Paseo `>=0.18.2` (declared in `paseo-plugin.json`).
- Full fleet UI (Hosts and Health tabs) requires Paseo `>=0.20.0`.
- On Paseo `0.19.x` the plugin runs in basic CLI mode: seat registration, relay, lane dispatch,
  verification, and purge remain available through the server RPCs, while the Hosts and Health
  tabs are hidden.
- The `paseo` CLI must be on `PATH`, or `paseoCliPath` must point at it.
- Remote hosts must be reachable by the local Paseo CLI and explicitly approved before use.

## Install

Install from the local checkout. Do not enable the plugin until the operator has reviewed it.

```sh
paseo plugin install /home/x/2BFD-AF42-command/plugins/agent-relay-fleet
paseo plugin ls agent-relay-fleet
```

If the plugin is disabled after installation, enable it explicitly:

```sh
paseo plugin enable agent-relay-fleet
```

This repository is not published to npm or a plugin registry, so the local path is the supported
install source.

## First run

1. Open **Agent Relay Fleet** from the sidebar.
2. In **Seats**, scan the local host or an approved remote host to list live Paseo agents.
3. Register a CEO seat first. The seat label must be unique, the agent must exist, and the agent
   must not be archived.
4. Register relay seats for relay-only agents.
5. Use **Relay** to send a relay message to one relay seat, or **Dispatch lane work** to route
   work to the single active CEO seat.

The plugin does not create Paseo agents. Create the agents with Paseo first, then register their
agent IDs here.

### Ellis seats

At most one non-retired seat may have a label that begins with `Ellis` (for example `Ellis`,
`Ellis Prime`, or `Ellis-2`). Registering a second one fails with `DUPLICATE_ELLIS_SEAT`.

To replace a retired Ellis seat, pass the retired seat's ID as `replacesSeatId`. The replacement
is explicit; the plugin never overwrites or silently reuses an Ellis record.

## Per-host approval

`local` is always approved and is never stored in the approval file.

Remote hosts must be approved before the plugin calls `paseo` against them. Approve a host in the
**Hosts** tab, or through the `arf.host.approve` RPC. Approvals are stored in
`<dataDir>/hosts.json`; they are intentionally separate from plugin settings because the
server-side settings handle is read-only.

A host cannot be revoked while a non-retired seat still references it (`HOST_IN_USE`). Retire or
move those seats first. Revoking approval does not touch the remote host or its agents.

## Delivery verification

Every send follows the same sequence:

1. Read a baseline of the target agent's logs.
2. Write the prompt to a `0600` temporary file inside the plugin data directory.
3. Run `paseo send <agentId> --prompt-file <file> --no-wait --behavior <queue|steer|interrupt> --json`.
4. Run a bounded `paseo wait` so the target has a chance to process the message.
5. Poll `paseo logs <agentId> --json --tail 100` until the assistant log contains the per-send
   marker `ARF-ACK <marker>` or the acknowledgement window closes.

The prompt asks the target to reply with `ARF-ACK <marker>`. Verification results are:

- `ack`: an assistant message contains the exact marker.
- `activity`: new log items appeared, but no matching assistant acknowledgement was found.
- `unverified`: no new items were observed in the window.

`accepted` from `paseo send` only means the daemon accepted the message. It does not mean the
agent processed it. The plugin never retries a send automatically; the caller decides whether to
retry, and the idempotency key makes an accidental retry safe.

Set `strictAck` in settings, or pass `strictAck` on an individual request, to turn anything other
than `ack` into a `DELIVERY_UNVERIFIED` error. The receipt is still recorded, so a replay reports
the same outcome instead of sending twice.

### Interrupts

`behavior: "interrupt"` requires `urgent: true` and a non-empty `urgentReason`; otherwise the
request fails with `INTERRUPT_REQUIRES_URGENCY`. For non-urgent coordination with another agent,
use Paseo Mail instead of interrupting it.

## Lane policy

- `arf.relay.send` may target any active seat, including relay-only seats.
- `arf.lane.dispatch` may target only a CEO seat.
- If no `seatId` is supplied, lane dispatch uses the single active CEO seat.
- No active CEO seat returns `NO_CEO_SEAT`.
- More than one active CEO seat returns `AMBIGUOUS_CEO_SEAT` and requires an explicit `seatId`.

Lane work is never dispatched to a relay-only seat; that returns `ROLE_POLICY_VIOLATION`.

## Seat lifecycle

- `active`: may receive messages.
- `paused`: retained but cannot receive messages until resumed.
- `retired`: retained for history and replacement references; cannot receive messages.
- Removal: only a retired seat can be removed, and only with `confirm: true`.

Verify refreshes the seat's runtime status from `paseo inspect` and records whether the agent is
missing or archived. Verification never changes the agent.

## Settings

Settings are host-scoped and validated by the plugin schema.

| Setting | Default | Purpose |
| --- | --- | --- |
| `dataDir` | `~/.paseo/agent-relay-fleet` | Private state directory. Refuses roots, home directories, and broad system paths. |
| `paseoCliPath` | `paseo` | CLI executable. |
| `paseoHome` | unset | Optional `PASEO_HOME` for the CLI. |
| `cliTimeoutMs` | `30000` | Timeout for each CLI call. |
| `waitTimeoutMs` | `30000` | Bounded `paseo wait` after a send. |
| `ackTimeoutMs` | `30000` | Acknowledgement polling window. |
| `pollMs` | `750` | Delay between log polls. |
| `maxMessageChars` | `20000` | Maximum relay message length. |
| `telemetryEnabled` | `true` | Local JSONL telemetry. |
| `receiptTtlMs` | `86400000` | Idempotency receipt lifetime (24 hours). |
| `maxConcurrent` | `4` | Maximum concurrent CLI calls. |
| `maxQueue` | `100` | Maximum queued CLI calls before `BACKPRESSURE`. |
| `ratePerSecond` | `8` | CLI call rate limit. |
| `strictAck` | `false` | Require an `ack` result for every send. |

Host approvals are not settings. They are managed in `hosts.json` through the Hosts tab.

## Data and privacy

The plugin stores state under `dataDir`:

- `seats.json`: seat registry.
- `receipts.json`: idempotency receipts. Each receipt stores a SHA-256 request hash, never the
  message text.
- `hosts.json`: approved remote hosts.
- `telemetry.jsonl` and rotated files: local operational counters.
- `tmp/`: short-lived `0600` prompt files, removed after each send.
- `locks/`: short-lived cross-process lock directories.

Directories are created `0700` and files `0600` where the platform supports POSIX modes. Writes
are atomic (temporary file plus rename) with a `.bak` copy of the previous document. Corrupt
state files return `REGISTRY_CORRUPT`, `RECEIPTS_CORRUPT`, or `HOSTS_CORRUPT`; the plugin refuses
to reset them silently.

Telemetry contains event names, outcomes, seat UUIDs, roles, delivery kind, durations, queue
depth, and a truncated SHA-256 host reference. It does not contain labels, agent IDs, raw host
endpoints, prompts, message text, CLI stderr, or secrets.

## Version gating

The plugin reads the daemon version from `paseo status --json`, falling back to `paseo --version`.
Results are cached for 60 seconds, or 10 seconds when degraded.

- `<0.18.2`: unsupported; registration and delivery are refused with
  `PASEO_VERSION_UNSUPPORTED`.
- `>=0.18.2` and `<0.20.0`: basic CLI mode.
- `>=0.20.0`: full mode, including the Hosts and Health tabs.

An unparsable daemon version fails closed rather than assuming the CLI is new enough.

## Rollback

1. Disable the plugin: `paseo plugin disable agent-relay-fleet`.
2. Install the previous reviewed checkout or version with `paseo plugin install <source>`.
3. Re-enable it with `paseo plugin enable agent-relay-fleet`.

Seat, receipt, and host files are versioned JSON documents and are not deleted by disable,
reinstall, or rollback. If a rollback needs a clean slate, use the Health tab's purge flow first;
purge deletes only known plugin files and leaves unknown files in place.

## Uninstall

1. Retire any seats that should not remain in the registry.
2. Disable the plugin: `paseo plugin disable agent-relay-fleet`.
3. Remove it: `paseo plugin remove agent-relay-fleet`.
4. Optionally purge plugin data before removal, from the Health tab (type `PURGE`), or delete the
   data directory after removal: `rm -rf ~/.paseo/agent-relay-fleet`.

Uninstalling the plugin does not archive, stop, or delete any Paseo agent. It does not remove
agents, workspaces, or remote hosts.

## Development

```sh
npm install
npm run typecheck
npm run lint
npm run build
npm test
npm run test:load
npm run test:live   # opt-in read-only live-CLI smoke (see below)
```

`npm run lint` is `tsc --noEmit --noUnusedLocals --noUnusedParameters`; `npm run build` compiles
to `dist/` via `tsconfig.build.json`.

`npm test` runs the unit and service tests with the Node test runner. `npm run test:load` runs a
50-concurrent relay smoke against an in-memory CLI double and asserts that peak CLI concurrency
stays at or below 4.

The unit/load tests never contact a live Paseo daemon and never touch the real plugin data
directory. Separately, `npm run test:live` is an opt-in, read-only live-CLI smoke: it drives the
production service with the real `paseo` executable (health version probe + 50 concurrent
agent scans against a throwaway temp registry; registers no seats and sends no mail).
The CLI allowlist is limited to `ls`, `inspect`, `send`, `logs`, `wait`, and `status`; archive, stop,
delete, and other destructive commands are rejected before a process is spawned.

## Known limits

- Acknowledgement depends on the target agent following the `ARF-ACK <marker>` instruction. An
  agent that ignores it produces `activity` or `unverified`, not `ack`.
- Remote operations depend on the local CLI's ability to reach the remote host.
- `paseo wait` is bounded; a long-running target turn can outlast the window. Log polling still
  uses the configured acknowledgement window.
- The plugin does not create agents, choose models, or manage workspaces.
