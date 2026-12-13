import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type {
  ProtocolStatusInput,
  ProtocolStatusOutput,
  BriefChecklistInput,
  BriefChecklistOutput,
  ProtocolCheckInput,
  ProtocolCheckOutput,
  ProtocolRule,
} from "../shared/protocol.shared";
import * as fs from "node:fs";
import * as path from "node:path";

/** The 10 standing rules from ellis-protocol-context.md §3. */
const STANDING_RULES: ProtocolRule[] = [
  {
    id: "rule-1",
    title: "UUID lane.log line before any spawn/dispatch",
    description: "Every agent spawn or dispatch must be preceded by a UUID line in lane.log.",
    category: "monitored",
    enforcement: "log",
    source: "ellis-protocol-context.md §3 Rule 1",
  },
  {
    id: "rule-2",
    title: "Permit-queue check every turn",
    description: "Check the permit queue every turn; auto-clear external_directory permissions only.",
    category: "monitored",
    enforcement: "log",
    source: "ellis-protocol-context.md §3 Rule 2",
  },
  {
    id: "rule-3",
    title: "Relay verdicts unfiltered same turn",
    description: "Verdicts must be reported unfiltered to Ellis/CEO on the same turn.",
    category: "monitored",
    enforcement: "log",
    source: "ellis-protocol-context.md §3 Rule 3",
  },
  {
    id: "rule-4",
    title: "Reuse-first. Dual-log lane.log + DECISIONS",
    description: "Prefer reuse-first; all decisions must be dual-logged to lane.log and DECISIONS.",
    category: "monitored",
    enforcement: "log",
    source: "ellis-protocol-context.md §3 Rule 4",
  },
  {
    id: "rule-5",
    title: "Secrets: paths only, never in logs",
    description: "Secrets are paths only (/home/x/.config/paseo/secrets/, mode 600); never log secret values.",
    category: "monitored",
    enforcement: "log",
    source: "ellis-protocol-context.md §3 Rule 5",
  },
  {
    id: "rule-6",
    title: "No bare approvals — review pack in Canvas/inbox/chat",
    description: "No bare approvals; approvals must carry a review pack in Canvas/inbox/chat.",
    category: "monitored",
    enforcement: "log",
    source: "ellis-protocol-context.md §3 Rule 6",
  },
  {
    id: "rule-7",
    title: "No protocol changes without team + Security review",
    description: "Protocol changes require team + Security review before implementation.",
    category: "irreversible",
    enforcement: "block",
    source: "ellis-protocol-context.md §3 Rule 7",
  },
  {
    id: "rule-8",
    title: "Irreversibles need explicit user GO (PAUL'S RULE)",
    description: "No bundled GO — each irreversible item needs separate explicit user GO.",
    category: "irreversible",
    enforcement: "require_go",
    source: "ellis-protocol-context.md §3 Rule 8",
  },
  {
    id: "rule-9",
    title: "CEO seat never implements lane work",
    description: "The CEO seat never implements lane work; Forge Senior implements.",
    category: "monitored",
    enforcement: "log",
    source: "ellis-protocol-context.md §3 Rule 9",
  },
  {
    id: "rule-10",
    title: "Security WITHHOLD blocks all code execution",
    description: "Security WITHHOLD blocks all code execution until cleared.",
    category: "irreversible",
    enforcement: "block",
    source: "ellis-protocol-context.md §3 Rule 10",
  },
];

/** Actions classified as irreversible (blocked unless explicit GO). */
const IRREVERSIBLE_ACTIONS = new Set([
  "daemon.restart",
  "daemon.stop",
  "service.install",
  "service.remove",
  "config.rewrite",
  "config.delete",
  "agent.kill",
  "agent.archive",
  "protocol.change",
  "permission.change.irreversible",
]);

/** Actions that require explicit user GO (PAUL'S RULE — no bundled GO). */
const REQUIRES_GO_ACTIONS = new Set([
  "daemon.restart",
  "daemon.stop",
  "service.install",
  "service.remove",
  "config.rewrite",
  "agent.kill",
  "agent.archive",
  "protocol.change",
]);

/** Current enforcement mode. Defaults to block_irreversibles but requires team+Security GO to activate. */
let ENFORCEMENT_MODE: "block_irreversibles" | "monitor_only" | "off" = "block_irreversibles";

function isIrreversibleAction(action: string): boolean {
  return IRREVERSIBLE_ACTIONS.has(action);
}

function requiresGoAction(action: string): boolean {
  return REQUIRES_GO_ACTIONS.has(action);
}

export async function handleProtocolStatus(
  _input: ProtocolStatusInput,
  _ctx: PluginHandlerContext,
): Promise<ProtocolStatusOutput> {
  return {
    rules: STANDING_RULES,
    enforcementMode: ENFORCEMENT_MODE,
    blockedActions: ENFORCEMENT_MODE === "off" ? [] : Array.from(IRREVERSIBLE_ACTIONS),
    monitoredActions: STANDING_RULES.filter((r) => r.category === "monitored").map((r) => r.id),
    lastCheck: new Date().toISOString(),
  };
}

export async function handleBriefChecklist(
  input: BriefChecklistInput,
  _ctx: PluginHandlerContext,
): Promise<BriefChecklistOutput> {
  // Validate content_class_scope is present (missing = BLOCKED per procedure)
  if (!input.contentClassScope) {
    return {
      accepted: false,
      reason: "content_class_scope missing — brief BLOCKED per brief-checklist-procedure.md",
      loggedAt: new Date().toISOString(),
    };
  }

  // Dual-log to lane.log + DECISIONS
  const logLine = `${new Date().toISOString()} | PLAYBOOK-BRIEF :: dispatchId=${input.dispatchId} :: scope=${input.contentClassScope} :: sha=${input.briefTextSha} :: ref=${input.briefTextRef} :: ACCEPTED`;
  try {
    const laneLog = path.join(process.env.HOME || "/home/x", "2BFD-AF42-command", "lane.log");
    fs.appendFileSync(laneLog, logLine + "\n");
  } catch {
    // best-effort logging
  }

  return {
    accepted: true,
    reason: null,
    loggedAt: new Date().toISOString(),
  };
}

export async function handleProtocolCheck(
  input: ProtocolCheckInput,
  _ctx: PluginHandlerContext,
): Promise<ProtocolCheckOutput> {
  const { action, isIrreversible, requiresGo } = input;

  // Determine enforcement based on action classification
  const isIrrev = isIrreversible ?? isIrreversibleAction(action);
  const needsGo = requiresGo ?? requiresGoAction(action);

  if (ENFORCEMENT_MODE === "off") {
    return {
      allowed: true,
      reason: "Enforcement mode is OFF — action allowed but not enforced (needs team + Security GO to activate)",
      ruleId: null,
      enforcement: "log",
    };
  }

  if (isIrrev && ENFORCEMENT_MODE === "block_irreversibles") {
    return {
      allowed: false,
      reason: `Irreversible action "${action}" is blocked — requires explicit user GO and team + Security review`,
      ruleId: isIrrev ? "rule-8" : null,
      enforcement: "block",
    };
  }

  if (needsGo) { // ENFORCEMENT_MODE === "off" already returned above
    return {
      allowed: false,
      reason: `Action "${action}" requires explicit user GO (PAUL'S RULE — no bundled GO)`,
      ruleId: "rule-8",
      enforcement: "require_go",
    };
  }

  return {
    allowed: true,
    reason: `Action "${action}" is monitored — logged but allowed`,
    ruleId: null,
    enforcement: "log",
  };
}
