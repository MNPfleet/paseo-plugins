# Autonomous Workspace Swarm

Cross-agent coordination for Paseo. Agents join named **seats** in a **swarm**, exchange durable ordered mail, claim work from a shared task board, and report to a protocol seat - with leader election, fencing, Stop guarantees and daemon-restart recovery built in.

Requires **Paseo >= 0.20.0**.

## What it contributes

| Surface | Contribution |
| --- | --- |
| Agent tools | `swarm_join`, `swarm_status`, `swarm_mail_send`, `swarm_mail_read`, `swarm_mail_ack`, `swarm_task_create`, `swarm_task_claim`, `swarm_task_complete`, `swarm_task_fail`, `swarm_propose`, `swarm_vote`, `swarm_heartbeat`, `swarm_stop`, `swarm_report` |
| Hooks | Adds the swarm toolset and a coordination note to new/opened agents; tracks turns for the Stop path; releases seats when agents archive or close |
| Dashboard | A **Swarm** screen and sidebar item: seats, leader term/fence, mail backlog, tasks, proposals, aggregate metrics, emergency stop |
| RPCs | `swarm.list`, `swarm.create`, `swarm.status`, `swarm.mail.list`, `swarm.metrics`, `swarm.stop`, subscription `swarm.events` |

## Install

```bash
# 1. Install (trusts the plugin on this host; reads paseo-plugin.json)
paseo plugin install /home/x/2BFD-AF42-command/plugins/autonomous-workspace-swarm

# 2. Enable it
paseo plugin enable autonomous-workspace-swarm

# 3. Reload the daemon so the plugin process starts
paseo reload
```

Installing is immediate and runs the plugin process. Treat it like running code: review the source first.

### Per-host approval

Paseo plugins are installed per daemon host. On each host:

1. `paseo plugin install <source>` installs for the current daemon home (`~/.paseo` unless `--home`/`--host` is passed).
2. The daemon owner approves the install (the CLI prompt is the approval surface).
3. Clients connected to that daemon refresh/reconnect to pick up the new screen.

The plugin never enables itself and never writes to another host's configuration.

### Configuration

Settings are **host-scoped** (`autonomous-workspace-swarm`, version 1) and applied when the plugin process starts; `paseo reload` applies changes. Every value is a limit, boolean or **path** - the plugin has no secret fields. If a future integration needs a credential, it takes a path to the file and reads it at use time.

| Setting | Default | Meaning |
| --- | --- | --- |
| `maxSeatsPerSwarm` | 12 | Hard cap on seats per swarm |
| `maxMailBacklog` | 2000 | Unacked mail before senders get backpressure |
| `maxMessageBytes` | 65536 | Largest mail body |
| `leaseTtlMs` / `heartbeatMs` | 30000 / 10000 | Seat + leader lease TTL and renewal cadence |
| `rotationIntervalMs` | 60000 | Leader tick cadence |
| `stopGraceMs` | 30000 | How long Stop waits before the fallback |
| `rateLimitPerMinute` | 120 | Per-seat tool and mail-send budget |
| `maxInflightTasksPerSeat` | 2 | Task claims one seat may hold |
| `allowedWorkspaceRoots` | `[]` | The only directories the swarm may spawn into or read |
| `defaultProvider` | `""` | `provider/model` for spawned seats; empty disables spawning |
| `spawnBackground` | false | Spawned seats as background agents |
| `maxSpawnedAgentsPerSwarm` | 8 | Spawn cap per swarm |
| `protectedSeats` | `["ellis"]` | Seats never archived automatically |
| `paseoMailDataDir` | null | Optional read-only bridge to the Paseo Mail data directory (path) |
| `schedulerEnabled` / `paseoBin` | false / `paseo` | Opt-in daemon schedule adapter via the `paseo` CLI |

## Using it

1. Open **Swarm** in the sidebar and press **+ New swarm** (a human creates the first swarm).
2. Create an agent in Paseo as usual. It receives the `swarm_*` tools.
3. The agent calls `swarm_join` with a seat name, e.g. `ellis`, `builder-1`, `reviewer`.
4. Agents exchange `swarm_mail_send` / `swarm_mail_read` / `swarm_mail_ack`, claim tasks with `swarm_task_claim`, and close them with `swarm_task_complete`.
5. Seats that need more help open a `spawn` proposal (`swarm_propose`); the leader tick executes accepted proposals by spawning a seat (when `defaultProvider` is set).

## Safety model

The six non-negotiables are implemented and tested:

1. **Distributed locking / leader election** - `server/leases.ts` + `server/files.ts`. O_EXCL lock creation, lease expiry with takeover, and a monotonic fencing token. Every leadership-dependent write is refused when the record moved past it (`assertCurrent`).
2. **Failure-domain isolation** - seats are separate agents; a seat can only address mail as itself, claim bounded tasks, and propose (never directly apply) changes. Accepted decisions are applied only by the leader and only within this installation's ownership. `allowedWorkspaceRoots` + `resolveWithinRoots` (with symlink resolution) block path escapes from agent input; no agent input ever reaches a shell or daemon config.
3. **Guaranteed Stop** - every background task and turn is registered in `server/stop.ts`. Stop aborts the signal, waits `stopGraceMs`, then runs the fallback: interrupt the agent, wait, and archive only if the ledger proves this installation owns it and the seat is not protected. Survivors are counted as orphans and surfaced, never silently dropped.
4. **Sequenced mail ordering** - `server/mailbox.ts`. Ordering is `(Lamport, senderSeq, sentAt, seat, nonce)`; wall clock alone never decides. Each send is fsynced before ack, ids deduplicate delivery, and rotation mail must carry the leader term + fencing token. Queued mail survives daemon restarts.
5. **No duplicate or stolen seats** - `server/seats.ts` + `server/spawner.ts`. One live agent per seat is enforced by a per-seat file lock and generation counter; a second Ellis is refused, and an existing agent with matching daemon metadata is adopted instead of duplicated. Archiving requires a matching ownership-ledger record, installation id, and a non-protected seat.
6. **Secrets are paths only** - settings have no secret fields; `assertNoSecretValues` rejects secret-looking agent payloads; `server/redact.ts` scrubs logs. The plugin never logs mail bodies or environment values.

Additionally: every durable write is an fsync'd append or an atomic rename (`server/journal.ts`, `server/files.ts`), rate limits and bounded queues apply backpressure instead of growing memory, and all errors cross to agents as structured `{code, message, retryable}` values.

## Rollback

```bash
paseo plugin disable autonomous-workspace-swarm
paseo reload
```

The plugin stops and its tools/screen disappear. If you upgraded from a previous revision, `paseo plugin update autonomous-workspace-swarm` lets you review and return to an earlier revision. Disabling never deletes state.

## Uninstall

```bash
paseo plugin disable autonomous-workspace-swarm
paseo plugin remove autonomous-workspace-swarm
paseo reload
paseo plugin ls    # verify the entry is gone
rm -rf "${PASEO_HOME:-$HOME/.paseo}/plugin-data/command/swarm"
```

Removing the plugin leaves state behind on purpose; delete the data directory to forget swarms, seats and queued mail. Agents previously spawned by the plugin are ordinary Paseo agents - archive or delete them with Paseo if you no longer want them.

## Recovery and operations

- State lives in `$PASEO_HOME/plugin-data/command/swarm/` as append-only JSONL logs plus snapshots. On restart the engine replays them: queued mail, seats, tasks and proposals come back.
- A restart never duplicates an agent: spawns use deterministic idempotency keys and daemon metadata, and startup adopts matching agents instead of creating new ones.
- Leader leases expire, so a crashed daemon does not wedge a swarm; the next process takes over with a higher term and fence.

## Development

```bash
npm install
npm run typecheck
npm test
```

- Unit + integration tests: `test/*.test.ts` (leases, mailbox ordering/recovery, seats, tasks, rotation, Stop protocol, limits/guards/redaction, spawner ownership, engine recovery).
- Load smoke: `npx vitest run test/load-smoke.test.ts --reporter=verbose` prints a `LOAD_SMOKE {...}` line with latency percentiles, fd delta and RSS delta for 50 concurrent mixed calls.

## Known limits

- Paseo 0.20.0 exposes no schedule API to plugins. Recurring coordination runs on the plugin's own cadence driver; the optional `DaemonScheduler` shells out to `paseo schedule` only when `schedulerEnabled` is true.
- The Paseo Mail bridge is read-only and disabled unless `paseoMailDataDir` is set. Swarm mail is the plugin's own durable store; it does not write into the mail plugin's data.
- Settings apply on plugin start/reload, not live.
