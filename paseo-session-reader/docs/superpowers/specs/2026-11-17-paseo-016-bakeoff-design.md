# Paseo 0.16 reader bake-off — design and protocol

Date: 2026-11-17
Base commit: `7502eb1` (main)
Status: approved for implementation by the operator ("go create teams")

## Objective

Two independent implementations of the read-aloud plugin, both targeting
Paseo **0.16.0**, measured by one frozen harness:

- **A — staged upgrade**: keep the proven engine, land 0.16 in five stages.
- **B — clean rewrite**: fresh `paseo plugin init`, 0.16 idioms only.

The winner is selected by the pre-registered rule in *Decision rule*, not by
whichever finishes first or looks cleaner.

## Why this is worth doing

Verified against the installed `@getpaseo/plugin@0.16.0` and
`https://paseo.sh/docs/plugins/reference.md`:

| Capability | 0.11 (current) | 0.16 (target) |
|---|---|---|
| Binary payloads | base64 inside JSON | top-level `Uint8Array`, no JSON/base64 |
| Daemon→client push | none | `defineSubscription` + `server.handle({push,signal})` |
| Reactive settings | custom store + retry | `defineSettings` + `useSettings` |
| Settings UI | hand-rolled | `SettingsSection/Card/Row/Switch/Select` |
| Reactive host data | manual sync | `useAgent`, `useAgents`, `usePaseo`, react-query |
| Command palette | none | `addCommandCenterItem` |
| Agent-facing tool | none | `defineAgentTool` |
| Per-agent persistence | memory-only | `paseo.agents.ref(id).setMetadata()` |
| Playback queue | local FIFO guard | shared ordered Paseo voice queue |

Known defect in the current implementation (`server/piper_service.ts`):
one process-wide voice; `setActiveVoice()` kills the worker, so an
agent→agent voice change costs a ~2 s, ~250 MB cold reload.

## Frozen contract (normative)

Both implementations MUST ship this file at `shared/contracts.v2.ts`,
byte-identical to this block. Internal architecture is free.

```ts
// shared/contracts.v2.ts — FROZEN. Amend only via a spec revision.
import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const VOICES = ["norman", "amy"] as const;
export type Voice = (typeof VOICES)[number];

/** Default 0.8 (speed 1.25), clamped to 0.5-1.5. */
export const lengthScaleInput = z
  .number()
  .finite()
  .optional()
  .transform((v) => {
    const scale = typeof v === "number" ? v : 0.8;
    return Math.min(1.5, Math.max(0.5, scale));
  });

const speakInput = z.object({
  text: z.string().min(1).max(3600),
  lengthScale: lengthScaleInput,
  voice: z.enum(VOICES).optional(),
});

/** Complete audio/wav file bytes. MIME is always audio/wav. */
export const readerSpeak = defineRpc({
  name: "reader.speak",
  input: speakInput,
  output: z.instanceof(Uint8Array),
});

export const streamMeta = z.object({
  type: z.literal("chunk"),
  index: z.number().int().min(0),
  mimeType: z.literal("audio/wav"),
  durationMs: z.number().int().min(0),
  textChars: z.number().int().min(0),
});

export const streamDone = z.object({
  type: z.literal("done"),
  chunks: z.number().int().min(0),
});

export const streamError = z.object({
  type: z.literal("error"),
  message: z.string(),
});

export const readerStreamEvent = z.union([
  z.instanceof(Uint8Array),
  streamMeta,
  streamDone,
  streamError,
]);

export const readerStream = defineSubscription({
  name: "reader.stream",
  input: z.object({
    texts: z.array(z.string().min(1).max(3600)).min(1).max(64),
    lengthScale: lengthScaleInput,
    voice: z.enum(VOICES).optional(),
  }),
  event: readerStreamEvent,
});

export const readerPrewarm = defineRpc({
  name: "reader.prewarm",
  input: speakInput,
  output: z.object({
    cached: z.boolean(),
    bytes: z.number().int().min(0),
  }),
});

export const readerVoices = defineRpc({
  name: "reader.voices",
  input: z.object({}),
  output: z.object({
    voices: z.array(z.enum(VOICES)),
    active: z.enum(VOICES),
  }),
});

export const readerStats = defineRpc({
  name: "reader.stats",
  input: z.object({}),
  output: z.object({
    hits: z.number().int().min(0),
    misses: z.number().int().min(0),
    cacheBytes: z.number().int().min(0),
    workers: z.number().int().min(0),
  }),
});
```

### Semantics

1. `reader.speak` returns a complete, playable WAV (RIFF/WAVE, 16-bit PCM).
   Unknown or absent `voice` means the current default voice.
2. `reader.stream` emits, for each input index in ascending order:
   one `chunk` meta event, then exactly one `Uint8Array` of WAV bytes for
   that index. After the last index it emits `done`. A failure emits
   `error` and then ends the subscription. No bytes after `done`/`error`.
3. Releasing the subscription (or aborting `signal`) stops synthesis
   within 1 s and emits nothing afterwards.
4. `reader.prewarm` synthesizes and caches; a second identical call returns
   `cached: true` with the stored byte count.
5. `reader.voices` reports the allowlist and the active voice.
6. `reader.stats` reports cumulative cache hits/misses, cache bytes, and the
   number of live piper workers.
7. Voice switching MUST NOT require dropping an already-warm voice when two
   voices are used alternately (the 0.11 behavior is the defect being fixed).
8. Existing behavior preserved: narration limits, skip/narration filtering,
   stop-latency chunk sizing, fade-in against piper's full-scale onset.

## Scope

### A — staged upgrade

Worktree `/home/x/paseo-session-reader-a`, branch `refactor/paseo-0.16-a`.

0. Bump `@getpaseo/*` to 0.16.0, `requirements.paseo` to `>=0.16.0`,
   typecheck + existing tests green.
1. Performance: binary `reader.speak`; `reader.stream` subscription;
   per-voice worker pool (lazy, LRU cap 2); pre-synthesis LRU cache;
   `agent.turn.after` warm hook.
2. State: `useSettings(readSettings)`, delete
   `client/read-settings-store.ts` retry machinery, Paseo settings components.
3. Surfaces: Command Center items (read last / stop / follow), agent panel
   (queue, voice, history).
4. Capability: `defineAgentTool("speak")`; per-agent voice via
   `paseo.agents.ref(id).setMetadata()`.

Each stage ends with a commit, green typecheck, green tests.

### B — clean rewrite

Worktree `/home/x/paseo-session-reader-b`, branch `refactor/paseo-0.16-b`.

Fresh scaffold from `paseo plugin init` (0.16 template). No inherited
chunking/prefetch/dedupe code. Must ship the frozen contract and the same
user-facing feature set: pills, slash command, follow mode, settings screen,
per-agent voice, stop, narration filtering. Free to pick a different internal
narration strategy (e.g. sentence-level streaming from the start, host queue
instead of a FIFO guard).

## Benchmark protocol

Harness lives outside both trees: `/home/x/paseo-bench` (own git repo), owned
by the neutral harness agent. It imports each implementation's
`index.server.ts` by absolute path under `tsx`, capturing registered handlers
through a mock `PluginServerContext`. Real piper synthesis is used.

Both implementations are addressed identically: same fixture text, same
mock context, same transport shim.

### Fixtures

- `short`: one 800-character assistant reply.
- `session`: 40 messages, 30 000 characters total (the engine's narration cap).
- `burst`: five 300-character replies.
- `mobile`: the short fixture behind a 40 ms RTT and 5 Mbps shim.

### Scenarios (run for A and B, interleaved, 5 runs each)

| # | Scenario | Measures |
|---|---|---|
| 1 | cold `reader.speak`, short | TTFAB cold |
| 2 | warm `reader.speak`, short | TTFAB warm |
| 3 | `reader.stream`, session | total wall, chunk cadence, wire bytes |
| 4 | `reader.prewarm` then `speak` | cache hit latency |
| 5 | norman → amy → norman | voice-switch penalty |
| 6 | burst via `reader.stream` | ordering, duplicates, drops |
| 7 | abort mid-stream | time to silence |
| 8 | mobile profile on scenario 3 | TTFAB / bytes under relay |

### Scored metrics

`ttfab_ms` p50/p95, `wire_bytes_per_read`, `peak_rss_mb`, `workers`.

### Gates (must pass; not scored)

- contract files byte-identical to this spec;
- acceptance suite green for both;
- zero duplicated or lost narration in scenario 6;
- ordering preserved;
- abort to silence ≤ 1 s;
- voice-switch added TTFAB ≤ 300 ms;
- `npm run typecheck` green.

### Decision rule (pre-registered)

1. Both must pass every gate; a gate failure disqualifies that branch.
2. Among qualifiers: lower `ttfab_ms` p95 under the mobile profile wins.
3. Tie-break: fewer wire bytes, then lower peak RSS.
4. If all three differ by < 5 %, prefer **A** (lower maintenance risk).
5. Report raw CSV, per-run values, p50/p95, and machine conditions.
6. Losing branch is kept as `archive/paseo-0.16-b` (or `-a`) for one release.

### Known limitation

`playAudio` runs on the user's device and is not measurable in CI. The
harness simulates playback from WAV duration and measures real
synthesis/transport server-side. Final device confirmation is the operator's
phone spot-check and is reported separately, never as the automated verdict.

## Team topology

| Role | Owns | May not touch |
|---|---|---|
| Coordinator (this session) | spec, contract freeze, worktrees, final verdict | implementation code |
| Harness agent | `/home/x/paseo-bench/**`, acceptance suite, CSV/report | A and B trees |
| A agent | `/home/x/paseo-session-reader-a/**` | B tree, bench |
| B agent | `/home/x/paseo-session-reader-b/**` | A tree, bench |
| Correctness verifier | review of spec conformance | code changes |
| Performance verifier | bench methodology + number integrity | code changes |
| Integrator | runs final comparison, writes `docs/paseo-0.16-benchmark.md` | implementation code |

Rules: no agent edits `shared/contracts.v2.ts` without a spec revision; no
agent crosses worktree boundaries; every stage commit must leave `npm run
typecheck` and `npm test` green.

## Definition of done

1. Both branches build, typecheck, and pass the acceptance suite.
2. Bench report with raw data at `docs/paseo-0.16-benchmark.md`.
3. Pre-registered decision rule applied, winner named with evidence.
4. Winning branch installs cleanly in Paseo 0.16 (`paseo plugin install` from
   the worktree, reload, one manual read on a phone).
5. No regression in narration filtering, stop behavior, or follow ordering.
