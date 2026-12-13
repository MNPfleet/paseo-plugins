# Tunnel Command Center

WG tunnel health dashboard with schedule-driven health checks, a rotation
coordinator using --dry-run then --confirm gating, Command Center shortcuts,
and a sidebar view. Production-grade, not a design doc.

**not deployable until BLOCKER-1 is fixed and exactly one coordinator exists**

## What it does

- Read-only tunnel health checks via shell probes (`wg show interfaces`,
  `ip link`, `curl`, `getent`) — no RPC calls to paseo-wg, no root
  operations, no secrets in logs.
- Rotation coordinator (dead code by default): dry-run plan, then confirm
  gate, snapshot before rotation, auto-revert on post-rotation health
  failure. Only becomes live when a single-owner marker exists AND the
  integration is enabled.
- Command Center shortcuts: "Tunnel Dashboard", "Tunnel Rotation Dry-run",
  "Tunnel Rotation Status".
- Sidebar item: "Tunnel Command Center" opening the dashboard surface.
- Circuit breaker: stops health checks after N consecutive failures and
  pages instead of rotating blindly.
- Dual-writer gate: refuses rotation if paseo-wg and this plugin are both
  enabled.

## Security model

- Ships INERT/DISABLED by default (`integrationEnabled: false`).
- Rotation handler is DEAD CODE unless a single-owner marker exists at
  `/home/x/.paseo/state/tunnel-command-center.single-owner`.
- Zero mutating RPCs (no rotate/switch/add/remove/deploy-host).
- Zero key-returning RPCs (no wg.keys, no wg.profile-config).
- Default to read-only shell as user `x`; no setup-wireguard.sh, no
  wg-quick, no staged-root writes, no access to paseo-wg directory.
- No second flock alongside paseo-wg's lock.
- All logs redact secrets (PrivateKey, PresharedKey, passwords, tokens).

## Install

1. Copy this plugin directory into your Paseo plugins path or install via
   `paseo plugin install <directory>`.
2. Do NOT enable the plugin. It ships disabled by default.
3. Set `integrationEnabled=true` in the plugin's host-scoped settings only
   after per-host approval (see below).

## Per-host approval

Before enabling rotation on any host:

1. Confirm `paseo-wg` is NOT enabled on the same host (dual-writer gate
   will refuse rotation if both are enabled).
2. Create the single-owner marker:
   `touch /home/x/.paseo/state/tunnel-command-center.single-owner`
3. Set `integrationEnabled=true` in plugin settings.
4. Verify with `paseo plugin ls` that only one rotation coordinator is
   active.

## Rollback

Rollback restores pre-rotation state files (wg-rotate.last,
wg-rotate.cooldown-ts, wg-rotate.dead, wg-projects.json) from the latest
snapshot under
`/home/x/.paseo/state/tunnel-command-center-snapshots/`.

Rollback does NOT invoke any RPC or mutate WireGuard interfaces. Host-level
WireGuard remediation (sudoers, keys, setup-wireguard.sh) is an external
gate requiring a separate explicit GO.

## Uninstall

1. Disable the plugin: `paseo plugin disable tunnel-command-center`
2. Remove the plugin: `paseo plugin remove tunnel-command-center`
3. Delete state files if desired:
   - `/home/x/.paseo/state/tunnel-command-center-settings.json`
   - `/home/x/.paseo/state/tunnel-command-center-circuit-breaker.json`
   - `/home/x/.paseo/state/tunnel-command-center-snapshots/`
4. The plugin never modifies `/etc/wireguard`, staged-root, or
   `wg-rotate.lock`, so no WireGuard cleanup is needed.

## Requirements

- paseo >= 0.20.0
- Node.js >= 20
