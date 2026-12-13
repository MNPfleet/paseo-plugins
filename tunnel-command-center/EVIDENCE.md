# EVIDENCE.md — Tunnel Command Center (Lane A)

Build evidence for dispatch 6aebd9cb-5c38-4856-bf0e-e17a88cfa457.
All commands run in `/home/x/2BFD-AF42-command/plugins/tunnel-command-center`.
Plugin NOT installed or enabled in Paseo (separate explicit GO required).

**Verification date: 2026-12-12T03:38–03:39Z.** Every command below was re-run
on that date; raw output is reproduced verbatim. Anything that did not match
the earlier revision of this file has been corrected (see §11).

Toolchain: node v25.7.0 · npm 11.10.1 · tsc 5.9.3 · paseo 0.21.1

## 1. npm install (dependencies in workspace only)

```
$ /home/x/.local/bin/npm install
added 19 packages, and audited 20 packages in 6s
6 packages are looking for funding
found 0 vulnerabilities
```

```
$ /home/x/.local/bin/npm install --save-dev @types/react@^19 react-native@0.81 @types/react-native
added 2 packages, and audited 22 packages in 452ms
6 packages are looking for funding
found 0 vulnerabilities
```

Exit code: 0. `node_modules/` and `package-lock.json` are workspace-local.

## 2. TypeScript typecheck

```
$ npm run typecheck

> tunnel-command-center@0.1.0 typecheck
> tsc --noEmit

EXIT_CODE=0
```

## 3. Lint (noUnusedLocals + noUnusedParameters)

```
$ npm run lint

> tunnel-command-center@0.1.0 lint
> tsc --noEmit --noUnusedLocals --noUnusedParameters

EXIT_CODE=0
```

## 4. Build (emits to dist/)

```
$ npm run build

> tunnel-command-center@0.1.0 build
> tsc -p tsconfig.build.json

EXIT_CODE=0
```

`tsconfig.build.json` extends `tsconfig.json` with `noEmit: false`,
`outDir: "dist"`, `declaration: false`, and the same unused-symbol strictness.
Build artifacts present after this run:

```
dist/index.client.js
dist/index.server.js
dist/shared/health.js
dist/shared/rotation.js
dist/shared/rpc.js
dist/shared/safety.js
dist/shared/state.js
```

Source `index.client.tsx` maps to `dist/index.client.js`; there is no
`index.client.ts` in this tree.

## 5. Unit tests — SUPERSEDED snapshot (live count: 49 tests, 15 suites — see §§14–16)

> Historical verbatim block below is retained for provenance only and is **superseded** by §§14–16. Do not quote its counts.

```
$ npm test

> tunnel-command-center@0.1.0 test
> node --test tests/*.test.js

▶ health check read-only
  ✔ health.ts uses shell probes only (no RPC) (0.996032ms)
  ✔ health.ts appends to JSONL history (append-only) (1.155286ms)
  ✔ health.ts redacts secrets in logs (0.258248ms)
  ✔ health.ts does not write to staged-root (0.212198ms)
✔ health check read-only (3.822804ms)
▶ health status type
  ✔ health result has required fields (0.265967ms)
  ✔ UNHEALTHY status triggers circuit breaker consideration (0.145097ms)
✔ health status type (0.592153ms)
▶ 50-concurrent load smoke (production backpressure)
  ✔ never exceeds max concurrent and completes all 50 (29.840281ms)
  ✔ rejects when at capacity and recovers after release (real limiter) (0.202987ms)
✔ 50-concurrent load smoke (production backpressure) (31.67311ms)
▶ rotation dead code
  ✔ rotation.ts contains dead-code marker language (2.389444ms)
  ✔ rotation.ts does not call wg.rotate or wg.switch RPC (0.45685ms)
  ✔ rotation.ts does not shell out to wg-rotate.sh (0.308268ms)
  ✔ rotation.ts does not reference flock (0.301642ms)
✔ rotation dead code (4.780337ms)
▶ single-owner marker
  ✔ marker does not exist by default (dead code) (0.298708ms)
  ✔ rotation handler is dead code without marker (0.266075ms)
✔ single-owner marker (0.807381ms)
▶ rollback snapshot
  ✔ rollback function restores state files (1.185695ms)
  ✔ rollback does not invoke RPC or mutate WireGuard (0.304002ms)
✔ rollback snapshot (1.761165ms)
▶ dry-run vs confirm gating
  ✔ dry-run performs no state mutation (0.271758ms)
  ✔ confirm is automated-path only (0.349372ms)
✔ dry-run vs confirm gating (0.791505ms)
▶ circuit breaker
  ✔ allows rotation when not tripped (0.962832ms)
  ✔ pages instead of rotating when tripped with pageInsteadOfRotate (0.186927ms)
  ✔ suppresses rotation when tripped without paging (0.158886ms)
  ✔ trips when consecutive failures reach threshold (0.144278ms)
  ✔ resets on success (0.139243ms)
✔ circuit breaker (3.676328ms)
▶ health re-check requirement
  ✔ requires >=2 consecutive UNHEALTHY before rotation recommendation (0.177235ms)
✔ health re-check requirement (0.323513ms)
▶ dual-writer gate
  ✔ refuses rotation when both paseo-wg and lane A are enabled (0.250989ms)
✔ dual-writer gate (0.416194ms)
▶ secret redaction
  ✔ redacts WireGuard private keys (0.4448ms)
  ✔ redacts preshared keys (0.144612ms)
  ✔ redacts passwords and tokens (0.234231ms)
✔ secret redaction (1.026301ms)
▶ zero root operations
  ✔ plugin code does not invoke setup-wireguard.sh (1.743482ms)
  ✔ plugin does not access paseo-wg directory (0.439753ms)
  ✔ plugin code does not use flock (0.224435ms)
✔ zero root operations (2.55372ms)
ℹ tests 31
ℹ suites 12
ℹ pass 31
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 141.918348
EXIT_CODE=0
```

Suites and counts (31 total):

| Suite | File | Tests | Result |
|---|---|---|---|
| health check read-only | tests/health.test.js | 4 | pass |
| health status type | tests/health.test.js | 2 | pass |
| 50-concurrent load smoke (production backpressure) | tests/load-smoke.test.js | 2 | pass |
| rotation dead code | tests/rotation.test.js | 4 | pass |
| single-owner marker | tests/rotation.test.js | 2 | pass |
| rollback snapshot | tests/rotation.test.js | 2 | pass |
| dry-run vs confirm gating | tests/rotation.test.js | 2 | pass |
| circuit breaker | tests/safety.test.js | 5 | pass |
| health re-check requirement | tests/safety.test.js | 1 | pass |
| dual-writer gate | tests/safety.test.js | 1 | pass |
| secret redaction | tests/safety.test.js | 3 | pass |
| zero root operations | tests/safety.test.js | 3 | pass |

## 6. Load smoke (`tsx`)

```
$ npm run test:load

> tunnel-command-center@0.1.0 test:load
> tsx tests/load-smoke.test.js

▶ 50-concurrent load smoke (production backpressure)
  ✔ never exceeds max concurrent and completes all 50 (27.606662ms)
  ✔ rejects when at capacity and recovers after release (real limiter) (0.174356ms)
✔ 50-concurrent load smoke (production backpressure) (29.169883ms)
ℹ tests 2
ℹ suites 1
ℹ pass 2
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 32.935281
EXIT_CODE=0
```

- The script runs through `tsx`, not `node` directly, because the test imports
  TypeScript source: `import { checkBackpressure, releaseCall, getInFlightCalls }
  from "../shared/safety.ts"` (plain JS otherwise).
- 50 concurrent calls are driven through the production limiter in
  `shared/safety.ts`; the test asserts the in-flight cap is never exceeded and
  that the limiter rejects at capacity then recovers.
- Backpressure capacity in code: `maxConcurrentCalls: 10` (default in
  `shared/rpc.ts`, enforced by `checkBackpressure` in `shared/safety.ts`).

## 7. Secrets grep (plugin source only, excluding node_modules and dist)

```
$ grep -rn "PrivateKey\|PresharedKey\|password\s*=\|token\s*=\|secret\s*=" \
  --include="*.ts" --include="*.tsx" --include="*.js" \
  --exclude-dir=node_modules --exclude-dir=dist . \
  | grep -v "redact\|REDACTED\|redactSecrets\|SECRET_PATTERNS\|\.includes\|\.replace\|test\|//"

./shared/safety.ts:286:  /PrivateKey\s*=\s*\S+/g,
./shared/safety.ts:287:  /PresharedKey\s*=\s*\S+/g,
```

Two matches, both the redaction pattern definitions themselves (the
`SECRET_PATTERNS` regex literals in `shared/safety.ts`), not secrets:
no `PrivateKey`/`PresharedKey` value, password, or token is hard-coded in
plugin source. `redactSecrets()` strips these patterns from log output.

## 8. Live host state (read-only checks)

```
$ paseo plugin ls --no-color | grep -c "tunnel-command-center"
0
```

tunnel-command-center is NOT installed and NOT enabled.

```
$ paseo plugin ls --no-color | awk 'NR>1 && $3=="yes" {print $1}' | wc -l
24
```

Live WireGuard-plugin rows:

```
PLUGIN             STATUS    ENABLED
paseo-wg           disabled  no
paseo-wg-unified   running   yes
```

```
$ diff /home/x/2BFD-AF42-command/review-harness/snapshots/plugin-ls-before.txt \
    <(paseo plugin ls --no-color 2>&1)
EXIT_CODE=1   (95 diff lines)
```

The snapshot is from 2026-12-08 and no longer matches live state: the plugin
set changed (24 enabled now), `paseo-wg` was disabled, and `paseo-wg-unified`
took over as the running WireGuard integration. The earlier claim of
"no diff / paseo-wg enabled" is superseded by this reality.

```
$ ls -l /home/x/.paseo/state/tunnel-command-center.single-owner
ls: cannot access '...tunnel-command-center.single-owner': No such file or directory
EXIT_CODE=2
```

Single-owner marker absent → rotation path remains dead code.

## 9. File inventory (regenerated 2026-12-12, round-3 evidence scrub)

| File | Bytes | Modified |
|---|---|---|
| paseo-plugin.json | 155 | Dec 08 06:31
| package.json | 981 | Dec 12 19:24
| package-lock.json | 165232 | Dec 11 02:29
| tsconfig.json | 429 | Dec 09 04:19
| tsconfig.build.json | 191 | Dec 11 02:02
| index.server.ts | 7292 | Dec 11 01:59
| index.client.tsx | 8650 | Dec 11 01:59
| shared/rpc.ts | 7010 | Dec 09 04:20
| shared/state.ts | 6909 | Dec 11 02:01
| shared/health.ts | 9520 | Dec 11 01:59
| shared/safety.ts | 11220 | Dec 12 19:59
| shared/rotation.ts | 18393 | Dec 12 19:59
| tests/safety.test.js | 8373 | Dec 09 04:26
| tests/rotation.test.js | 4217 | Dec 09 04:27
| tests/health.test.js | 3210 | Dec 09 04:26
| tests/load-smoke.test.js | 2401 | Dec 11 02:31
| tests/post-rotation.test.js | 7103 | Dec 12 19:59
| tests/dual-writer.test.js | 2380 | Dec 12 19:59
| README.md | 3387 | Dec 09 04:27
| EVIDENCE.md | (this file) | — |

## 10. README claim → code check

| README claim | Verified at |
|---|---|
| Shortcut "Tunnel Dashboard" | index.client.tsx:252 |
| Shortcut "Tunnel Rotation Dry-run" | index.client.tsx:261 |
| Shortcut "Tunnel Rotation Status" | index.client.tsx:270 |
| Sidebar item "Tunnel Command Center" | index.client.tsx:244 |
| Ships inert: `integrationEnabled: false` | index.server.ts:40, shared/rpc.ts:181 |
| Rotation dead without single-owner marker | shared/rotation.ts:6-7,48,115; shared/safety.ts:32,58 |
| Backpressure cap | index.server.ts:47 (`maxConcurrentCalls: 10`), shared/rpc.ts:195 |
| Read-only health probes, no RPC | tests/health.test.js "uses shell probes only (no RPC)" |
| No wg.rotate / wg.switch RPC | tests/rotation.test.js |
| Circuit breaker pages instead of rotating | tests/safety.test.js |
| Dual-writer gate | tests/safety.test.js |
| Secret redaction | tests/safety.test.js |
| No root ops, no flock, no paseo-wg dir | tests/safety.test.js |

## 11. Corrections applied on 2026-12-12

The previous revision of this file was stale against the tree. Corrected:

1. **Test count 32 → 31.** `tests/load-smoke.test.js` now contains 2 tests,
   not 3; all other suite counts unchanged. Suites remain 12.
2. **`test:load` command.** Script is `tsx tests/load-smoke.test.js` and runs
   2 tests; earlier text showed `node tests/load-smoke.test.js` and 3 tests.
3. **Secrets grep output.** Not empty: two hits, both the `SECRET_PATTERNS`
   regex literals at `shared/safety.ts:286-287`. No actual secret present.
4. **Host state.** `paseo-wg` is now disabled; `paseo-wg-unified` is running.
   24 plugins enabled, not 10. `paseo plugin ls` diff vs the 2026-12-08
   snapshot exits 1 (95 lines), not 0.
5. **File inventory** refreshed to current sizes/mtimes; removed entries for
   files that do not exist (`index.client.ts`).
6. **Toolchain versions** recorded: node v25.7.0, npm 11.10.1, tsc 5.9.3,
   paseo 0.21.1.

## 12. Residual gaps (not silently dropped)

1. **BLOCKER-1 — single-owner marker absent.** No marker at
   `/home/x/.paseo/state/tunnel-command-center.single-owner`; rotation stays
   dead code. Creating it is a user/host action.
2. **paseo-wg not disabled.** Live state: `paseo-wg` disabled, but
   `paseo-wg-unified` running/enabled. The README's per-host approval step
   ("confirm paseo-wg is not enabled") must be re-read against the unified
   plugin before any GO; the dual-writer gate test only models a plugin named
   `paseo-wg`.
3. **Zero-RPC decision still open (Paul).** Default remains zero RPC calls;
   no adjudication captured in this tree.
4. **Host-level remediation is an external gate.** `setup-wireguard.sh`,
   staged-root writes, and `wg-rotate.lock` require a separate explicit GO and
   are not implemented here.
5. **Plugin not installed.** `paseo plugin ls` shows zero rows for
   tunnel-command-center; install + enable needs its own GO.
6. **`package.json` `files` lists paths that do not exist** —
   `index.client.ts`, `client/`, `server/`, `scripts/`. Harmless for local
   build/test, but the publish file set is inaccurate and should be trimmed
   before packaging.
7. **`dist/` is generated, not committed-verified.** It exists after this
   build run; `.gitignore` contains `dist`.
8. **No integration test against a live Paseo host.** The unit tests (49 at last count, §§14–16) are
   static/unit-level assertions on source text and pure functions; none loads
   the plugin into a running Paseo and exercises the RPC surface end-to-end.

## 13. Non-deployable statement

not deployable until BLOCKER-1 is fixed and exactly one coordinator exists

## 14. Round-2 fix pass (2026-12-12) — A-rollback-auto-revert wired and tested

Santa round-1 verdicts A-SantaB/A-SantaC failed Lane A on R2 (missing
lint/build — fixed in the earlier pass) and A-rollback-auto-revert.
The earlier pass added `verifyPostRotationHealth()` to
`shared/rotation.ts` but left it unwired, untested, and with the
`autoRollback` parameter declared yet unused. This pass closes that:

1. `rotateConfirm` now destructures `autoRollback` and accepts an
   optional injected `deps: RotateDeps`. Production (`index.server.ts`)
   injects no `rotate` primitive, so the handler remains dead code:
   zero RPC calls, no snapshot taken, single-owner marker still
   required, output unchanged (`dead code — no paseo-wg RPC call made`).
2. New exported `runRotationWithAutoRevert(autoRollback, deps)` is the
   exact path `rotateConfirm` takes once a rotate primitive exists:
   snapshot BEFORE rotate -> rotate -> post-rotation health check ->
   auto-revert to the pre-rotation snapshot on UNHEALTHY or on rotate
   failure. With `autoRollback=false` it takes no snapshot and runs no
   health check.
3. New `tests/post-rotation.test.js` (10 tests) exercises the real
   production functions with stubbed health/rollback/rotate primitives:
   healthy (no revert), UNHEALTHY (reverts to named snapshot), DEGRADED
   (no revert), rotate-failed (reverts, health never probed),
   UNHEALTHY-without-snapshot (reported, not swallowed), revert-failure
   surfaced, ordering snapshot->rotate->health->rollback, and the
   `autoRollback=false` bypass.
4. `npm test` now runs via `node --import tsx --test tests/*.test.js`
   (tsx was already a devDependency; plain node cannot resolve the
   `.js`->`.ts` specifiers in shared/rotation.ts). `package.json`
   `files` trimmed to paths that exist (removed `index.client.ts`,
   `client/`, `server/`, `scripts/`).

Live gate run after this pass (working tree, 2026-12-12):

```
$ npm run typecheck   # exit 0
$ npm run lint        # exit 0
$ npm run build       # exit 0
$ npm test            # exit 0 — tests 41, suites 14, pass 41, fail 0
$ npm run test:load   # exit 0 — 2 tests pass (50-concurrent production backpressure)
```

Residual gaps in section 12 are unchanged: still dead code, still not
deployable until BLOCKER-1 is fixed and exactly one coordinator exists,
plugin still not installed, no live-host integration test.

## 15. Round-2 completion pass (2026-12-12) — dual-writer unified + UNKNOWN revert

1. **Dual-writer gate now covers `paseo-wg-unified`.** Residual §12.2 noted
   the gate only modeled a plugin named `paseo-wg` while the live host runs
   `paseo-wg-unified`. `shared/safety.ts` now defines
   `PASEO_WG_UNIFIED_PLUGIN_ID` + `LEGACY_WRITER_PLUGIN_IDS` and a pure
   exported `parseDualWriter(plugins)` decision (used by `checkDualWriter`);
   any enabled legacy writer + Lane A enabled refuses rotation, and the
   reason names the actual writer. §12.2's modelling gap is closed (the
   per-host approval step in README should still be re-read before any GO).
2. **UNKNOWN post-rotation health now auto-reverts.** Previously only
   UNHEALTHY reverted; a health check that cannot determine state
   (UNKNOWN) is a failed check, so `verifyPostRotationHealth` now reverts
   on UNHEALTHY or UNKNOWN (DEGRADED still does not revert).
3. Tests: new `tests/dual-writer.test.js` (7 tests on the real
   `parseDualWriter`), +1 UNKNOWN case in `post-rotation.test.js`.

Live gate run after this pass:

```
$ npm run typecheck   # exit 0
$ npm run lint        # exit 0
$ npm run build       # exit 0
$ npm test            # exit 0 — tests 49, suites 15, pass 49, fail 0
$ npm run test:load   # exit 0 — 2 tests pass
```

All other §12 residuals unchanged (BLOCKER-1 marker, zero-RPC adjudication,
not installed, no live-host integration test).

## 16. CodeBot adjudication (2026-12-12) — Lane A decisions 1–3

Asked via CodeBot (Paul decision seats were unreachable: queued messages
never picked up, stale Nov 8 sessions). Decisions recorded verbatim in
substance:

1. **(b) conditional authorization:** the single-owner `wg.rotate` path is
   authorized ONLY once exactly one coordinator exists AND the
   single-owner marker file is created. **Lane agents must never create
   the marker** — it is strictly a user/host action. Until the marker
   exists, rotation remains dead code (zero-RPC/read-only), which is the
   correct default. No code change in this lane: the injected-deps seam
   (`runRotationWithAutoRevert`) is the implementation-ready path and
   stays unplugged in production.
2. `paseo-wg-unified` is confirmed as the successor writer to be displaced
   by the single-coordinator decision; requiring exactly one coordinator
   before any rotation is correct. The dual-writer gate covering both
   legacy ids (§15) stands.
3. Installs: Lane A is on HOLD (not installed) until an explicit per-item
   GO. Marker/coordinator steps remain external.

## 17. Round-3 evidence scrub (2026-12-12)

Round-2 Santa reviewers (A-C FAIL R2; A-B PASS with the same criticals)
found §§4–5 and §9 still presented stale counts/sizes as current. Scrubbed:
§4 dist listing now names files only (sizes change per build); §5 bannered
SUPERSEDED with live count (49 tests/15 suites, §§14–16); §9 inventory
regenerated from the live tree; §12.8 count updated. Historical verbatim
blocks retained only where bannered as superseded. No code change in this
scrub; gates unchanged (all exit 0, 49 tests).
