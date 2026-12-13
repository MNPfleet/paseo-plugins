import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Protocol rules — the 10 standing rules from ellis-protocol-context.md §3,
 * plus the 6-field brief checklist from brief-checklist-procedure.md.
 *
 * Hybrid enforcement (B3):
 *   IRREVERSIBLE actions are BLOCKED (daemon restart, service install,
 *   config rewrite, agent kill/archive, protocol changes w/o review,
 *   irreversible permission changes).
 *   Everything else is MONITORED (logged, allowed).
 */

/** A single protocol rule. */
export const ProtocolRuleSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  category: z.enum(["irreversible", "monitored"]),
  enforcement: z.enum(["block", "log", "require_go"]),
  source: z.string().min(1), // e.g. "ellis-protocol-context.md §3 Rule 1"
});

export type ProtocolRule = z.infer<typeof ProtocolRuleSchema>;

/** Protocol status: which rules are active, which actions are blocked/monitored. */
export const ProtocolStatusRpc = defineRpc({
  name: "playbook.protocol.status",
  input: z.object({}),
  output: z.object({
    rules: z.array(ProtocolRuleSchema),
    enforcementMode: z.enum(["block_irreversibles", "monitor_only", "off"]),
    blockedActions: z.array(z.string()),
    monitoredActions: z.array(z.string()),
    lastCheck: z.string(),
  }),
});

export type ProtocolStatusInput = z.infer<typeof ProtocolStatusRpc.input>;
export type ProtocolStatusOutput = z.infer<typeof ProtocolStatusRpc.output>;

/** Brief checklist submission (6 fields from brief-checklist-procedure.md). */
export const BriefChecklistRpc = defineRpc({
  name: "playbook.brief.checklist",
  input: z.object({
    dispatchId: z.string().min(1),
    userIntentQuote: z.string().max(280),
    contentClassScope: z.enum(["public", "lane-internal", "mixed"]),
    constraints: z.string().min(1),
    doneCriteria: z.string().min(1),
    explicitOutOfScope: z.string().min(1),
    briefTextSha: z.string().min(1),
    briefTextRef: z.string().min(1),
  }),
  output: z.object({
    accepted: z.boolean(),
    reason: z.string().nullable(),
    loggedAt: z.string(),
  }),
});

export type BriefChecklistInput = z.infer<typeof BriefChecklistRpc.input>;
export type BriefChecklistOutput = z.infer<typeof BriefChecklistRpc.output>;

/** Check whether an action is allowed under protocol enforcement. */
export const ProtocolCheckRpc = defineRpc({
  name: "playbook.protocol.check",
  input: z.object({
    action: z.string().min(1), // e.g. "daemon.restart", "agent.spawn", "config.rewrite"
    isIrreversible: z.boolean().optional(),
    requiresGo: z.boolean().optional(),
  }),
  output: z.object({
    allowed: z.boolean(),
    reason: z.string().nullable(),
    ruleId: z.string().nullable(),
    enforcement: z.enum(["block", "log", "require_go"]),
  }),
});

export type ProtocolCheckInput = z.infer<typeof ProtocolCheckRpc.input>;
export type ProtocolCheckOutput = z.infer<typeof ProtocolCheckRpc.output>;
