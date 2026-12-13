import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const encryptLinkRpc = defineRpc({
  name: "paperclip.link.encrypt",
  input: z.object({
    url: z.string().min(1).describe("Paperclip URL to encrypt, e.g. /PAP/issues/PAP-224"),
    expiryHours: z.number().min(1).max(720).optional().describe("Hours until link expires, default 24"),
  }),
  output: z.object({
    token: z.string(),
    encryptedUrl: z.string(),
    lanUrl: z.string().optional(),
    expiresAt: z.string(),
  }),
});

export const decryptLinkRpc = defineRpc({
  name: "paperclip.link.decrypt",
  input: z.object({ token: z.string().min(1) }),
  output: z.object({ url: z.string(), valid: z.boolean(), expiresAt: z.string().optional(), message: z.string().optional() }),
});

export const getLinkConfigRpc = defineRpc({
  name: "paperclip.link.config",
  input: z.object({}),
  output: z.object({
    keyExists: z.boolean(),
    paperclipBase: z.string().optional(),
    localUrl: z.string().optional(),
    lanUrl: z.string().optional(),
    port: z.number().optional(),
  }),
});
