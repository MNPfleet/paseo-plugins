import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const QualityGateStatusRpc = defineRpc({
  name: "quality-gate.status",
  input: z.object({
    workspaceId: z.string().min(1).optional(),
    agentId: z.string().min(1).optional(),
  }),
  output: z.object({
    stage1: z.object({
      aislop: z.object({
        pass: z.boolean(),
        details: z.string(),
        issues: z.number().nullable(),
        score: z.number().nullable(),
      }),
      coverage: z.object({
        pass: z.boolean(),
        details: z.string(),
        percent: z.number().nullable(),
        threshold: z.number(),
      }),
      specMatch: z.object({
        pass: z.boolean(),
        details: z.string(),
      }),
      pass: z.boolean(),
    }),
    stage2: z.object({
      crossProject: z.object({
        pass: z.boolean(),
        details: z.string(),
      }),
      pass: z.boolean(),
    }),
    blockedReason: z.string().nullable(),
    meta: z.object({
      gatesPath: z.string().nullable(),
      gatesExcerpt: z.string().nullable(),
      registryPath: z.string().nullable(),
      registryDept: z.string().nullable(),
      hierarchyPath: z.string().nullable(),
      hierarchyExcerpt: z.string().nullable(),
      aislopRaw: z.string().nullable(),
      coveragePath: z.string().nullable(),
      coverageRaw: z.string().nullable(),
    }),
  }),
});

export type QualityGateStatusInput = z.infer<typeof QualityGateStatusRpc.input>;
export type QualityGateStatusOutput = z.infer<typeof QualityGateStatusRpc.output>;
