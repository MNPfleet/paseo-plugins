# paseo-wg — SENSITIVE INFRASTRUCTURE CODE

> **Handle with care.** This plugin rotates WireGuard tunnels for every
> live agent on the host (exit-node rotation via sudo'd wg-rotate tooling).
> It is imported into this private repo for preservation and audit only.
>
> - Do **not** enable it alongside another coordinator (see
>   `tunnel-command-center`; exactly one writer may own rotation).
> - Do **not** run rotation (`wg.rotateRpc` confirm) without an explicit
>   owner GO and the single-owner designation recorded by the owner.
> - Prefer `--dry-run` equivalents and read-only status checks by default.
> - Owned in CODEOWNERS by the repo owner only.
