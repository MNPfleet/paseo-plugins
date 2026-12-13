# paseo-session-reader Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A standalone Paseo 0.11 plugin that reads an agent session's messages aloud — composer pill + `/read-session` slash command — via local piper TTS on the plugin server and the sanctioned host `client.playAudio()` on the client.

**Architecture:** Client-driven: the pill/slash trigger fetches the agent timeline through `client.paseo.agents.ref(id).timeline.refetch`, extracts+chunks narratable text, and for each chunk calls the plugin RPC `reader.speak` (server: piper → base64 WAV) then `client.playAudio`. The server never calls back into the client (no push channel exists).

**Tech Stack:** TypeScript, React 19 (plugin SDK only — no UI components), zod contracts via `defineRpc`, vitest 5 for unit tests, esbuild-based Paseo 0.11 plugin compiler for verification.

**Spec:** `/home/x/paseo-session-reader/docs/superpowers/specs/2026-10-07-paseo-session-reader-design.md` — the plan argues from the spec; executors read both. Spec §7 was amended 2026-10-07 (toasts → console + pill feedback; `useToast` is hook-only and pill/slash callbacks run outside components).

## Global Constraints

- Host floor: `paseo-plugin.json` `requirements.paseo` = `">=0.11.0"` (playAudio required).
- SDK pins: deps `@getpaseo/client@0.11.0`, `@getpaseo/protocol@0.11.0`, `react@19.1.0`, `zod@^4.4.3`; devDeps `@getpaseo/plugin@^0.11.0`, `vitest@^5.0.3`, `typescript@^5.9.3`, `@types/react@~19.2.0`, `@types/node@^22.20.2`, `react-native@0.81.5`; peerDeps `@getpaseo/client@0.11.0`, `@getpaseo/protocol@0.11.0`. No react-query.
- Playback: ONLY host `client.playAudio({base64, mimeType})` via the `client/playback.ts` bridge. No `node:` (or any non-whitelisted) import may appear in the client bundle graph — the 0.11 compiler rejects it and the host `runtimeRequire` whitelist throws at runtime.
- Caps: contract input `text` max **3600** chars (min 1); narration total truncate at **30,000** chars; speech chunks ≤ **3,600** chars; piper `exec` timeout **25_000** ms.
- Pagination: first `{direction:"tail", limit:50}`, then `{direction:"before", cursor:{epoch,seq}}` using the previous page's `startCursor`, stop on `hasOlder===false` or `startCursor===null` or **10 pages**. Pages arrive in chronological ascending order (verified in host `timeline-projection.js`: `projectedAll.slice(...)` display order); merge as `pages.reverse().flatMap(p => p.entries)`.
- Piper: binary `/home/x/.local/bin/piper`, voice `~/.piper-voices/en_US-lessac-medium.onnx`, `length_scale 0.8` (spec: 0.800), temp files cleaned in `finally`.
- RPC name: `reader.speak` (matches host regex `^[a-z][a-z0-9._-]*$`); wire with `server.handle(readerSpeak, handler as any)` inside `export default function contribute(server: PluginServerContext)` (exact paseo-dashboard `index.server.ts:61-62` shape).
- Exactly ONE entry pair: `index.client.tsx` + `index.server.ts`. No legacy root files (paseo-dashboard's dead `index.ts`/`main.client.tsx` are the cautionary example).
- Errors: `console.error("[session-reader] …")` + temporary pill `registration.update({title:"⚠ Read"})` restored after 4 s. Never throw out of `contribute`. No toasts (hook-only, impossible in callbacks).
- **No git repository** in `/home/x/paseo-session-reader` — every task's "commit" step is replaced by its verification command (`npm test` / `npm run typecheck`), run in that order.
- Do not modify `/home/x/paseo-dashboard` (reference only; all reads are fine).
- Existing reference code to PORT from: `/home/x/paseo-dashboard` (playback bridge, piper cmd, tsconfig, handle wiring) and `/home/x/paseo-plugins/plugins/paseo-shared-browser` (pill subscription pattern, `client/browser.tsx:830-960`; test harness style `tests/composer-pills.test.ts`).

## Review Focus

Input classes/failures no single task's happy path exercises — each line is pinned to the task that owns its test:

1. **Non-whitelisted import sneaks into the client graph** (e.g. `node:fs` via a transitive `.d.ts`) → build fails or `Module "…" is not available` at runtime. Pinned to **Task 8**: boundary tracer must print `No boundary error found` and real `compilePlugin` must succeed for BOTH bundles.
2. **Pagination cursor/direction wrong** (wrong cursor field, direction string, or page merge order) → reads stale/repeated/wrong content silently. Pinned to **Task 5**: test asserts the exact fetch call sequence (`tail` first, `before` with `{epoch,seq}` from `startCursor`, stop on `hasOlder:false`), the 10-page cap, and chronological merge order across pages.
3. **Generation/abort race**: overlapping reads or Stop mid-loop → two narrations at once or endless playback. Pinned to **Task 5**: tests for second-read-wins and `stop()` before next `speak`.
4. **Mid-loop failure**: `reader.speak` returns `success:false` (piper dies) or `playAudio` rejects (host permission) → unhandled rejection or zombie loop. Pinned to **Task 5**: both paths must `feedback(...)` exactly once and stop; **Task 3** pins `synthesize` to reject (not hang) on exec failure and handler to never throw.
5. **Pill lifecycle**: agent without `workspaceId` → host throws (`Plugin composer pill needs an agent`); plugin reload leaks subscriptions/pills. Pinned to **Task 6** (workspaceId filter + `stop()` removes/releases everything) and **Task 7** (contribute cleanup runs all of it).

---

## Task 1: Scaffold + RPC contract

**Files:**
- Create: `package.json`, `paseo-plugin.json`, `tsconfig.json`, `contracts.shared.ts`
- Test: `tests/contracts.test.ts`
- Directory: `/home/x/paseo-session-reader` (fresh)

**Interfaces:**
- Consumes: none (project scaffold).
- Produces: `readerSpeak` (the `defineRpc({name:"reader.speak", …})` contract) imported by Tasks 3, 5, 7; npm scripts `typecheck` and `test`.

- [ ] **Step 1: Write `package.json`**

Exact content (Global Constraints version pins):

```json
{
  "name": "paseo-session-reader",
  "private": true,
  "version": "0.1.0",
  "description": "Paseo plugin that reads agent session messages aloud via host playAudio + local piper TTS",
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test": "vitest run tests/*.test.ts"
  },
  "dependencies": {
    "@getpaseo/client": "0.11.0",
    "@getpaseo/protocol": "0.11.0",
    "react": "19.1.0",
    "zod": "^4.4.3"
  },
  "devDependencies": {
    "@getpaseo/plugin": "^0.11.0",
    "@types/node": "^22.20.2",
    "@types/react": "~19.2.0",
    "react-native": "0.81.5",
    "typescript": "^5.9.3",
    "vitest": "^5.0.3",
    "zod": "^4.4.3"
  },
  "peerDependencies": {
    "@getpaseo/client": "0.11.0",
    "@getpaseo/protocol": "0.11.0"
  }
}
```

- [ ] **Step 2: Write `paseo-plugin.json`**

```json
{
  "id": "paseo-session-reader",
  "requirements": { "paseo": ">=0.11.0" }
}
```

- [ ] **Step 3: Write `tsconfig.json`**

Copy `/home/x/paseo-dashboard/tsconfig.json` verbatim (it typechecks a 0.11 plugin with jsx + `moduleResolution: bundler` + `include: ["**/*.ts(x)"]`-style glob). Do not invent options.

- [ ] **Step 4: Install dependencies**

Run: `cd /home/x/paseo-session-reader && npm install --no-audit --no-fund`
Expected: completes; `node_modules/@getpaseo/plugin/package.json` shows a `0.11.x` version.

- [ ] **Step 5: Write the failing test `tests/contracts.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { readerSpeak } from "../contracts.shared";

describe("reader.speak contract", () => {
  it("uses a 0.11-legal method name", () => {
    expect(readerSpeak.name).toBe("reader.speak");
    expect(readerSpeak.name).toMatch(/^[a-z][a-z0-9._-]*$/);
  });
  it("accepts boundary text lengths", () => {
    expect(readerSpeak.input.safeParse({ text: "x" }).success).toBe(true);
    expect(readerSpeak.input.safeParse({ text: "y".repeat(3600) }).success).toBe(true);
    expect(readerSpeak.input.safeParse({ text: "" }).success).toBe(false);      // min 1
    expect(readerSpeak.input.safeParse({ text: "y".repeat(3601) }).success).toBe(false); // max 3600
  });
  it("output marks audio optional", () => {
    expect(readerSpeak.output.safeParse({ success: false }).success).toBe(true);
    expect(readerSpeak.output.safeParse({ success: true, audioBase64: "AA", mimeType: "audio/wav" }).success).toBe(true);
  });
});
```

- [ ] **Step 6: Run the test, verify it fails**

Run: `npm test`
Expected: FAIL — `contracts.shared.ts` does not exist yet.

- [ ] **Step 7: Write `contracts.shared.ts`**

```ts
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const readerSpeak = defineRpc({
  name: "reader.speak",
  input: z.object({ text: z.string().min(1).max(3600) }),
  output: z.object({
    success: z.boolean(),
    audioBase64: z.string().optional(),
    mimeType: z.string().optional(),
    message: z.string().optional(),
  }),
});
```

(`defineRpc` field is `name` — verified in `/home/x/paseo-dashboard/shared/contracts.shared.ts:5`.)

- [ ] **Step 8: Run test + typecheck, verify pass**

Run: `npm test && npm run typecheck`
Expected: all tests PASS, typecheck exit 0. (This replaces the commit step — no git repo.)

## Task 2: Playback bridge

**Files:**
- Create: `client/playback.ts`
- Test: `tests/playback.test.ts`

**Interfaces:**
- Consumes: none.
- Produces: `registerHostPlayAudio(fn: ((source: { base64: string; mimeType: string }) => Promise<void>) | null): void`, `hasHostPlayAudio(): boolean`, `playHostAudio(base64: string, mimeType: string): Promise<void>` — used by Tasks 5 (via 7) and 7.

- [ ] **Step 1: Write the failing test `tests/playback.test.ts`**

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hasHostPlayAudio, playHostAudio, registerHostPlayAudio } from "../client/playback";

beforeEach(() => registerHostPlayAudio(null));

describe("playback bridge", () => {
  it("delegates to the registered host playAudio", async () => {
    const fn = vi.fn().mockResolvedValue(undefined);
    registerHostPlayAudio(fn);
    expect(hasHostPlayAudio()).toBe(true);
    await playHostAudio("QUJD", "audio/wav");
    expect(fn).toHaveBeenCalledWith({ base64: "QUJD", mimeType: "audio/wav" });
  });
  it("rejects when nothing is registered", async () => {
    expect(hasHostPlayAudio()).toBe(false);
    await expect(playHostAudio("QUJD", "audio/wav")).rejects.toThrow(/not available|not registered/i);
  });
  it("re-registration replaces the previous fn", async () => {
    const first = vi.fn();
    const second = vi.fn().mockResolvedValue(undefined);
    registerHostPlayAudio(first);
    registerHostPlayAudio(second);
    await playHostAudio("QQ==", "audio/wav");
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test, verify it fails**

Run: `npm test`
Expected: FAIL — module not found.

- [ ] **Step 3: Port `client/playback.ts`**

Copy `/home/x/paseo-dashboard/client/playback.ts` verbatim (it is the proven bridge: module-level `registered: ((source:{base64,mimeType})=>Promise<void>) | null`, `registerHostPlayAudio`, `hasHostPlayAudio`, `playHostAudio(base64, mimeType)` which calls `registered({base64, mimeType})` and rejects with an Error when unregistered). Adjust only imports if needed; do not change behavior.

- [ ] **Step 4: Run test, verify pass**

Run: `npm test`
Expected: PASS (all 3 new tests + Task 1).

## Task 3: Server TTS + server entry

**Files:**
- Create: `server/tts.ts`, `index.server.ts`
- Test: `tests/tts.test.ts`

**Interfaces:**
- Consumes: `readerSpeak` (Task 1).
- Produces: `synthesize(text: string, run?: RunFn): Promise<{ audioBase64: string; mimeType: "audio/wav" }>` where `RunFn = (cmd: string, opts: { timeout: number }) => Promise<{ stdout: string }>`; default export `contribute(server: PluginServerContext)` registering the RPC. Task 8 verifies registration; nothing else consumes the server side.

- [ ] **Step 1: Read the port sources (verify before coding)**

Run: `grep -n "piper\|length_scale\|handleDashboardSpeak" /home/x/paseo-dashboard/server/dashboard.server.ts | head -20` and `sed -n '624,700p' /home/x/paseo-dashboard/server/dashboard.server.ts`
Note the exact piper command construction, temp-file handling, and base64 read-back you are porting.

- [ ] **Step 2: Write the failing test `tests/tts.test.ts`**

```ts
import { describe, expect, it, vi } from "vitest";
import { synthesize } from "../server/tts";

const wavBytes = Buffer.from("RIFFfake-wave-bytes");

function fakeRunMakeWave() {
  return vi.fn(async (cmd: string, opts: { timeout: number }) => {
    // piper writes the output file the command names with -f/--output-file
    const m = cmd.match(/-f\s+(\S+)|--output-file[= ](\S+)/);
    const out = m ? (m[1] ?? m[2]) : null;
    expect(out).toBeTruthy();
    const fs = await import("node:fs");
    fs.writeFileSync(out!, wavBytes);
    return { stdout: "" };
  });
}

describe("synthesize", () => {
  it("builds the pinned piper command and returns base64 WAV", async () => {
    const run = fakeRunMakeWave();
    const r = await synthesize("hello world", run);
    expect(r.mimeType).toBe("audio/wav");
    expect(r.audioBase64).toBe(wavBytes.toString("base64"));
    const cmd = run.mock.calls[0][0];
    expect(cmd).toContain("/home/x/.local/bin/piper");
    expect(cmd).toContain("en_US-lessac-medium.onnx");
    expect(cmd).toContain("length_scale");
    expect(run.mock.calls[0][1].timeout).toBe(25000);
  });
  it("rejects on exec failure (handler turns this into success:false)", async () => {
    const run = vi.fn(async () => { throw new Error("piper exploded"); });
    await expect(synthesize("x", run)).rejects.toThrow("piper exploded");
  });
  it("rejects empty/whitespace text without invoking piper", async () => {
    const run = fakeRunMakeWave();
    await expect(synthesize("   ", run)).rejects.toThrow(/empty/i);
    expect(run).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 3: Run test, verify it fails**

Run: `npm test`
Expected: FAIL — module not found.

- [ ] **Step 4: Implement `server/tts.ts`**

Signature from Interfaces. Behavior (port from dashboard, §5 of spec):
1. Sanitize input exactly like `handleDashboardSpeak` (dashboard.server.ts:627): strip `[#*_`>\-\[\]]`, collapse whitespace, `slice(0,3600)`; if empty after trim → `throw new Error("empty text")`.
2. Create a temp dir (`fs.mkdtempSync(path.join(os.tmpdir(), "psr-"))`), write the sanitized text to `text.txt`, run the piper command with `-f out.wav` (or `--output-file`), `timeout: 25000`.
3. `const { stdout } = await run(cmd, { timeout: 25000 })` — default `run` = promisified `exec` from `node:child_process` (server bundle MAY use node builtins; only client bundles cannot).
4. Read the output WAV, return `{ audioBase64: wav.toString("base64"), mimeType: "audio/wav" as const }`.
5. `finally`: recursively remove the temp dir.
Command must contain the pinned strings (Global Constraints). No global state.

- [ ] **Step 5: Run test, verify pass**

Run: `npm test`
Expected: PASS.

- [ ] **Step 6: Write `index.server.ts`**

```ts
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { readerSpeak } from "./contracts.shared";
import { synthesize } from "./server/tts";

export const handleReaderSpeak = async (input: { text: string }) => {
  try {
    const r = await synthesize(input.text);
    return { success: true as const, audioBase64: r.audioBase64, mimeType: r.mimeType };
  } catch (err) {
    return { success: false as const, message: err instanceof Error ? err.message : String(err) };
  }
};

export default function contribute(server: PluginServerContext): void {
  server.handle(readerSpeak, handleReaderSpeak as any);
}
```

(Dashboard `index.server.ts:61-62` shape: `export default function contribute(server) { server.handle(contract, handler as any); }`.)

- [ ] **Step 7: Run test + typecheck, verify pass**

Run: `npm test && npm run typecheck`
Expected: PASS / exit 0.

## Task 4: Pure narration extraction + truncation + chunking

**Files:**
- Create: `client/read.ts` (part 1 — pure functions only)
- Test: `tests/read.test.ts`

**Interfaces:**
- Consumes: none (pure).
- Produces (Task 5 imports these): `type Scope = "last" | "all"`; `extractNarrative(entries: TimelineEntry[], scope: Scope): string` with `interface TimelineEntry { item: { type: string; text?: string } }`; `truncateNarration(text: string): { text: string; truncated: boolean }`; `chunkForSpeech(text: string): string[]`.

- [ ] **Step 1: Write the failing test `tests/read.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { chunkForSpeech, extractNarrative, truncateNarration, type TimelineEntry } from "../client/read";

const msg = (type: string, text?: string): TimelineEntry => ({ item: { type, text } });
const u = (t: string) => msg("user_message", t);
const a = (t: string) => msg("assistant_message", t);

describe("extractNarrative", () => {
  const chron = [u("one"), a("reply one"), u("two"), a("reply two")];
  it("last: returns the newest assistant message", () => {
    expect(extractNarrative(chron, "last")).toBe("reply two");
  });
  it("last: empty string when no assistant message", () => {
    expect(extractNarrative([u("only")], "last")).toBe("");
  });
  it("all: labels messages chronologically, skips non-narratable types", () => {
    const entries = [u("q1"), a("a1"), msg("reasoning", "hidden"), msg("tool_call"), u("q2"), a("a2")];
    expect(extractNarrative(entries, "all")).toBe(
      "You: q1\nAssistant: a1\nYou: q2\nAssistant: a2",
    );
  });
  it("all: empty when nothing narratable", () => {
    expect(extractNarrative([msg("todo", "x")], "all")).toBe("");
  });
});

describe("truncateNarration", () => {
  it("flags truncation at 30000", () => {
    const r = truncateNarration("x".repeat(30001));
    expect(r.truncated).toBe(true);
    expect(r.text.length).toBe(30000);
    expect(truncateNarration("x".repeat(30000)).truncated).toBe(false);
  });
});

describe("chunkForSpeech", () => {
  it("splits long text at whitespace, every chunk <= 3600", () => {
    const text = Array.from({ length: 1500 }, (_, i) => "word" + i).join(" ");
    const chunks = chunkForSpeech(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(3600);
    expect(chunks.join(" ").replace(/\s+/g, " ")).toBe(text.replace(/\s+/g, " "));
  });
  it("short text is a single chunk", () => {
    expect(chunkForSpeech("hello world")).toEqual(["hello world"]);
  });
  it("hard-splits when no whitespace boundary fits", () => {
    const chunks = chunkForSpeech("z".repeat(4000));
    expect(chunks.length).toBe(2);
    expect(chunks[0].length).toBe(3600);
    expect(chunks[1].length).toBe(400);
  });
});
```

- [ ] **Step 2: Run test, verify it fails**

Run: `npm test`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the three functions in `client/read.ts`**

- `extractNarrative`: iterate `entries` in array order (already chronological — Global Constraints); `last` → return the LAST `assistant_message`'s `text ?? ""`; `all` → collect `user_message`/`assistant_message` with `text` non-empty, join `"\n"` as `You: <t>` / `Assistant: <t>`; return `""` when nothing collected. Skip every other type (reasoning/todo/error/notification/compaction/tool_call/plugin).
- `truncateNarration`: if `text.length <= 30000` return as-is (`truncated:false`), else `{ text: text.slice(0, 30000), truncated: true }`.
- `chunkForSpeech`: greedy split at whitespace ≤ 3600 chars; if a 3600-char window has no whitespace, hard-`slice` at 3600; trim chunk ends; drop empties; `[]` input → `[]`.

- [ ] **Step 4: Run test, verify pass**

Run: `npm test`
Expected: PASS.

## Task 5: Read-session orchestration (pagination, generation, feedback)

**Files:**
- Modify: `client/read.ts` (part 2 — add orchestration below the pure functions)
- Test: `tests/reader.test.ts`

**Interfaces:**
- Consumes: `Scope`, `extractNarrative`, `truncateNarration`, `chunkForSpeech` (Task 4).
- Produces (Task 7 wires these):

```ts
export interface TimelinePage {
  entries: TimelineEntry[];
  startCursor: { epoch: number; seq: number } | null;
  hasOlder: boolean;
}
export interface ReaderDeps {
  fetchTimeline(agentId: string, opts: {
    direction: "tail" | "before";
    limit: number;
    cursor?: { epoch: number; seq: number };
  }): Promise<TimelinePage>;
  speak(text: string): Promise<{ success: boolean; audioBase64?: string; mimeType?: string; message?: string }>;
  play(base64: string, mimeType: string): Promise<void>;
  feedback(agentId: string, message: string): void;
}
export interface Reader { read(agentId: string, scope: Scope): Promise<void>; stop(): void }
export function createReader(deps: ReaderDeps): Reader;
```

- [ ] **Step 1: Write the failing test `tests/reader.test.ts`**

```ts
import { describe, expect, it, vi } from "vitest";
import { createReader, type ReaderDeps, type TimelinePage } from "../client/read";

const cur = (seq: number) => ({ epoch: 7, seq });
const page = (entries: any[], startSeq: number | null, hasOlder: boolean): TimelinePage => ({
  entries,
  startCursor: startSeq === null ? null : cur(startSeq),
  hasOlder,
});
const um = (t: string) => ({ item: { type: "user_message", text: t } });
const am = (t: string) => ({ item: { type: "assistant_message", text: t } });

function makeDeps(overrides: Partial<ReaderDeps> = {}) {
  const fetchTimeline = vi.fn();
  const speak = vi.fn().mockResolvedValue({ success: true, audioBase64: "AA", mimeType: "audio/wav" });
  const play = vi.fn().mockResolvedValue(undefined);
  const feedback = vi.fn();
  const deps: ReaderDeps = { fetchTimeline, speak, play, feedback, ...overrides };
  return { deps, fetchTimeline, speak, play, feedback };
}

describe("createReader pagination", () => {
  it("fetches tail first, then before with the previous startCursor; merges chronologically", async () => {
    const { deps, fetchTimeline, speak, play } = makeDeps();
    fetchTimeline
      .mockResolvedValueOnce(page([um("older-of-tail"), am("first reply")], 10, true))
      .mockResolvedValueOnce(page([um("very old question")], 1, false));
    const r = createReader(deps);
    await r.read("agent-1", "all");
    expect(fetchTimeline.mock.calls).toEqual([
      ["agent-1", { direction: "tail", limit: 50 }],
      ["agent-1", { direction: "before", limit: 50, cursor: { epoch: 7, seq: 10 } }],
    ]);
    expect(speak).toHaveBeenCalledTimes(1);
    const text = speak.mock.calls[0][0];
    expect(text.indexOf("very old question")).toBeLessThan(text.indexOf("older-of-tail"));
    expect(text).toContain("You: very old question");
    expect(text).toContain("Assistant: first reply");
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("stops at 10 pages even if hasOlder never goes false", async () => {
    const { deps, fetchTimeline } = makeDeps();
    fetchTimeline.mockResolvedValue(page([um("x")], 100, true));
    await createReader(deps).read("a", "all");
    expect(fetchTimeline).toHaveBeenCalledTimes(10);
  });

  it("reads only the newest assistant message for scope last", async () => {
    const { deps, fetchTimeline, speak } = makeDeps();
    fetchTimeline.mockResolvedValue(page([um("q"), am("the answer")], null, false));
    await createReader(deps).read("a", "last");
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledWith("the answer");
  });

  it("empty timeline → feedback, no speak", async () => {
    const { deps, fetchTimeline, speak, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(page([], null, false));
    await createReader(deps).read("a", "last");
    expect(speak).not.toHaveBeenCalled();
    expect(feedback).toHaveBeenCalledWith("a", "Nothing to read yet");
  });

  it("truncation feedback still plays", async () => {
    const { deps, fetchTimeline, speak, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("x".repeat(40000))], null, false));
    await createReader(deps).read("a", "last");
    expect(feedback).toHaveBeenCalledWith("a", "Session truncated for reading");
    expect(speak).toHaveBeenCalled();
    for (const [t] of speak.mock.calls) expect(t.length).toBeLessThanOrEqual(3600);
  });

  it("speak success:false → feedback(message), stop", async () => {
    const { deps, fetchTimeline, speak, play, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("x".repeat(40000))], null, false));
    speak.mockResolvedValue({ success: false, message: "piper missing" });
    await createReader(deps).read("a", "last");
    expect(speak).toHaveBeenCalledTimes(1);
    expect(feedback).toHaveBeenCalledWith("a", "piper missing");
    expect(play).not.toHaveBeenCalled();
  });

  it("play rejects → feedback and stop, no unhandled rejection", async () => {
    const { deps, fetchTimeline, play, feedback } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("x".repeat(40000))], null, false));
    play.mockRejectedValue(new Error("denied"));
    const r = createReader(deps);
    await expect(r.read("a", "last")).resolves.toBeUndefined();
    expect(feedback).toHaveBeenCalledTimes(1);
    expect(String(feedback.mock.calls[0][1])).toContain("Audio play failed");
  });
});

describe("createReader generation/abort", () => {
  it("a second read aborts the first before its next speak", async () => {
    const { deps, fetchTimeline, speak, play } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("long reply here")], null, false));
    let releasePlay!: () => void;
    play.mockImplementation(() => new Promise<void>((res) => { releasePlay = res; }));
    const r = createReader(deps);
    const first = r.read("a", "last");          // speaks, then awaits play
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    const second = r.read("b", "last");          // new generation
    releasePlay();
    await first;
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
    expect(fetchTimeline).toHaveBeenCalledTimes(2);
    expect(speak).toHaveBeenCalledTimes(2);      // first read never spoke again
  });

  it("stop() prevents any further speak", async () => {
    const { deps, fetchTimeline, speak, play } = makeDeps();
    fetchTimeline.mockResolvedValue(page([am("x".repeat(40000))], null, false));
    let release!: () => void;
    play.mockImplementationOnce(() => new Promise<void>((res) => { release = res; }));
    const r = createReader(deps);
    const run = r.read("a", "last");
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    r.stop();
    release();
    await run;
    expect(speak).toHaveBeenCalledTimes(1);      // remaining chunks aborted
  });
});
```

- [ ] **Step 2: Run test, verify it fails**

Run: `npm test`
Expected: FAIL — `createReader` not exported.

- [ ] **Step 3: Implement `createReader` in `client/read.ts`**

Algorithm (spec §3 — pin every constant):
1. Module-instance state: `let generation = 0`.
2. `read(agentId, scope)`: `const mine = ++generation`.
3. Pagination loop `for (let n = 0; n < 10; n++)`: first iteration `{direction:"tail", limit:50}`, later `{direction:"before", limit:50, cursor: prev.startCursor}`; push page; break when `!page.hasOlder || page.startCursor === null`.
4. `entries = pages.reverse().flatMap(p => p.entries)` (chronological ascending — Global Constraints).
5. `narrative = extractNarrative(entries, scope)`; if empty → `deps.feedback(agentId, "Nothing to read yet")`, return.
6. `const { text, truncated } = truncateNarration(narrative)`; if truncated → `deps.feedback(agentId, "Session truncated for reading")` (continue playing).
7. `chunks = chunkForSpeech(text)`; guard `if (!chunks.length)` same as empty.
8. For each chunk: `if (mine !== generation) return;` → `const res = await deps.speak(chunk);` → `if (mine !== generation) return;` → `!res.success || !res.audioBase64` → `feedback(agentId, res.message || "TTS failed")` + return → `await deps.play(res.audioBase64, res.mimeType || "audio/wav")` inside try/catch; catch → `feedback(agentId, "Audio play failed: " + msg)` + return.
9. `stop()`: `generation++`.
Never rethrow; `read` always resolves. No toast API anywhere.

- [ ] **Step 4: Run test, verify pass**

Run: `npm test`
Expected: PASS (all suites).

## Task 6: Composer-pill lifecycle

**Files:**
- Create: `client/pills.ts`
- Test: `tests/pills.test.ts`

**Interfaces:**
- Consumes: none directly (takes a `PluginClientContext`-shaped client + handlers).
- Produces (Task 7 uses):

```ts
export interface PillHandlers {
  onReadLast(agentId: string): void;
  onReadAll(agentId: string): void;
  onStop(): void;
}
export function startPillSync(
  client: PluginClientContext,
  handlers: PillHandlers,
): { stop(): void; flashError(agentId: string): void };
```

- [ ] **Step 1: Read the proven pattern**

Run: `sed -n '830,960p' /home/x/paseo-plugins/plugins/paseo-shared-browser/client/browser.tsx`
Note: agents `list({subscribe:{}})` → `subscription.subscribe(handler)` / `subscription.release()`; the `syncPill(agent)` per-agent add/remove; the pill **id construction** (copy it — do not invent; host keys registrations by it) and `workspaceId` presence filter.

- [ ] **Step 2: Write the failing test `tests/pills.test.ts`**

Harness style: `tests/composer-pills.test.ts` in shared-browser (mock `PluginClientContext` with `vi.fn`s, cast `as unknown as PluginClientContext`).

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPillSync } from "../client/pills";

function makeClient() {
  const registrations = new Map<string, { update: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> }>();
  const subscription = { subscribe: vi.fn(), release: vi.fn().mockResolvedValue(undefined) };
  const list = vi.fn().mockResolvedValue({
    entries: [
      { agent: { id: "ag-1", workspaceId: "ws-1", status: "idle" } },
      { agent: { id: "ag-2", workspaceId: undefined, status: "idle" } }, // no workspaceId → no pill
    ],
    subscription,
  });
  const addComposerPill = vi.fn((c: any) => {
    const reg = { update: vi.fn(), remove: vi.fn() };
    registrations.set(c.agentId, reg);
    return reg;
  });
  const client = {
    paseo: { agents: { list } },
    addComposerPill,
  } as any;
  return { client, list, addComposerPill, subscription, registrations };
}

const handlers = {
  onReadLast: vi.fn(),
  onReadAll: vi.fn(),
  onStop: vi.fn(),
};
beforeEach(() => vi.clearAllMocks());

describe("startPillSync", () => {
  it("adds a pill only for agents with a workspaceId", async () => {
    const m = makeClient();
    const ctl = startPillSync(m.client, handlers);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(1));
    expect(m.addComposerPill.mock.calls[0][0].agentId).toBe("ag-1");
    expect(m.addComposerPill.mock.calls[0][0].workspaceId).toBe("ws-1");
    ctl.stop();
  });

  it("menu wiring invokes the right handler with the agent id", async () => {
    const m = makeClient();
    const ctl = startPillSync(m.client, handlers);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(1));
    const contribution = m.addComposerPill.mock.calls[0][0];
    const items = contribution.button.behavior;
    expect(items.kind).toBe("menu");
    const byId = Object.fromEntries(items.items.filter((i: any) => i.kind === "item").map((i: any) => [i.id, i]));
    byId["read-last"].behavior.onPress();
    expect(handlers.onReadLast).toHaveBeenCalledWith("ag-1");
    byId["read-all"].behavior.onPress();
    expect(handlers.onReadAll).toHaveBeenCalledWith("ag-1");
    byId["read-stop"].behavior.onPress();
    expect(handlers.onStop).toHaveBeenCalled();
    ctl.stop();
  });

  it("flashError marks the pill then restores it after 4s", async () => {
    vi.useFakeTimers();
    try {
      const m = makeClient();
      const ctl = startPillSync(m.client, handlers);
      await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(1));
      ctl.flashError("ag-1");
      const reg = m.registrations.get("ag-1")!;
      expect(reg.update).toHaveBeenCalledWith({ title: "⚠ Read" });
      vi.advanceTimersByTime(4000);
      expect(reg.update).toHaveBeenCalledWith({ title: "Read" });
      ctl.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stop() removes every pill and releases the subscription", async () => {
    const m = makeClient();
    const ctl = startPillSync(m.client, handlers);
    await vi.waitFor(() => expect(m.addComposerPill).toHaveBeenCalledTimes(1));
    ctl.stop();
    expect(m.registrations.get("ag-1")!.remove).toHaveBeenCalled();
    expect(m.subscription.release).toHaveBeenCalled();
  });
});
```

- [ ] **Step 3: Run test, verify it fails**

Run: `npm test`
Expected: FAIL — module not found.

- [ ] **Step 4: Implement `client/pills.ts`**

- On start: `const res = await client.paseo.agents.list({ subscribe: {} })`; for each `entry.agent` with non-null `workspaceId` → `client.addComposerPill({ id: <copied from shared-browser>, workspaceId, agentId, button })` where `button: { title: "Read", icon: "Volume2", behavior: { kind: "menu", items: [ item "read-last" {title:"Read last reply", icon:"Volume2"} action→handlers.onReadLast(agentId); item "read-all" {title:"Read full session", icon:"Volume2"} action→handlers.onReadAll(agentId); separator; item "read-stop" {title:"Stop", icon:"VolumeX"} action→handlers.onStop() ] } }` (menu entry shape from `buttons.d.ts`: `{kind:"item", id, title, icon?, behavior}` / `{kind:"separator", id}`).
- Track `Map<agentId, { reg, baseTitle: "Read" }>`; mirror subsequent subscription updates exactly like shared-browser's `syncPill` (add on appear, `reg.remove()` + drop on disappear/workspaceId lost).
- Wrap registration/update in try/catch → `console.error("[session-reader]", …)`; never throw out of `startPillSync`.
- `flashError(agentId)`: if tracked → `reg.update({ title: "⚠ Read" })`; `setTimeout(4000)` → `reg.update({ title: "Read" })` (clear a pending timer if flashed again; timers cleared on `stop()`).
- `stop()`: remove all registrations, clear timers, `await res.subscription.release()` (catch → console.error). Return the controller.

- [ ] **Step 5: Run test, verify pass**

Run: `npm test`
Expected: PASS.

## Task 7: Client entry wiring

**Files:**
- Create: `index.client.tsx`
- Test: `tests/contribute.test.ts`

**Interfaces:**
- Consumes: `registerHostPlayAudio`, `playHostAudio` (T2); `createReader` (T5); `startPillSync` (T6); `readerSpeak` (T1).
- Produces: default `contribute(client: PluginClientContext): PluginCleanup` — the 0.11 client entry; Task 8 compiles/loads it.

- [ ] **Step 1: Write the failing test `tests/contribute.test.ts`**

Fake client: `{ paseo: { agents: { list, ref } }, addComposerPill, addSlashCommand, addComposerPill… , playAudio: vi.fn(), rpc: vi.fn() } as unknown as PluginClientContext` (mirror Task 6's `makeClient`; `agents.ref(id).timeline.refetch` returns a `TimelinePage` with one `assistant_message`).

```ts
// assertions (write the full file in this style):
// 1. after contribute(client): registerHostPlayAudio took effect →
//    (import hasHostPlayAudio/playHostAudio) hasHostPlayAudio() === true
//    and client.playAudio called when playHostAudio invoked.
// 2. addComposerPill called once (workspaceed agent) with button.behavior.kind === "menu".
// 3. addSlashCommand called once with { name: "read-session", context: "agent" };
//    invoking captured onSubmit({ agent: { id: "ag-1" }, args: "all" }) triggers
//    client.rpc with readerSpeak + agents.ref("ag-1").timeline.refetch called;
//    args "" → scope last (refetch once, speak newest assistant text).
// 4. returned cleanup(): registration.remove called, addSlashCommand's cleanup called.
// 5. rpc returning {success:false, message:"boom"} → console.error spy contains "[session-reader]"
//    (no throw, promise resolves).
```

Reset the playback bridge to `registerHostPlayAudio(null)` in `afterEach`.

- [ ] **Step 2: Run test, verify it fails**

Run: `npm test`
Expected: FAIL — no `index.client.tsx`.

- [ ] **Step 3: Implement `index.client.tsx`**

```ts
import type { PluginClientContext, PluginCleanup } from "@getpaseo/plugin/client";
import { readerSpeak } from "./contracts.shared";
import { playHostAudio, registerHostPlayAudio } from "./client/playback";
import { createReader, type Reader } from "./client/read";
import { startPillSync } from "./client/pills";

export default function contribute(client: PluginClientContext): PluginCleanup {
  registerHostPlayAudio((source) => client.playAudio(source));

  let reader: Reader | null = null;                     // late-bound: pills → reader, feedback → pills
  const pills = startPillSync(client, {
    onReadLast: (agentId) => { void reader?.read(agentId, "last").catch(onErr); },
    onReadAll: (agentId) => { void reader?.read(agentId, "all").catch(onErr); },
    onStop: () => reader?.stop(),
  });
  reader = createReader({
    fetchTimeline: (agentId, opts) => client.paseo.agents.ref(agentId).timeline.refetch(opts),
    speak: (text) => client.rpc(readerSpeak, { text }),
    play: (base64, mimeType) => playHostAudio(base64, mimeType),
    feedback: (agentId, message) => {
      console.error(`[session-reader] ${agentId}: ${message}`);
      pills.flashError(agentId);
    },
  });

  const cleanupSlash = client.addSlashCommand({
    name: "read-session",
    description: "Read session messages aloud via piper TTS",
    argumentHint: "[last|all]",
    context: "agent",
    onSubmit: (ctx) => {
      const arg = (ctx.args || "").trim().toLowerCase();
      const scope = arg === "all" || arg === "full" ? "all" : "last";
      void reader!.read(ctx.agent.id, scope).catch(onErr);
    },
  });

  function onErr(err: unknown) { console.error("[session-reader]", err); }
  return () => { cleanupSlash(); pills.stop(); };
}
```

Late-binding note (keep): `pills` handlers may fire before `reader` is assigned only if the host opens a menu synchronously during `startPillSync` — it cannot (menus render later); `reader?.` guards anyway. `feedback` runs only during `read`, after contribute finished. Types must pass `tsc` without `any` casts on the SDK surface (only `handle … as any` style casts are forbidden here — client side should be type-clean).

- [ ] **Step 4: Run test + typecheck, verify pass**

Run: `npm test && npm run typecheck`
Expected: PASS / exit 0.

## Task 8: Integration verification (host load)

**Files:**
- Create (throwaway, `/tmp`): `/tmp/trace-session-reader.mjs` (copy of `/tmp/trace-boundary.mjs` with `const entry = "/home/x/paseo-session-reader/index.client.tsx"`), `/tmp/session-reader-compile.mjs`

**Interfaces:**
- Consumes: everything (Tasks 1–7) as a black box.
- Produces: verified installed plugin; no code changes (if anything fails, return to the owning task — do not patch around it here).

- [ ] **Step 1: Full local gate**

Run: `cd /home/x/paseo-session-reader && npm run typecheck && npm test`
Expected: typecheck exit 0; every test PASS.

- [ ] **Step 2: Client boundary tracer**

Run: `cp /tmp/trace-boundary.mjs /tmp/trace-session-reader.mjs && sed -i 's#const entry = .*#const entry = "/home/x/paseo-session-reader/index.client.tsx";#' /tmp/trace-session-reader.mjs && node /tmp/trace-session-reader.mjs`
Expected: `No boundary error found.` — if it names a file, the client graph has a forbidden import: fix the importing source file (owning task), rerun. (Original `/tmp/trace-boundary.mjs` must remain unchanged.)

- [ ] **Step 3: Real compilePlugin, both bundles**

Write `/tmp/session-reader-compile.mjs`:

```js
const SERVER = "/home/x/.npm-global/lib/node_modules/@getpaseo/cli/node_modules/@getpaseo/server/dist/server/server/plugins/compiler.js";
const { compilePlugin } = await import(`file://${SERVER}`);
const out = await compilePlugin({
  client: "/home/x/paseo-session-reader/index.client.tsx",
  server: "/home/x/paseo-session-reader/index.server.ts",
});
console.log("clientBundle", out.clientBundle?.length ?? out.clientBundle?.byteLength, "| serverBundle", out.serverBundle?.length ?? out.serverBundle?.byteLength);
console.log("client has node: import?", /["']node:/.test(out.clientBundle), "| client has playAudio?", /playAudio/.test(out.clientBundle));
```

(If the export/return shape differs, read `compiler.js` exports and adapt — the dashboard fix session verified this exact `compilePlugin({client, server})` call shape.)

Run: `node /tmp/session-reader-compile.mjs`
Expected: both bundle sizes printed (>0), `client has node: import? false`, no throw.

- [ ] **Step 4: Install into the host**

Run: `paseo plugin add /home/x/paseo-session-reader && sleep 2 && paseo plugin logs paseo-session-reader | tail -20`
Expected: `Plugin ready: paseo-session-reader server` (and no errors). Re-run add → use `paseo plugin reload paseo-session-reader` if it is already installed.

- [ ] **Step 5: Host status + method registration**

Run: `paseo plugin ls` → row `paseo-session-reader` running, ERROR column empty.
Run: `paseo plugin logs paseo-session-reader 2>&1 | grep -c "reader.speak\|Plugin ready"` and `journalctl --user -u paseo --no-pager -n 50 | grep -i "session-reader\|reader.speak"` (adjust unit name if the daemon journal differs — the dashboard-fix session used `paseo plugin logs` + daemon.log interchangeably).
Expected: `Plugin ready` present; `reader.speak` appears in the loaded-methods list (daemon logs the 27-method style list per loaded plugin).

- [ ] **Step 6: Piper smoke via the exact handler path**

Run: `cd /home/x/paseo-session-reader && npx tsx -e 'import("./server/tts").then(async m => { const r = await m.synthesize("This is a smoke test of the session reader."); require("fs").writeFileSync("/tmp/psr-smoke.wav", Buffer.from(r.audioBase64, "base64")); console.log("ok", r.mimeType); })'` (fallback if `tsx` missing: a 10-line `/tmp/psr-smoke.mjs` importing the compiled path or reusing the same command line `server/tts.ts` builds).
Then: `file /tmp/psr-smoke.wav` and `stat -c %s /tmp/psr-smoke.wav`.
Expected: `RIFF WAVE` … size well under 25 s of audio (~< 500 KB); delete the file after.

- [ ] **Step 7: Manual acceptance (user)**

Ask the user to: open any agent session → confirm the `🔊 Read` pill → `Read last reply` → audible playback; run `/read-session all` → labeled narration; press `Stop` → no further chunks. Check off spec §11 items that require a human.

---

## Plan self-review (executor may skip; author checklist)

1. **Spec coverage:** §2.1 pill → T6; §2.2 slash → T7; §2.3 narration → T4; §3 flow → T5; §4 contract → T1/T3; §5 TTS → T3; §6 files → T1–T7 (every listed file has an owning task; no extra files); §7 errors (amended) → T5 tests + T6 flashError + T7 console; §8 limitations → Global Constraints (no stopAudio used anywhere); §10 verification → T8; §11 acceptance → T8 step 7 + gates.
2. **Type consistency:** `readerSpeak` name/shape identical in T1/T3/T7; `ReaderDeps.feedback(agentId, message)` used in T5 tests and T7; `Scope`/`extractNarrative`/`chunkForSpeech` names match T4↔T5; `startPillSync(client, handlers)` matches T6↔T7.
3. **Review Focus:** all five lines each have an owning task's test (T8 tracer/compile; T5 pagination; T5 generation; T5+T3 failure paths; T6+T7 lifecycle).
4. **Proportion:** bodies appear only where signatures+tests leave algorithm choice open (tts port details, pills sync mechanics, extract/chunk rules) — decisions, not transcripts.
