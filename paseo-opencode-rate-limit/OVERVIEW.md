OpenCode Rate Limit Isolation for Paseo

This plugin gives each Paseo project its own dedicated OpenCode proxy instance, so each project gets a separate rate limit bucket from OpenCode's free tier.

OpenCode's free tier rate limits are tracked per outbound IP address (and per account when logged in). Without isolation, all Paseo projects share the same rate limit bucket — one project hitting the limit blocks them all. This plugin solves that by running a dedicated OpenCode proxy per project, each on its own port and (optionally) its own network interface/IP.

How it works

1. Register a project with `opencode-rate-limit.assign-project` — the plugin allocates a port and starts a dedicated OpenCode proxy process for that project.
2. The proxy forwards chat/completions requests to `opencode run --model <model>`, using OpenCode's free gateway models.
3. Point Hermes (or any OpenAI-compatible client) at the project's proxy URL: `http://<ip>:<port>/v1/chat/completions`.
4. Each project's proxy runs independently — rate limit exhaustion in one project does not affect others.

Available options

- `port` — the port the project's proxy listens on (auto-assigned if not specified)
- `ip` — the network interface/IP to bind to (defaults to 0.0.0.0; use a specific IP for true outbound IP isolation)
- `model` — the default OpenCode free model for the project's proxy
- `auto_start` — whether to start the proxy automatically when the project is assigned

Known limits

- True outbound IP isolation requires multiple network interfaces, VPNs, or separate machines. A single machine with one public IP will still share the same outbound IP across all project proxies, though each project still gets its own process and port isolation.
- Each proxy process consumes memory and CPU. Running many concurrent proxies may affect host performance.
- This plugin does not manage OpenCode accounts or authentication. OpenCode free models require the `opencode` CLI to be installed and working locally.
