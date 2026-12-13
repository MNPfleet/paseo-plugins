# Overview

Autonomous Workspace Swarm turns a Paseo daemon into a coordinated multi-agent workspace.

## Concepts

- **Swarm** - a coordination group with its own durable state (seats, mail, tasks, proposals, leader).
- **Seat** - a named role slot (`ellis`, `builder-1`, `reviewer`). One live agent per seat, one seat per agent per swarm. Seats have generations and leases.
- **Leader** - the seat holding the swarm's file lease. It alone serves rotation decisions, and every decision carries the leader's term and fencing token.
- **Mail** - durable, totally ordered messages between seats/roles/agents. Ordering is Lamport-first; wall clock only breaks ties. Sends are fsynced before acknowledgement and deduplicated by id.
- **Task board** - durable work items with exclusive, lease-based claims, attempt limits and idempotent completion.
- **Proposal** - a quorum decision (rotate, assign, spawn, archive, policy) bound to the leader term that created it.

## Flow

1. A human creates a swarm in the dashboard.
2. Agents call `swarm_join` with a seat name; the seat registry serializes the claim, so two agents can never both become Ellis.
3. Agents coordinate with mail, claim tasks, and report to `seat:ellis`.
4. A leader is elected per swarm on the plugin cadence; it renews its lease, expires stale proposals, decides quorate ones and executes accepted spawn proposals (idempotently, with adoption on restart).
5. On Stop, background work aborts, tasks are cancelled, the seat is released, and anything that ignores the abort is interrupted - then archived only if the ownership ledger proves it belongs to this installation and the seat is not protected.

## Durability

Every state change is an fsync'd JSONL append or an atomic rename. Snapshots compact the logs. On restart the engine replays them, so queued mail and open seats survive a daemon restart, and spawn intents are adopted rather than duplicated.
