# paseo-wg

WireGuard (wg) dashboard and autoresume plugin for Paseo. Exposes the host's WireGuard exit-node rotation infrastructure as plugin surfaces and RPCs so any agent can check tunnel status, rotate profiles, and resume errored agents after a peer switch.

## What it does

- Shows the active WireGuard interface, handshake verdict (stable/unstable/unknown), public IP, and all staged profiles (wg0–wg11).
- Rotates to the next WireGuard profile or switches to a named profile, with pre-flight and post-flight verification.
- Resumes Paseo agents stalled by transient errors after a WireGuard change (same logic as the `resume.py` autoresume hook).
- Provides RPCs for daemon-side WG control and agent resume, callable from any agent or plugin.

## How it works

The server entry runs on the Paseo daemon and executes the host's existing WireGuard scripts (`wg show`, `setup-wireguard.sh`, `wg-rotate.sh`) and the Python autoresume module (`resume.py`) directly. The client entry renders React Native surfaces showing status and controls, and registers a sidebar item, a workspace panel, and Command Center entries.

## Setup

No extra setup is required beyond the host's existing WireGuard configuration:
- `~/.local/bin/wg-rotate.sh` and `/home/x/setup-wireguard.sh` must be present (they already are on this host).
- `~/.config/opencode/scripts/staged-root/` must contain the staged `wgN.conf` profiles.
- The `resume.py` module at `~/2BFD-AF42-engineering/resume.py` is used for agent autoresume.

Daemon version 0.11.2 or later is required.

## Capabilities

- `wg.status` — current tunnel state, active interface, verdict, public IP, profile list.
- `wg.rotate` — rotate to the next WireGuard profile (round-robin, skips dead profiles, honors cooldown).
- `wg.switch` — switch to a specific profile (wg0 through wg11).
- `wg.profiles` — list all staged profiles with config presence.
- `wg.resume-agents` — discover and resume errored/idle Paseo agents after a WG change.
- `wg.agent-status` — get the status of a specific agent by id.

Surfaces and entries: `wg-dashboard` surface, `WireGuard` sidebar item, `WireGuard Dashboard` Command Center item, per-workspace `WireGuard` panel.
