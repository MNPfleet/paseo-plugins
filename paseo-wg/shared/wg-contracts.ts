import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// --- WireGuard status ---
export const wgStatus = defineRpc({
  name: "wg.status",
  input: z.object({}),
  output: z.object({
    active: z.string().optional(),
    verdict: z.enum(["stable", "unstable", "unknown"]),
    detail: z.string().optional(),
    publicIp: z.string().optional(),
    lastRotated: z.string().optional(),
    cooldownRemainingS: z.number().optional(),
    profiles: z.array(
      z.object({
        name: z.string(),
        configured: z.boolean(),
        installed: z.boolean(),
      }),
    ),
  }),
});

// --- WireGuard rotate ---
export const wgRotate = defineRpc({
  name: "wg.rotate",
  input: z.object({ confirm: z.boolean().optional() }),
  output: z.object({
    success: z.boolean(),
    from: z.string().optional(),
    to: z.string().optional(),
    publicIp: z.string().optional(),
    message: z.string(),
  }),
});

// --- WireGuard switch to named profile ---
export const wgSwitch = defineRpc({
  name: "wg.switch",
  input: z.object({
    profile: z.enum([
      "wg0", "wg1", "wg2", "wg3", "wg4", "wg5",
      "wg6", "wg7", "wg8", "wg9", "wg10", "wg11",
    ]),
    confirm: z.boolean().optional(),
  }),
  output: z.object({
    success: z.boolean(),
    to: z.string(),
    publicIp: z.string().optional(),
    message: z.string(),
  }),
});

// --- List profiles ---
export const wgProfiles = defineRpc({
  name: "wg.profiles",
  input: z.object({}),
  output: z.object({
    profiles: z.array(
      z.object({
        name: z.string(),
        configured: z.boolean(),
        installed: z.boolean(),
      }),
    ),
  }),
});

// --- Resume errored agents after WG change ---
export const wgResumeAgents = defineRpc({
  name: "wg.resume-agents",
  input: z.object({
    dryRun: z.boolean().optional(),
    maxRetries: z.number().min(1).max(10).optional(),
    requireWgStable: z.boolean().optional(),
  }),
  output: z.object({
    wgVerdict: z.string(),
    wgDetail: z.string().optional(),
    discovered: z.number(),
    considered: z.number(),
    resumed: z.array(z.string()),
    skipped: z.array(z.string()),
    terminal: z.array(z.string()),
    failed: z.array(z.string()),
    message: z.string(),
  }),
});

// --- Get status of a specific agent ---
export const wgAgentStatus = defineRpc({
  name: "wg.agent-status",
  input: z.object({ agentId: z.string() }),
  output: z.object({
    agentId: z.string(),
    status: z.string(),
    shortId: z.string().optional(),
    title: z.string().optional(),
    provider: z.string().optional(),
  }),
});

// --- Generate WireGuard key pair ---
export const wgGenerateKeys = defineRpc({
  name: "wg.generate-keys",
  input: z.object({}),
  output: z.object({
    privateKey: z.string(),
    publicKey: z.string(),
    presharedKey: z.string().optional(),
    message: z.string().optional(),
  }),
});

// --- Add a new WireGuard profile ---
export const wgAddProfile = defineRpc({
  name: "wg.add-profile",
  input: z.object({
    name: z.string().min(1).max(20).regex(/^wg\d+$/, "name must be like wg0, wg1, ..."),
    address: z.string(),
    privateKey: z.string(),
    dns: z.string().optional(),
    peerPublicKey: z.string(),
    peerPresharedKey: z.string().optional(),
    allowedIPs: z.string().default("0.0.0.0/0,::/0"),
    endpoint: z.string().optional(),
    install: z.boolean().default(false),
    confirm: z.boolean().optional(),
  }),
  output: z.object({
    success: z.boolean(),
    name: z.string(),
    message: z.string(),
    installed: z.boolean().optional(),
    active: z.boolean().optional(),
  }),
});

// --- Remove a WireGuard profile ---
export const wgRemoveProfile = defineRpc({
  name: "wg.remove-profile",
  input: z.object({
    name: z.string(),
    confirm: z.boolean().optional(),
  }),
  output: z.object({
    success: z.boolean(),
    name: z.string(),
    message: z.string(),
  }),
});

// --- Get full config of a profile ---
export const wgProfileConfig = defineRpc({
  name: "wg.profile-config",
  input: z.object({ name: z.string() }),
  output: z.object({
    name: z.string(),
    configured: z.boolean(),
    installed: z.boolean(),
    config: z.string().optional(),
  }),
});

// --- Deploy full WireGuard stack to a remote host via SSH ---
export const wgDeployHost = defineRpc({
  name: "wg.deploy-host",
  input: z.object({
    host: z.string(),
    user: z.string().default("root"),
    port: z.number().default(22),
    keyPath: z.string().optional(),
    profileName: z.string().optional(),
    address: z.string().optional(),
    privateKey: z.string().optional(),
    peerPublicKey: z.string().optional(),
    endpoint: z.string().optional(),
    confirm: z.boolean().optional(),
  }),
  output: z.object({
    success: z.boolean(),
    host: z.string(),
    message: z.string(),
    installed: z.boolean().optional(),
    active: z.boolean().optional(),
  }),
});
