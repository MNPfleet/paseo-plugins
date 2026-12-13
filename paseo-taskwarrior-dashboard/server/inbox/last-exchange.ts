import type { PaseoApi } from "@getpaseo/client";
import {
  assistantRunReachesStart,
  pickLastExchange,
  type ExchangeCursor,
  type ExchangeEntry,
  type ExchangePage,
  type LastExchange,
} from "../../shared/inbox-support/last-exchange.ts";
import { LAST_EXCHANGE_PAGE_LIMIT, readLastExchange } from "../../shared/inbox-support/last-exchange.ts";

/**
 * Server-side home for "what did this agent last say, and what was it asked?".
 *
 * This logic used to exist only as a client helper, which meant every open inbox
 * surface walked the timeline itself -- two projections, up to five pages each,
 * per agent, per poll. The walk itself is unchanged and still lives in the shared
 * module; only the caller moved, so there is exactly one implementation.
 */

/**
 * The SDK's timeline payload is structurally the page the shared reader wants
 * (`entries[].item/seqStart/timestamp`, `hasOlder`, `startCursor`, `error`), but
 * it is typed against the wire protocol rather than our reader's structural
 * type. The cast is confined here, at the single boundary, rather than leaking
 * a looser type into the reader.
 */
async function fetchPage(
  paseo: PaseoApi,
  agentId: string,
  projection: "projected" | "canonical",
  input: { direction: "tail" | "before"; cursor?: ExchangeCursor },
): Promise<ExchangePage> {
  const timeline = paseo.agents.ref(agentId).timeline;
  const page = await timeline.refetch({
    projection,
    direction: input.direction,
    limit: LAST_EXCHANGE_PAGE_LIMIT,
    ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
  });
  return page as unknown as ExchangePage;
}

/** One projection, oldest-to-newest pages, stopping as soon as the tail is whole. */
async function readProjection(
  paseo: PaseoApi,
  agentId: string,
  projection: "projected" | "canonical",
): Promise<LastExchange> {
  return readLastExchange(({ direction, cursor }) => fetchPage(paseo, agentId, projection, { direction, cursor }));
}

/**
 * Latest prompt and reply for one agent.
 *
 * Prefers the projected text the app itself shows, falling back to the canonical
 * timeline -- an agent with no projected projection yet still gets an answer
 * rather than an empty panel.
 *
 * Throws when the host cannot be read; the caller decides whether that is one
 * agent's problem or everyone's.
 */
export async function fetchLastExchange(paseo: PaseoApi, agentId: string): Promise<LastExchange> {
  try {
    const projected = await readProjection(paseo, agentId, "projected");
    if (projected.prompt || projected.agent) return projected;
  } catch (error) {
    // A missing projection is normal, not exceptional: fall through to canonical
    // rather than surfacing an error the user cannot act on.
    console.warn("[inbox] projected timeline exchange failed", agentId, error);
  }
  return readProjection(paseo, agentId, "canonical");
}

export { assistantRunReachesStart, pickLastExchange };
export type { ExchangeEntry, LastExchange };