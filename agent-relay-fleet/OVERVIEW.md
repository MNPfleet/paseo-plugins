# Agent Relay Fleet

Agent Relay Fleet keeps a small, explicit registry of Paseo agent seats and routes work to them
without guessing. A seat is either a CEO seat or a relay-only seat. Relay messages can go to any
active seat. Lane work goes only to the single active CEO seat, so a relay-only seat cannot
accidentally become a worker.

The plugin is for operators who already run Paseo agents and want a durable record of which agent
is which seat, across the local host and approved remote hosts. It does not create agents or
choose models. Create the agents in Paseo, then register their agent IDs as seats.

## How it works

Each send is checked in the target agent's logs. The plugin writes the prompt to a private
temporary file, sends it with `paseo send --no-wait`, waits briefly, then looks for an
`ARF-ACK <marker>` reply from the target. A send that the daemon accepted but the agent did not
acknowledge is reported as `activity` or `unverified`, never as delivered. The plugin never
resends automatically.

A seat registry, idempotency receipts, and host approvals live in a private data directory.
Writes are atomic, state files are readable only by the current user where the platform supports
it, and corrupt files are reported instead of silently reset.

## Setup

The plugin needs Paseo 0.18.2 or newer. The full fleet screen, including host approvals and health,
needs Paseo 0.20.0 or newer. On 0.19.x the plugin runs in basic CLI mode.

The local host is always allowed. Before the plugin will call the Paseo CLI against a remote host,
that host must be approved in the Hosts tab. A remote host cannot be revoked while a live seat
still uses it.

Settings cover the data directory, CLI path, timeouts, acknowledgement polling, message size,
concurrency, rate limiting, telemetry, and strict acknowledgement. Host approvals are managed
separately in the Hosts tab.

At most one non-retired seat may use a label beginning with `Ellis`. Replacing a retired Ellis
seat requires pointing at the retired seat explicitly, so a duplicate Ellis seat cannot be created
by accident.

## Data and limits

The plugin stores seat records, hashed idempotency receipts, host approvals, and local telemetry
counters. Receipts never contain message text. Telemetry never contains labels, agent IDs, raw
host endpoints, prompts, or CLI output. Prompts are written to short-lived private files and
removed after the send.

Acknowledgement depends on the target agent following the reply instruction. If it does not, the
result is `activity` or `unverified`. Remote use depends on the local Paseo CLI reaching that host.
The plugin never archives, stops, or deletes another agent.
