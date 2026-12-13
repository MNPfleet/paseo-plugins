import type { NoticeVia } from "../../shared/advisor";
import type { AdvisorSuggestion } from "../../shared/advisor";
import { sanitizeNoticeText, SEAT_TITLE } from "../../shared/advisor";
import { fitsDataCap } from "./invite";
import type { TimelinePublisher } from "./publish";

/**
 * Info-tier plumbing: how a notify call FINDS the chat it belongs in, and
 * how a clean notice text becomes one slim card row in that chat.
 */

export interface NotifyRoute {
  /** Agent whose card/chat this token routes to. */
  agentId: string;
  agentTitle: string;
}

/**
 * Token registry for the universal notify primitive. The plugin mints one
 * token per agent-create it injects MCP config into; the URL carries the
 * token, and binds happen the moment we can name the agent deterministically
 * (seat creation: directly; UI creation: FIFO on agent.created with the
 * PLUGIN-created titles excluded, since those set their own route).
 *
 * Wrong-chat delivery is treated as a correctness bug: an unresolvable token
 * never publishes — it fails loud in the daemon log and the tool tells the
 * agent the notify is unrouted.
 */
export class NotifyRouteRegistry {
  private bound = new Map<string, NotifyRoute>();
  private pending: Array<{ token: string; mintedAt: number }> = [];

  constructor(private ttlMs = 30_000) {}

  mint(nowMs = Date.now()): string {
    const token = `n-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
    this.gc(nowMs);
    this.pending.push({ token, mintedAt: nowMs });
    return token;
  }

  /** Deterministic bind for plugin-born seats (we know the id at create). */
  bindNow(token: string, route: NotifyRoute): void {
    this.bound.set(token, route);
    this.pending = this.pending.filter((p) => p.token !== token);
  }

  /**
   * FIFO bind on agent.created. Skips agents that match plugin-born title
   * patterns — those bind their own tokens at create time; letting them
   * consume a user agent's pending token would misroute cards.
   */
  onCreated(agentId: string, agentTitle: string | null, nowMs = Date.now()): void {
    // Plugin-born agents (shadow clones via the "[advisor" prefix, the info
    // seat via its fixed title) never consume a pending token: their own
    // routes are handled at create time, and stealing a user's token here
    // would misroute cards into the seat's own chat.
    if (agentTitle === SEAT_TITLE || /^\[advisor/.test(agentTitle ?? "")) {
      console.error(
        `[advisor] notify route: plugin agent ${agentId} skipped FIFO bind (title "${agentTitle}")`,
      );
      return;
    }
    this.gc(nowMs);
    const oldest = this.pending.shift();
    if (!oldest) return;
    this.bound.set(oldest.token, { agentId, agentTitle: agentTitle ?? agentId });
  }

  resolve(token: string | null, nowMs = Date.now()): NotifyRoute | null {
    if (!token) return null;
    const route = this.bound.get(token);
    if (route) return route;
    this.gc(nowMs);
    return null;
  }

  private gc(nowMs: number): void {
    this.pending = this.pending.filter((p) => nowMs - p.mintedAt <= this.ttlMs);
  }
}

export interface NoticeMeta {
  agentId: string;
  agentTitle: string;
  /** Chat the card appears in (the seat/advisor target agent). */
  primaryId: string;
  via: NoticeVia;
}

export function noticeRowId(meta: NoticeMeta, seq: string): string {
  return `advisor-info-${meta.agentId}-${seq}`;
}

/**
 * One slim info card. Sanitized, size-checked, never throws: a failed
 * timeline append logs and returns false — notices must never break the
 * host plugin or the calling agent.
 */
export async function publishNotice(
  publisher: TimelinePublisher,
  meta: NoticeMeta,
  text: string,
): Promise<boolean> {
  const clean = sanitizeNoticeText(text);
  if (clean === null) {
    console.error(`[advisor] notice from ${meta.agentId} empty after sanitize, dropped`);
    return false;
  }
  const suggestion: AdvisorSuggestion = {
    advisorId: meta.agentId,
    advisorTitle: meta.agentTitle,
    primaryId: meta.primaryId,
    text: clean,
    live: true,
    at: new Date().toISOString(),
    tier: "info",
    via: meta.via,
  };
  if (!fitsDataCap(suggestion)) {
    console.error(`[advisor] notice from ${meta.agentId} exceeds 64 KiB, dropped`);
    return false;
  }
  try {
    await publisher.append({
      type: "plugin",
      id: noticeRowId(meta, Date.now().toString(36)),
      kind: "advisor-suggestion",
      version: 1,
      data: suggestion,
    });
    return true;
  } catch (err) {
    console.error(`[advisor] notice publish failed for ${meta.primaryId}:`, err);
    return false;
  }
}
