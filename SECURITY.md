# Security policy

## Scope

The custom Paseo plugins in this repository. This is a private development
repository; do not open public issues for vulnerabilities.

## Reporting

Report suspected vulnerabilities privately to the repo owner (MNPfleet)
through GitHub's private vulnerability reporting, or any private channel
already established with the owner. Include: affected plugin, impact,
reproduction steps, and whether any host/agent data was exposed.

Please do not publish details, PoCs, or agent/host internals until a fix
is available and the owner agrees to disclosure.

## Supported versions

Only the `main` branch of this repository is supported. Plugins are
consumed by installing from a reviewed checkout; there are no long-term
support branches.

## Known boundaries (by design)

- Guard hooks and CI checks are detective/preventive, not proof of safety;
  server-side branch protection requires GitHub Pro on this private repo.
- Lane B (`agent-relay-fleet`) load evidence uses an in-memory CLI double
  for the send path plus a read-only live smoke; live send remains unproven.
- Lane A (`tunnel-command-center`) rotation is dead code: zero paseo-wg
  RPCs, no root operations, gated by a single-owner marker that does not
  exist. Do not wire RPCs without coordinator + owner GO.
- Synthetic secret fixtures in redaction tests (`autonomous-workspace-swarm`)
  are allowlisted in `.gitleaks.toml` and are not real credentials.
