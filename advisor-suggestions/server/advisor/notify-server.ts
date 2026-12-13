import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

/**
 * Minimal stdlib MCP server exposing ONE tool — notify — so any injected
 * agent can post an info card into its own chat mid-turn. No SDK dependency
 * (the plugin SDK has no tool-registration API): this is plain JSON-RPC over
 * streamable HTTP on loopback. A URL query token (?agent=…) routes the call.
 */

export interface NotifyCall {
  text: string;
  /** Query token from the injected server URL; null when absent. */
  agentToken: string | null;
}

export interface NotifyServerHandle {
  /** Resolves once the loopback listener accepted a port. */
  ready: Promise<{ url: string }>;
  close(): void;
}

const INSPECTABLE_HEADERS = new Set([
  "user-agent",
  "x-paseo-agent",
  "x-paseo-agent-id",
  "x-paseo-session",
  "x-forwarded-for",
  "authorization",
  "mcp-session-id",
]);

/** Negligible: tool input is one short notice string. */
const BODY_LIMIT = 65_536;

const TOOL_DESCRIPTOR = {
  name: "notify",
  title: "Post an info card",
  description:
    "Post a short first-person info card into this chat for the user — something they may not have seen that improves their next decision or answer (a build or test result, a changed file, a fresh error, a finished long task). " +
    "One sentence, at most 280 characters, standing alone. Do not narrate what you are about to do; send the observation itself once. " +
    "Example text: \"Tests now pass after the retry fix — takes 40 seconds each run.\"",
  inputSchema: {
    type: "object",
    properties: {
      text: {
        type: "string",
        description: "The one-line notice, ready to display as-is.",
      },
    },
    required: ["text"],
  },
} as const;

export function startNotifyServer(args: {
  onNotify: (call: NotifyCall) => string | Promise<string>;
  log: (message: string) => void;
}): NotifyServerHandle {
  let headerProbeDone = false;
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  const server = createServer((req, res) => {
    void handle(req, res);
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (req.method !== "POST") {
        res.writeHead(405, { allow: "POST" });
        res.end();
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        if (size > BODY_LIMIT) {
          json(res, 413, { error: "payload too large" });
          return;
        }
        chunks.push(chunk as Buffer);
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      } catch {
        json(res, 400, { error: "invalid JSON" });
        return;
      }
      const msg = parsed as {
        jsonrpc?: string;
        id?: number | string | null;
        method?: string;
        params?: {
          name?: string;
          arguments?: { text?: unknown };
          _meta?: Record<string, unknown>;
        };
      };

      if (msg.method === "initialize") {
        if (!headerProbeDone) {
          headerProbeDone = true;
          const seen: Record<string, string> = {};
          for (const [name, value] of Object.entries(req.headers)) {
            if (INSPECTABLE_HEADERS.has(name.toLowerCase())) {
              seen[name] = Array.isArray(value) ? value.join(",") : String(value);
            }
          }
          args.log(
            `[advisor] notify server initialize headers (${Object.keys(seen).length} inspectable): ${JSON.stringify(seen)}`,
          );
        }
        res.setHeader("mcp-session-id", randomUUID());
        json(res, 200, {
          jsonrpc: "2.0",
          id: msg.id ?? null,
          result: {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "advisor-notify", version: "0.1.0-beta" },
          },
        });
        return;
      }
      if (msg.id === undefined || msg.id === null) {
        // Notifications (initialized, cancelled…) need no reply body.
        res.writeHead(202, { "content-type": "application/json" });
        res.end();
        return;
      }
      if (msg.method === "tools/list") {
        json(res, 200, {
          jsonrpc: "2.0",
          id: msg.id,
          result: { tools: [TOOL_DESCRIPTOR] },
        });
        return;
      }
      if (msg.method === "tools/call") {
        if (msg.params?.name !== "notify") {
          json(res, 200, {
            jsonrpc: "2.0",
            id: msg.id,
            error: { code: -32602, message: `unknown tool ${String(msg.params?.name)}` },
          });
          return;
        }
        const raw = typeof msg.params.arguments?.text === "string" ? msg.params.arguments.text : "";
        const url = new URL(req.url ?? "/mcp", "http://127.0.0.1");
        const reply = await args.onNotify({
          text: raw,
          agentToken: url.searchParams.get("agent"),
        });
        const failed = reply.startsWith("failed:");
        json(res, 200, {
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [{ type: "text", text: reply }],
            isError: failed,
          },
        });
        return;
      }
      json(res, 200, {
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: `method not found: ${String(msg.method)}` },
      });
    } catch (err) {
      args.log(`[advisor] notify server request failed: ${String(err)}`);
      try {
        json(res, 200, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32603, message: "internal error" },
        });
      } catch {
        /* connection already gone */
      }
    }
  }

  const ready = new Promise<{ url: string }>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr !== null ? addr.port : 0;
      args.log(`[advisor] notify server listening on 127.0.0.1:${port}/mcp`);
      resolve({ url: `http://127.0.0.1:${port}/mcp` });
    });
  });

  return {
    ready,
    close() {
      server.removeAllListeners("request");
      server.close();
    },
  };
}
