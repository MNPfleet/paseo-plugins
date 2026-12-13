# EVIDENCE.md — agent-relay-fleet (Lane B)

All commands were run on the build host in `/home/x/2BFD-AF42-command/plugins/agent-relay-fleet`. Times are UTC.
First generated 2026-12-11T02:04:51Z to close Santa R2 (both reviewers reported EVIDENCE.md missing).
Re-verified end-to-end on 2026-12-12T03:38:48Z (Lane B completion run); every result below is from
that re-run. The only drift from the 2026-12-11 run was the live plugin count in section 6
(41 → 50 configured plugins); the plugin itself remains absent.

## 1. `npm run typecheck`

```
$ npm run typecheck

> agent-relay-fleet@1.0.0 typecheck
> tsc --noEmit

typecheck exit: 0
```

## 2. `npm run lint` (tsc strict unused-locals lint)

```
$ npm run lint

> agent-relay-fleet@1.0.0 lint
> tsc --noEmit --noUnusedLocals --noUnusedParameters

lint exit: 0
```

## 3. `npm run build` (emits to dist/)

```
$ npm run build

> agent-relay-fleet@1.0.0 build
> tsc -p tsconfig.build.json

build exit: 0
```

Fresh output confirmed: `dist/index.server.js` and `dist/server/service.js` (and the rest of
`dist/{client,server,shared,tests}`) were rewritten at 2026-12-12T03:38Z.

## 4. `npm test`

```
$ npm test

> agent-relay-fleet@1.0.0 test
> node --import tsx --test tests/*.test.ts

✔ the CLI allowlist accepts only read and contact commands (2.824649ms)
✔ the CLI allowlist rejects destructive and malformed invocations (2.220149ms)
✔ buildInvocation prefixes remote hosts and rejects option-like hosts (3.452892ms)
✔ RealPaseoCli reports a missing executable (25.597172ms)
✔ RealPaseoCli enforces a timeout (315.28384ms)
✔ RealPaseoCli reads the CLI version (5.579273ms)
✔ a random agent id still validates as a UUID (0.50025ms)
✔ parseJsonValue accepts a whole document or the last JSON line (2.162425ms)
✔ parseSendResponse reads accepted and messageId (0.437615ms)
✔ parseSendResponse rejects a non-accepted response (0.963714ms)
✔ parseErrorEnvelope reads nested and top-level errors (0.320054ms)
✔ isAgentNotFound detects the CLI error envelope and text (0.415258ms)
✔ extractLogItems reads array and wrapped log payloads (0.372622ms)
✔ hasDeliveryAck requires an assistant message containing the marker (0.281046ms)
✔ parseInspectAgent handles PascalCase payloads (0.81854ms)
✔ parseInspectAgent treats archivedAt as archived (0.312745ms)
✔ parseAgentList reads a bare array and an agents wrapper (0.697417ms)
✔ parseDaemonVersion reads top-level and nested payloads (0.265836ms)
✔ resolveDataDir expands ~ and accepts a safe temp path (26.047891ms)
✔ resolveDataDir refuses roots, home, system directories, and relative paths (2.27498ms)
✔ ensurePrivateDir refuses a symlinked data directory (9.406212ms)
✔ writeFileAtomic writes 0600 content and creates a 0700 parent (12.298104ms)
✔ writePrivateFile never overwrites an existing file (10.363792ms)
✔ HostStore always approves local and persists remote approvals (29.776387ms)
✔ HostStore refuses invalid hosts and local revocation (2.343742ms)
✔ HostStore refuses to reset a corrupt approval file (2.568575ms)
✔ Limiter bounds concurrency and rejects queue overflow (23.052081ms)
✔ Limiter waits for a token instead of exceeding the rate (1.175501ms)
✔ ReceiptStore reserves, completes, and deduplicates by request hash (44.56985ms)
✔ ReceiptStore expires entries and enforces the entry cap (13.259823ms)
✔ ReceiptStore refuses to reset a corrupt file (2.314571ms)
✔ SeatRegistry persists atomically with private permissions and a backup (30.710172ms)
✔ SeatRegistry serializes concurrent updates (16.320596ms)
✔ SeatRegistry refuses to reset corrupt or schema-invalid files (2.78415ms)
✔ normalizeLabel collapses whitespace and lowercases (2.180663ms)
✔ isEllisLabel catches exact, spaced, hyphenated, and underscored Ellis labels (0.507711ms)
✔ HostSchema accepts local, host:port, and http(s) endpoints (1.692889ms)
✔ HostSchema rejects option-like, whitespace, and control-character hosts (0.927286ms)
✔ SeatLabelSchema bounds labels and rejects control characters (0.748871ms)
✔ UuidSchema requires a canonical UUID (1.069997ms)
✔ normalizeRuntimeStatus maps known statuses and falls back to unknown (1.882071ms)
✔ registering a seat binds a live agent and snapshots counts (33.890945ms)
✔ only one Ellis seat can be live and replacement must be explicit (11.79042ms)
✔ labels and agents cannot back two live seats (4.839195ms)
✔ registration refuses missing and archived agents (1.294915ms)
✔ relay messages reach relay-only seats and lane work routes only to the CEO (43.736852ms)
✔ interrupts require urgency and an explicit reason (6.896075ms)
✔ idempotency replays receipts and never stores message text (13.569892ms)
✔ strict acknowledgement fails closed while lenient delivery reports unverified (1014.736508ms)
✔ reasoning activity without an ARF-ACK is reported as activity (507.748236ms)
✔ send rejection surfaces the CLI error and is not retried automatically (8.476011ms)
✔ message size and emptiness are validated before delivery (2.338476ms)
✔ remote hosts require approval and cannot be revoked while seats are live (16.427665ms)
✔ verify tracks runtime status, archives, and missing agents (6.689106ms)
✔ seat lifecycle rules protect retired and live records (10.953689ms)
✔ version gating blocks old daemons and allows the basic CLI fallback (5.293536ms)
✔ an unparsable daemon version fails closed (0.748327ms)
✔ scan lists agents and marks registered ids (3.140899ms)
✔ health reports registry corruption without resetting it (1.936907ms)
✔ health probes the CLI version when requested (0.841255ms)
✔ purge removes only plugin data and keeps unknown files (6.34027ms)
✔ parseSemver reads stable, prefixed, and prerelease versions (3.971136ms)
✔ compareSemver orders versions numerically (0.462333ms)
✔ evaluateVersion gates the fleet UI at 0.20.0 and the CLI at 0.18.2 (0.715049ms)
✔ evaluateVersion falls back to the CLI only when the daemon version is absent (0.356858ms)
✔ evaluateVersion fails closed when the daemon version is unparsable (0.331661ms)
✔ atLeast handles a missing version (1.09845ms)
ℹ tests 67
ℹ suites 0
ℹ pass 67
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 2155.686294
test exit: 0
```

10 test files are executed (`tests/*.test.ts`); the runner reports 67 tests, 67 pass, 0 fail.

## 5. `npm run test:load` (50 concurrent deliveries, bounded backpressure)

```
$ npm run test:load

> agent-relay-fleet@1.0.0 test:load
> tsx tests/load-smoke.ts

{"ok":true,"deliveries":50,"elapsedMs":542,"peakCliConcurrency":4,"sendCalls":50,"receipts":50}
test:load exit: 0
```

## 6. `npm run check:not-installed` (lane isolation: plugin not in live list or baseline)

```
$ npm run check:not-installed

> agent-relay-fleet@1.0.0 check:not-installed
> node scripts/check-not-installed.mjs

PASS: 50 configured plugins; agent-relay-fleet absent from live list and baseline snapshot
check:not-installed exit: 0
```

The count is the live number of configured plugins on the host; it was 41 on 2026-12-11 and 50 on
2026-12-12. Independent cross-check: `paseo plugin ls | grep -i agent-relay-fleet` returns no match.

> **Superseded (round-3 scrub, 2026-12-12):** the plugin was externally installed later that day
> (see §10) — `check:not-installed` now FAILs by design and the cross-check above now matches.
> Live configured count at scrub time: 45. The verbatim block above is the historical record.

## 7. Secrets scan (no literals in source/tests/evidence)

```
$ grep -RInE 'PrivateKey|PresharedKey|BEGIN [A-Z ]*PRIVATE KEY|password[[:space:]]*=|token[[:space:]]*=' . --include=*.ts --include=*.tsx --exclude-dir=node_modules --exclude-dir=dist
./server/cli.ts:127:    const token = rest[index];
./server/cli.ts:134:    if (token === "--no-wait") {
./server/cli.ts:138:    if (token === "--json") {
./server/cli.ts:145:    if (token === "--prompt-file") {
./server/cli.ts:148:    } else if (token === "--behavior") {
```

All five matches are the local CLI argv-parsing variable named `token`; no key material, password,
or secret literal is present. No other file matched.

## 8. Residual gaps (known, not evidence of failure)

These are deliberately unproven by this lane and must not be read as passing:

1. **No live-daemon end-to-end run.** Every test uses in-memory CLI doubles (README states this).
   No real `paseo send` / `paseo wait` / `paseo logs` round-trip and no real `ARF-ACK` receipt has
   been observed.
2. **Plugin never loaded by Paseo.** Install/enable is a separate operator GO. As a result the
   manifest (`paseo-plugin.json`), RPC registration (`arf.*`), settings schema validation, sidebar
   entry, and the Hosts/Health tabs have not been exercised inside a running Paseo.
3. **Version gate only unit-tested.** Synthetic payloads are tested; the live CLI here is
   `0.21.1` (full-mode range) but the gate has not been run against it through the daemon.
4. **Remote-host paths unproven live.** `--host` prefixing and per-host approval are covered by
   unit tests only; no approved remote host was contacted.
5. **`dist/` is compiler output only and not executed.** Tests run TS via `tsx`; no smoke test of
   the emitted JS, and no bundler step.
6. **Client UI has no automated tests.** `tests/*.test.ts` cover server/shared only; React
   components (`client/`) are untested.
7. **No CI.** All six commands were run manually on this host; nothing pins them to a pipeline.
8. **No coverage metric** is produced by `node --test`.
9. **Secrets scan is heuristic** (grep patterns in section 7); no gitleaks/trufflehog run and no
   `npm audit` dependency check in this evidence.
10. **`check:not-installed` depends on a fixed external baseline**
    (`/home/x/2BFD-AF42-command/review-harness/snapshots/plugin-ls-before.txt`, overridable via
    `ARF_PLUGIN_LS_BASELINE`); it is not vendored in this repo.

## 9. Install state

The plugin is deliberately NOT installed or enabled. `paseo plugin ls` contains no
`agent-relay-fleet` entry (verified live on 2026-12-12T03:38Z), and the pre-install baseline at
`/home/x/2BFD-AF42-command/review-harness/snapshots/plugin-ls-before.txt` does not contain it either.

## 10. Round-2 corrections (2026-12-12) — installed externally; live-CLI smoke added

1. **Install state superseded.** Section 9 above (verified 2026-12-12T03:38Z)
   recorded the plugin as not installed. It is now installed and enabled by
   an external action (not by any lane pass; no install/enable command was
   run from this lane):
   - `paseo plugin ls` shows `agent-relay-fleet  running  ENABLED=yes`.
   - `paseo plugin logs agent-relay-fleet` shows `Loading plugin` then
     `Plugin ready` in the live daemon.
   - `npm run check:not-installed` now fails as designed:
     `FAIL: agent-relay-fleet is configured (enabled=true)`.
   The plugin was NOT disabled or removed here (user-visible change needs a
   separate GO). Owner should confirm who installed it and whether it stays.
2. **Live-CLI smoke added.** `tests/live-cli-smoke.ts` (`npm run test:live`,
   opt-in, not part of `npm test`) drives the production FleetService with
   the real `RealPaseoCli` against the local daemon, read-only (health
   version probe + 50 concurrent `scanAgents("local")`, temp registry, no
   seats registered, no mail sent). Live result 2026-12-12:
   `{"ok":true,"mode":"live-cli (RealPaseoCli, read-only)","cliVersion":"0.21.1","daemonVersion":"0.21.1","runtimeMode":"full","healthMs":257,"scans":50,"scanMs":1323,"agentsSeen":198}`
   This answers the SantaC R3 transport objection for read paths; the
   send/ACK path remains covered by the FakePaseoCli load smoke plus unit
   tests (a live send requires a real seat + agent and is not performed here).
3. **`package.json` `files`** trimmed of nonexistent entries
   (`index.client.ts`, `index.server.tsx`).

Section 8 residuals 2–3 are narrowed by (1)–(2): the plugin HAS now been
loaded by a running Paseo and the version gate HAS run against the live
0.21.1 CLI/daemon. Live send/ACK, remote hosts, client UI tests, and CI
remain open.

## 11. CodeBot adjudication (2026-12-12) — Lane B decisions 3–4

1. **Keep running.** The external install (§10) stands; do not remove —
   removal could disrupt the host. (Who installed it remains to be
   documented by the owner.) `check:not-installed` failing is expected
   while installed and must not be "fixed" by hiding the plugin.
2. **Evidence standard accepted.** FakePaseoCli send-path smoke +
   RealPaseoCli live read-path smoke (§10) are sufficient; a live
   send/ARF-ACK round-trip is nice-to-have, not a blocking gate. Ship
   with current evidence.

## 12. Round-3 scrub (2026-12-12)

§6 bannered superseded (plugin externally installed later that day, §10;
live count 45 at scrub time). README Development now lists `lint`/`build`/
`test:live`. No code change; gates unchanged (67 tests + live smoke pass).
(One round-2 reviewer verdict for this lane was invalid — it echoed
round-1 claims contradicting the files present; a fresh reviewer is being
dispatched to replace that seat.)
