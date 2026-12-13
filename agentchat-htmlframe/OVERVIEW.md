# Agent chat + structured input

This plugin shows a live agent conversation next to a small structured input device. You tick a checklist in the frame and press Insert into composer; the summary appears in the agent's message box. You press Send yourself. Nothing in the plugin sends a prompt to the agent.

The frame is a sandboxed HtmlFrame with no external resources. It posts a narrow JSON message to the plugin, which validates it, normalizes it through a daemon RPC, and inserts the text into the embedded AgentChat composer. A round-trip ping, a close button that unmounts the frame, and aggregate counters make the bridge easy to inspect.

Requires Paseo 0.20.0 or newer on both the daemon and the app, with plugins enabled on the target daemon. Older apps show an Open agent button instead of the embedded chat.

The plugin reads the agent id you type and the checklist values you select. It sends the normalized summary to the agent only when you press Send in Paseo. It does not store message content, record prompts in telemetry, or contact outside services. Messages are capped at 4 MiB in each direction, postbacks are rate limited, repeated message ids are ignored, and every inbound message must pass schema validation.
