# Advisor Suggestions

After a primary agent finishes a turn with a question or decision, a
dedicated advisor agent suggests what to send next. On desktop the best
suggestion appears as a composer placeholder (Tab to fill); on mobile and
compact layouts each suggestion appears as a card with Send and Copy. Every
suggestion is also written as an advisor row on the primary agent's
timeline, so multi-advisor output stays auditable.

## How it works

When a primary agent's turn completes, the plugin checks the turn: it must
be completed (not failed or canceled), come from a real agent (not a
subagent), and be at least the second exchange. In question-only mode the
primary's last message must ask something — ending with `?`, using a
decision verb (should, decide, approve, merge, ship, and similar), or
holding a pending question permission. Every-turn mode skips that last
check.

On trigger, the plugin condenses the transcript (recent user and agent
text plus one line per tool call, capped at 6000 characters by default),
sends it to each mapped advisor in parallel, and publishes the results.
The client polls for them; there is no push channel.

## Mapping

Settings hold `advisorPairs`, a list of `{ primaryId, advisorIds,
enabled }`. One entry with one advisor is a fixed pair. Several entries
are configurable pairs. One entry with several advisor IDs is an advisor
pool. An agent listed as an advisor can never trigger advisors itself,
so advisor loops are impossible. A new trigger for a primary aborts that
primary's previous pending run.

Other settings: `triggerMode` (`question-only` or `every-turn`),
`condensedCharLimit` (default 6000), `liveTimeoutMs` (default 25000,
always clamped under the 30 second hook budget), `snapshotOnBusy`
(default true). `proactive` is present but disabled in v1.

## Live and snapshot

When the advisor is idle, it answers live from its own session. When the
advisor is busy, unknown, times out, or errors — and `snapshotOnBusy` is
on — the plugin first tries a voice clone: a short-lived
`[advisor-shadow]` agent on the advisor's own provider and model, archived
immediately after its one advisory turn. If that fails too, it falls back
to an offline extractive note. Both fallbacks are clearly tagged as not
live. The card shows an amber snapshot badge in that case, never passing
a fallback off as live advice. If both paths fail, nothing is shown. A
queued live upgrade replaces the snapshot card when the advisor's own
turn ends.

## What it sends and where

The condensed transcript (user and agent text plus tool names and
statuses — no file contents, no reasoning traces) is sent to each
advisor's provider through the daemon. The live path stays inside the
daemon SDK in the advisor's own session. The voice-clone fallback makes
one provider call from a temporary shadow agent (archived right after);
the extractive fallback makes no provider call and saves no session. Suggestions live in daemon memory and
are cleared on restart; the timeline rows persist with the agent.

## Limits

Requires Paseo 0.11.2 or newer. Suggestions arrive within about 10
seconds of the primary's turn. The composer placeholder is best-effort:
if Paseo changes composer rendering, the card remains the fallback.
Wildcard primaries and proactive interjection are not in v1.
