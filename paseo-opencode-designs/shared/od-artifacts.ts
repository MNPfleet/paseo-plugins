import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const odListRpc = defineRpc({
  name: "opencode-designs.list",
  input: z.object({
    directory: z.string().optional(),
  }),
  output: z.object({
    artifacts: z.array(
      z.object({
        name: z.string(),
        path: z.string(),
        type: z.enum(["html", "jsx", "tsx", "design-md", "other"]),
        size: z.number(),
        modifiedAt: z.string(),
      }),
    ),
  }),
});

export const odReadRpc = defineRpc({
  name: "opencode-designs.read",
  input: z.object({
    path: z.string(),
  }),
  output: z.object({
    name: z.string(),
    content: z.string(),
    type: z.enum(["html", "jsx", "tsx", "design-md", "other"]),
  }),
});

export const odSettingsRpc = defineRpc({
  name: "opencode-designs.settings",
  input: z.object({
    directory: z.string().optional(),
  }),
  output: z.object({
    directory: z.string().optional(),
  }),
});
