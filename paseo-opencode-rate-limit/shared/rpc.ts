import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// Secret names follow the secrets plugin's naming convention
// (shared/contracts.ts nameSchema): ^[A-Z_][A-Z0-9_]{0,127}$.
export const secretNameSchema = z.string().min(1).max(128);

export const listProjectsRpc = defineRpc({
  name: "opencode-rate-limit.list-projects",
  input: z.object({}),
  output: z.object({
    projects: z.array(
      z.object({
        projectId: z.string(),
        port: z.number().optional(),
        ip: z.string().optional(),
        status: z.enum(["running", "stopped", "unknown"]),
        url: z.string().optional(),
        model: z.string().optional(),
        // Reference to a secret stored in the Paseo secrets plugin (e.g. via
        // `secrets.submit`). The API key value itself is never stored here and
        // never returned over RPC.
        secretName: secretNameSchema.optional(),
      }),
    ),
  }),
});

export const assignProjectRpc = defineRpc({
  name: "opencode-rate-limit.assign-project",
  input: z.object({
    projectId: z.string(),
    port: z.number().optional(),
    ip: z.string().optional(),
    model: z.string().optional(),
    autoStart: z.boolean().optional(),
    // Name of the secret in the Paseo secrets plugin that holds the OpenCode
    // API key. The key value is accepted through the secrets plugin's private
    // input (one-use grant), never as plain text here.
    secretName: secretNameSchema.optional(),
  }),
  output: z.object({
    projectId: z.string(),
    port: z.number(),
    ip: z.string(),
    status: z.enum(["running", "stopped"]),
    url: z.string(),
    secretName: secretNameSchema.optional(),
  }),
});

export const startProxyRpc = defineRpc({
  name: "opencode-rate-limit.start-proxy",
  input: z.object({
    projectId: z.string(),
  }),
  output: z.object({
    projectId: z.string(),
    status: z.enum(["running", "stopped"]),
    url: z.string(),
  }),
});

export const stopProxyRpc = defineRpc({
  name: "opencode-rate-limit.stop-proxy",
  input: z.object({
    projectId: z.string(),
  }),
  output: z.object({
    projectId: z.string(),
    status: z.enum(["stopped"]),
  }),
});

export const getProxyUrlRpc = defineRpc({
  name: "opencode-rate-limit.get-proxy-url",
  input: z.object({
    projectId: z.string(),
  }),
  output: z.object({
    projectId: z.string(),
    url: z.string().optional(),
    status: z.enum(["running", "stopped", "unknown"]),
  }),
});

export const testModelRpc = defineRpc({
  name: "opencode-rate-limit.test-model",
  input: z.object({
    projectId: z.string(),
    model: z.string(),
    message: z.string().optional(),
  }),
  output: z.object({
    projectId: z.string(),
    model: z.string(),
    response: z.string(),
    status: z.enum(["ok", "error"]),
  }),
});


// Secrets-based API key management RPCs. These bind a project to a secret the
// user has already placed in the Paseo secrets plugin (via `secrets.submit`,
// which returns a one-use grant). The rate-limit plugin never sees the key
// value; the secrets plugin injects it into the proxy process environment at
// launch time.

export const secretsListRpc = defineRpc({
  name: "opencode-rate-limit.secrets-list",
  input: z.object({
    agentId: z.string().min(1).optional(),
  }),
  output: z.object({
    secrets: z.array(
      z.object({
        name: secretNameSchema,
        projectId: z.string().optional(),
      }),
    ),
  }),
});

export const secretsUseRpc = defineRpc({
  name: "opencode-rate-limit.secrets-use",
  input: z.object({
    projectId: z.string().min(1),
    secretName: secretNameSchema,
  }),
  output: z.object({
    projectId: z.string(),
    secretName: secretNameSchema,
  }),
});

export const secretsRevokeRpc = defineRpc({
  name: "opencode-rate-limit.secrets-revoke",
  input: z.object({
    projectId: z.string().min(1),
  }),
  output: z.object({
    projectId: z.string(),
    revoked: z.boolean(),
  }),
});