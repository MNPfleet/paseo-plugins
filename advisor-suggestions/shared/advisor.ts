import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

// --- Suggestion record (daemon → client) ---

export const advisorSuggestionSchema = z.object({
  advisorId: z.string().min(1),
  advisorTitle: z.string().min(1),
  primaryId: z.string().min(1),
  /** Suggestion text, already truncated to <= 500 chars by the server. */
  text: z.string().min(1).max(500),
  /**
   * Ask-why forward fields (v1.1 modal). Output-only additions, so they are
   * optional and never required: an old server omits them and a new client
   * parses the record fine. The reverse is not guaranteed — a new server must
   * not assume an old client can handle them.
   */
  /** One-line "why", forwarded with the Ask-why follow-up when present. */
  reason: z.string().max(500).optional(),
  /** Reserved for the Ask-why modal surface; not sent in the follow-up yet. */
  openQuestion: z.string().max(500).optional(),
  /** true = live advisor turn; false = fallback, must render snapshot badge. */
  live: z.boolean(),
  at: z.string().datetime(),
  /**
   * Card tier. Absent = "decision" (the original cards), so old stored
   * records parse unchanged — same out-only optional-addition contract as
   * reason/openQuestion above: an old client reads a tier field fine but
   * ignores it; a new client branches on it.
   */
  tier: z.enum(["decision", "info"]).optional(),
  /** Info cards only: how the notice reached the card. */
  via: z.enum(["sweep", "brief", "notify"]).optional(),
});

export type AdvisorSuggestion = z.infer<typeof advisorSuggestionSchema>;
export type NoticeVia = Exclude<AdvisorSuggestion["via"], undefined>;

// --- Mapping settings (fixed → pairs → pool without code change) ---

export const advisorPairSchema = z.object({
  /** Exact primary agent ID for v1. "*" wildcard is v1.1 (rejected by validation). */
  primaryId: z.string().min(1),
  /** 1 entry = fixed mode; N ids in one entry = pool mode. */
  advisorIds: z.array(z.string().min(1)).min(1).max(8),
  enabled: z.boolean().default(true),
});

export type AdvisorPair = z.infer<typeof advisorPairSchema>;

const MAX_PAIRS = 32;

export const advisorSettingsSchema = z
  .object({
    advisorPairs: z.array(advisorPairSchema).max(MAX_PAIRS).default([]),
    triggerMode: z.enum(["question-only", "every-turn"]).default("question-only"),
    condensedCharLimit: z.number().int().min(1000).max(20000).default(6000),
    /** Effective live slice is much smaller — see effectiveBudgets below. */
    liveTimeoutMs: z.number().int().min(1000).max(60000).default(25000),
    /** Effective snapshot slice is capped by the hook budget — see below. */
    snapshotTimeoutMs: z.number().int().min(1000).max(24000).default(15000),
    snapshotOnBusy: z.boolean().default(true),
    /** v1: present but ignored (logged). Proactive interjection is a non-goal. */
    proactive: z.boolean().default(false),
    // --- Info tier (two-tier rollout) ---
    /**
     * Inject the advisor.notify MCP tool into NEWLY CREATED agents at
     * create time (before-hook). Existing agents are untouched — they were
     * configured before this setting existed; re-create to pick it up.
     */
    notifyEnabled: z.boolean().default(false),
    /** Scheduled sweeps of each mapped primary by the info seat. */
    sweepEnabled: z.boolean().default(false),
    sweepIntervalMin: z.number().int().min(15).max(240).default(60),
    /** Info seat provider/model; "" = inherit the first pair's advisor. */
    seatProvider: z.string().default(""),
    seatModel: z.string().default(""),
  })
  .superRefine((cfg, ctx) => {
    const seen = new Set<string>();
    cfg.advisorPairs.forEach((pair, i) => {
      const primary = pair.primaryId.trim();
      if (primary === "") {
        ctx.addIssue({ code: "custom", path: ["advisorPairs", i, "primaryId"], message: "Primary agent is blank." });
      } else if (primary === "*") {
        ctx.addIssue({ code: "custom", path: ["advisorPairs", i, "primaryId"], message: '"*" wildcard is v1.1, not v1.' });
      } else if (seen.has(primary)) {
        ctx.addIssue({
          code: "custom",
          path: ["advisorPairs", i, "primaryId"],
          message: "Duplicate primary: rows merge silently. Keep one row per primary.",
        });
      } else {
        seen.add(primary);
      }
      if (pair.advisorIds.some((id) => id.trim() === "")) {
        ctx.addIssue({ code: "custom", path: ["advisorPairs", i, "advisorIds"], message: "Advisor entry is blank." });
      }
      if (pair.advisorIds.map((id) => id.trim()).includes(primary) && primary !== "") {
        ctx.addIssue({
          code: "custom",
          path: ["advisorPairs", i, "advisorIds"],
          message: "An agent cannot advise itself.",
        });
      }
    });
  });

export type AdvisorSettings = z.infer<typeof advisorSettingsSchema>;

/** Daemon hook window. Single source so daemon and panel compute the same numbers. */
export const HOOK_BUDGET_MS = 30_000;
/** In-hook live slice: a slow advisor must not eat the budget before snapshots run. */
export const LIVE_SLICE_MS = 12_000;
/** Reserve kept clear of the hook abort edge. */
export const HOOK_RESERVE_MS = 6_000;

export interface EffectiveBudgets {
  liveMs: number;
  snapshotMs: number;
}

/** What actually runs, after clamping — what the panel must display. */
export function effectiveBudgets(cfg: {
  liveTimeoutMs: number;
  snapshotTimeoutMs: number;
}): EffectiveBudgets {
  return {
    liveMs: Math.min(cfg.liveTimeoutMs, LIVE_SLICE_MS),
    snapshotMs: Math.min(cfg.snapshotTimeoutMs, HOOK_BUDGET_MS - HOOK_RESERVE_MS),
  };
}

/**
 * Lenient read: a full-schema failure (e.g. one bad row from an old editor)
 * salvages the valid pairs instead of wedging the whole lane. Returns the
 * dropped row indices for logging/surfacing. A fully-unparseable doc
 * returns null (caller treats as invalid).
 */
export function lenientSettings(
  raw: unknown,
): { settings: AdvisorSettings; dropped: number[] } | null {
  const whole = advisorSettingsSchema.safeParse(raw);
  if (whole.success) return { settings: whole.data, dropped: [] };
  if (typeof raw !== "object" || raw === null) return null;
  const base = advisorSettingsSchema.safeParse({ ...(raw as Record<string, unknown>), advisorPairs: [] });
  if (!base.success) return null;
  const pairsRaw = (raw as Record<string, unknown>).advisorPairs;
  if (!Array.isArray(pairsRaw)) return null;
  const kept: AdvisorPair[] = [];
  const dropped: number[] = [];
  const seenPrimaries = new Set<string>();
  pairsRaw.forEach((row, i) => {
    const parsed = advisorPairSchema.safeParse(row);
    if (!parsed.success) {
      dropped.push(i);
      return;
    }
    const primary = parsed.data.primaryId.trim();
    const advisorSet = new Set(parsed.data.advisorIds.map((id) => id.trim()));
    if (
      primary === "" ||
      primary === "*" ||
      seenPrimaries.has(primary) ||
      advisorSet.has(primary) ||
      advisorSet.has("")
    ) {
      dropped.push(i);
      return;
    }
    seenPrimaries.add(primary);
    kept.push(parsed.data);
  });
  const merged = advisorSettingsSchema.safeParse({ ...base.data, advisorPairs: kept });
  if (!merged.success) return null;
  return { settings: merged.data, dropped };
}

// --- Single source of truth for settings (server registers it, client reads it) ---

export const advisorSettingsDefinition = defineSettings({
  id: "advisor-suggestions",
  scope: "host",
  version: 1,
  schema: advisorSettingsSchema,
});

export type AdvisorSettingKey = keyof AdvisorSettings;

export const advisorSettingLabels: Record<AdvisorSettingKey, string> = {
  advisorPairs: "Advisor mapping",
  triggerMode: "Trigger",
  condensedCharLimit: "Condensed transcript limit",
  liveTimeoutMs: "Live advisor timeout",
  snapshotTimeoutMs: "Snapshot timeout",
  snapshotOnBusy: "Snapshot fallback on busy advisor",
  proactive: "Proactive",
  notifyEnabled: "Notify tool on new agents",
  sweepEnabled: "Info seat sweeps",
  sweepIntervalMin: "Sweep interval",
  seatProvider: "Info seat provider",
  seatModel: "Info seat model",
};

export const advisorSettingsDefaults: AdvisorSettings =
  advisorSettingsSchema.parse({});

/**
 * Display name for an agent title. Daemon titles often carry a seat UUID
 * suffix ("Paul decision-seat (89a50b88-…)") that wraps badges and headers
 * into unreadability — strip the parenthetical, keep the human part.
 */
export function shortAdvisorName(title: string): string {
  const cut = title.indexOf(" (");
  const base = (cut === -1 ? title : title.slice(0, cut)).trim();
  return base !== "" ? base : title;
}

/**
 * First-name form for minimal card headers ("Paul decision-seat" → "Paul").
 * Identity still rides the agent id everywhere it matters.
 */
export function displayAdvisorName(title: string): string {
  const first = shortAdvisorName(title).split(/\s+/)[0] ?? "";
  return first !== "" ? first : title;
}

/**
 * Verdict-first split (display only): first sentence renders bold as the
 * verdict, the remainder muted as detail. Nothing changes on the wire.
 */
export function splitVerdict(text: string): { verdict: string; detail: string } {
  const t = text.trim();
  const match = t.match(/^(.+?[.?!])(\s+|$)([\s\S]*)$/);
  if (!match || match[3].trim() === "") return { verdict: t, detail: "" };
  return { verdict: match[1].trim(), detail: match[3].trim() };
}

// --- RPC: client polls after turn_ended (no push channel) ---
export const getLatestAdvisorSuggestions = defineRpc({
  // Registered as `advisor.get-latest`: the SDK RPC name rule
  // (/^[a-z][a-z0-9._-]*$/) rejects the uppercase spelling used in the spec.
  // This contract object is the source of truth — callers pass it, never the
  // name string.
  name: "advisor.get-latest",
  input: z.object({ primaryId: z.string().min(1) }),
  output: z.object({ suggestions: z.array(advisorSuggestionSchema) }),
});

// --- Info tier: notices, seat, sweeps (RPC contracts) ---

export const createAdvisorSeat = defineRpc({
  name: "advisor.create-seat",
  input: z.object({}),
  output: z.union([
    z.object({
      ok: z.literal(true),
      agentId: z.string().min(1),
      title: z.string().min(1),
      provider: z.string().min(1),
    }),
    z.object({ ok: z.literal(false), error: z.string().min(1) }),
  ]),
});

export const advisorBrief = defineRpc({
  name: "advisor.brief",
  input: z.object({ primaryId: z.string().min(1) }),
  output: z.object({ published: z.number().int(), skipped: z.string().nullable() }),
});

export const advisorSeatStatus = defineRpc({
  name: "advisor.seat-status",
  input: z.object({}),
  output: z.object({
    agentId: z.string().nullable(),
    provider: z.string().nullable(),
    busy: z.boolean().nullable(),
  }),
});

// --- Info tier: pure helpers (shared by daemon + tests) ---

export const NOTICE_TEXT_MAX = 500;

/**
 * Clean an incoming notice so a card leads with substance: drop the usual
 * "FYI:" style prefixes, collapse blank-line runs, clamp to the card cap.
 * Empty result → the caller drops the notice entirely.
 */
export function sanitizeNoticeText(text: string): string | null {
  let t = text
    .replace(/\r/g, "")
    .replace(
      /^\s*(?:fyi|info|notice|heads?-?up|decision|suggestion)\s*:?\s+/i,
      "",
    )
    .trim();
  t = t.replace(/\n{3,}/g, "\n\n");
  if (t === "") return null;
  if (t.length > NOTICE_TEXT_MAX) t = t.slice(0, NOTICE_TEXT_MAX - 1) + "…";
  return t;
}

const SEAT_NONE_LINE = /^(?:none|nothing|no\b|nope|empty|n\/a)\s*[.!\s]*$/i;
const SEAT_NONE_PREFIX = /^(?:none|nothing|no\b|nope|empty|n\/a)\b/i;

/**
 * Seat replies → publishable info lines. One-line "none"-style answers gate
 * to nothing; bulleted/numbered lines are stripped to their text. Max 5
 * items keeps a chatty seat from drowning the chat.
 */
export function parseSeatReply(reply: string, maxItems = 5): string[] {
  const text = reply.trim();
  if (text === "") return [];
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  const first = lines[0].trim().replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "");
  // A standalone none-line first, or a single-line reply that starts with
  // "none…" — the seat is saying nothing is notable.
  if (SEAT_NONE_LINE.test(first)) return [];
  if (lines.length <= 2 && SEAT_NONE_PREFIX.test(first)) return [];
  const items: string[] = [];
  for (const line of lines) {
    const t = line
      .trim()
      .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "")
      .trim();
    if (t === "" || SEAT_NONE_LINE.test(t)) continue;
    items.push(t);
    if (items.length >= maxItems) break;
  }
  return items;
}

/** The seat is born from the plugin: fixed title so it stays findable. */
export const SEAT_TITLE = "Advisor info seat";

/**
 * SystemPrompt marker identifying plugin-born agents (info seat, shadow
 * clones) so the server-side before("agent.create") hook can skip notify
 * injection — the create hook request carries no title field.
 */
export const PLUGIN_BORN_MARKER = "[advisor-plugin-born]";

/** Partial mirroring of how the decision seat frames itself (single file). */
export function buildSeatSystemPrompt(): string {
  return (
    `${PLUGIN_BORN_MARKER}\n` +
    "You are the info seat for the user's agents. " +
    "You do not suggest replies. You surface useful context the user has " +
    "not seen yet: build or test failures, changed files, new errors, " +
    "finished long-running tasks, notable docs or findings. " +
    "Style: short standalone one-line notices that stand on their own, " +
    "each at most 280 characters, at most 5 lines per reply, no preamble, " +
    "no bullets. When nothing qualifies, reply with exactly none. " +
    "Never call tools."
  );
}

/** Frame for the seat's periodic sweep / on-demand brief of one primary. */
export function buildSweepPrompt(args: {
  primaryTitle: string;
  text: string;
  lastQuestion?: string;
}): string {
  const body = args.text.trim() !== "" ? args.text : "(no captured activity)";
  const q =
    args.lastQuestion && args.lastQuestion.trim() !== ""
      ? `\nLast open question: ${args.lastQuestion.trim().slice(0, 280)}\n`
      : "";
  return (
    `Brief check on ${args.primaryTitle}. Recent activity:\n${body}\n${q}` +
    `Reply with at most 5 short one-line notices — ONLY things the user likely has not seen and that improve their next decision or answer. ` +
    `If nothing qualifies, reply with exactly none.`
  );
}
