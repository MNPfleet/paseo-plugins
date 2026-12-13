# paseo-session-reader — Maintainer's Guide

Reads agent session messages aloud on the Paseo mobile/desktop client via
local piper TTS. Two composer pills per agent, slash commands, auto-read
follow mode, persisted settings, per-agent voices.

## Quick-start box (read this first, ignore everything else until needed)

- Repo root: `/home/x/paseo-session-reader`. Run ALL commands from there.
- Assume `npm ci` already done. If `npm` is missing, stop and report.
- Verify loop: `npm run typecheck && npm test` — all green, nothing committed.
- Budget: guide (~2k) + `client/narrate.ts` + `tests/read.test.ts`
  (~1.5k) ≈ 10k tokens. For skip-list changes, open ONLY those files —
  ignore `index.client.tsx` and everything under `server/`.

## 30-second mental model

- **Client** (`index.client.tsx`, `client/`) builds UI + narration orchestration.
- **Server** (`index.server.ts`, `server/`) synthesizes speech with piper.
- **Shared** (`shared/`) holds the RPC contract + settings schema.
- Audio path per chunk: timeline text → `reader.speak` RPC → piper worker
  → base64 WAV → `client.playAudio` (host plays, resolves at end).
- The host has **no stop-audio API**: Stop cancels everything *except* the
  chunk already playing. Chunk size IS the stop-latency knob (600 chars ≈ 30s).

## File map (who owns what)

| File | Owner | Purpose |
|---|---|---|
| `index.client.tsx` | UI agent | Contribution: pills, slash, settings screen, follow/read orchestration |
| `client/pills.ts` | UI agent | Read + follow pills, double-tap routing, sync, flashes |
| `client/read.ts` | engine agent | chunking, `createReader` (read/stop/follow) |
| `client/narrate.ts` | engine agent | skip lists + strip logic shared by manual + follow |
| `client/speak.ts` | engine agent | `speakWith`: omit-unset rate/voice call-shape rule shared by read + follow |
| `client/follow.ts` | engine agent | Follow engine: settle-then-speak dedup, queue, FIFO play guard |
| `client/playback.ts` | — | Host `playAudio` bridge (never released on cleanup: reload order) |
| `client/read-settings-store.ts` | UI agent | Settings load/save w/ revision-conflict retry (no hooks) |
| `client/read-settings-screen.tsx` | UI agent | Settings screen (auto-read, speed, tap mode, voice) |
| `index.server.ts` | engine agent | `reader.speak` handler, settings registration, worker warmup |
| `server/piper_service.ts` | engine agent | Warm-worker supervisor + per-voice switching |
| `server/piper_cli.ts` | engine agent | Voice allowlist (`VOICES`), CLI fallback, WAV utils |
| `server/tts.ts` | engine agent | sanitize → synthesize → onset-anchored fade-in |
| `server/piper_worker.py` | engine agent | Long-lived python voice process (newline JSON protocol) |
| `shared/contracts.shared.ts` | shared | `reader.speak` RPC (text, lengthScale, voice allowlist) |
| `shared/read-settings.ts` | shared | Settings schema v3 (autoRead, speed, tapMode, voice) + migrate |
| `tests/read.test.ts` | — | Narration + chunking unit tests (see below) |

Owner = who to coordinate with before changing the file (engine = narration/audio
correctness at stake; UI = pill/index behavior; shared = needs both sides).

## Pills (current design — do not regress without user approval)

- **Speed pill** (`read-speed`): speed icon + value (`Turtle 1x`, `Gauge
  1.25x`, `Rabbit 1.5x`, `Zap 2x`) so the level reads where the label is
  crowded out. Idle single tap reads the last message (after a 200ms
  double-tap window); double-tap reads the last 2 instead. While reading it
  becomes CircleStop + "Stop" (instant action); any tap stops. Both tap
  outcomes are reads, so mistimed gestures stay harmless. If the host ever
  rejects a dynamic icon, registration retries once with Gauge rather than
  losing every pill. Proven `action` buttons only — no menus, no popovers,
  no custom touch handling.
- **Follow pill** (`read-follow`): waveform + dot (○/●). Single tap toggles
  auto-read (after the same window); double-tap cycles speed 1→1.25→1.5→2x
  (the speed pill repaints to confirm).
- Host requires icon AND label on every pill (empty/omitted labels break or
  fall back to titles — proven by experiment). Alignment is host-drawn.
- History lesson: tap-chains, sheets, icon-only and text-only pills were all
  tried and rejected by the user. Keep two pills, keep text minimal.

## Narration rules (read.ts, tested in tests/read.test.ts)

- `extractNarrative` + `isSkippedNote` both read these lists: one array edit
  covers both paths. Entries are lowercased + leading-trimmed before matching, so
  write prefixes lowercase with trailing colon.
- Whole-message skip (prefix list) vs strip-and-keep (fenced blocks): skip
  whole only when the message IS the note; if human text surrounds it,
  strip the scaffolding and keep the remainder.

- `extractNarrative`: user/assistant messages only; memory-note prefixes
  (`remember:`, `memory:`, `compaction`, …) skip whole; **fenced system
  blocks are stripped, human remainder always reads** (never skip a whole
  spoken message for containing scaffolding).
- Skip lists live in `client/narrate.ts`: `SKIPPED_PREFIXES`,
  `SKIPPED_CONTAINS` — extend with the exact quoted first words
  of anything new that leaks through. Append new prefixes at the end of
  `SKIPPED_PREFIXES`, one per line, double-quoted with trailing comma.
  Entries are lowercased + leading-trimmed before matching, so write them lowercase
  with trailing colon — matching is case-insensitive automatically.
- Test template (append inside the matching `describe` in
  `tests/read.test.ts`, vitest style):
  ```ts
  it("skips <what> notes", () => {
    expect(isSkippedNote("Prefix here: ...")).toBe(true);
    expect(extractNarrative([a("real answer"), a("Prefix here: ...")], "last")).toBe("real answer");
  });
  ```
- Chunks: first 350 chars (sentence-boundary cut), rest 600 (whitespace cut).
  Smaller = faster start + snappier stop; larger = fewer RPCs.

## Voices

- Allowlist in `server/piper_cli.ts` (`VOICES`): Norman (default), Amy.
  User's locked picks — do not change defaults without asking.
- Per-agent: slash `voice male|female|norman|amy` sets a memory-only override for that
  agent (gone on reload); agent titles containing `ellis` always get Amy
  (`FEMALE_VOICE_TITLES`); Settings voice stays the global default.
- Switching drops the worker; next read cold-loads (~2s), then warm.
- More voices = add `.onnx` + map entry + settings enum + screen chip.

## Follow mode (auto-read)

- Settles 400ms after last stream event, dedups by text, queue cap 8,
  one audio stream max (FIFO guard), stop/follow share generation.
- 400ms floor: shorter risks reading fragments (dedup then loses the rest).
- Max 2 concurrent follows: a third releases the oldest. New agents never
  auto-follow silently beyond that — default is off; toggle per agent.

## Dev loop (always in this order)

```bash
npm run typecheck && npm test        # all tests must stay green
paseo plugin reload paseo-session-reader
sleep 4; paseo plugin logs paseo-session-reader  # expect "Plugin ready"
# phone: force-close + reopen the Paseo app to fetch the new client bundle
```

Step 1 alone suffices for unit-level changes; steps 2–4 are required when
runtime behavior changes (anything the phone plays, shows, or follows).

## Troubleshooting

| Symptom | Cause → fix |
|---|---|
| Pills missing entirely | registration threw (bad icon name?) or stale mobile bundle → reopen app |
| Stop feels dead | in-flight chunk tail (≤30s) — by design, no cancel API |
| First word clipped | fade-in covers onset; if persists, lengthen ramp in `tts.ts` |
| Whole message skipped | check skip lists vs actual text; prefer stripping over skipping |
| All-Amy/everything-one-voice | check persisted Settings voice + name rule + per-agent overrides |
| Cold starts every tap | worker died — `ps` for `piper_worker.py`; logs show fallback |
| Locked screen stops new audio | host suspends plugin JS; in-flight chunk finishes (no fix available) |

## Open maintainer requests (need Paseo host, not this plugin)

1. `stopAudio()` / cancel handle for `playAudio`.
2. Background execution so follow works with the app closed.
