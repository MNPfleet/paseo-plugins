# Spec: paseo-session-reader

Date: 2026-10-07
Status: approved by user 2026-10-07 (amended same day: §7 toasts → console + pill feedback after SDK research)
Host: Paseo daemon 0.11.0 (CLI at /home/x/.npm-global/bin/paseo)

## 1. Purpose

A standalone Paseo plugin that reads the messages of an agent session aloud,
using the sanctioned `PluginClientContext.playAudio({base64, mimeType})` host
API for playback and local `piper` TTS on the plugin server for synthesis.

The user's request: "create a new project to create a plugin to read the
message in a session in paseo. using the same tool client.playAudio()".
Approved UX: composer pill + slash command; default reads the last reply with
an option for the whole session.

## 2. User experience

### 2.1 Composer pill

- Registered per agent: `client.addComposerPill({id:"read-session",
  workspaceId, agentId, button})` for every agent returned by
  `client.paseo.agents.list({subscribe:{}})`, following the proven
  `paseo-shared-browser` pattern (agents map + pills map + `syncPill`; pill is
  only rendered by the host when that agent's session is open).
- Only agents with a non-null `workspaceId` get a pill (the contribution
  requires `workspaceId`; matches shared-browser's placement filter).
- Pill: `title: "Read"`, `icon: "Volume2"`, `behavior.kind: "menu"` with
  items:
  - `Read last reply` → `readSession(agentId, "last")`
  - `Read full session` → `readSession(agentId, "all")`
  - separator → `Stop` → increments the generation counter (aborts queued
    chunks; cannot cancel in-flight host playback — see §8.1)

### 2.2 Slash command

- `client.addSlashCommand({name:"read-session", description, argumentHint:
  "[last|all]", context:"agent", onSubmit})`.
- `ctx.args` defaults to `last`; `"all"`/`"full"` select full-session scope.
- Uses `ctx.agent.id` and `ctx.rpc`/`ctx.paseo` from the agent command context.

### 2.3 Narration content

- `last`: the most recent `assistant_message.text` item in the timeline.
- `all`: `user_message` and `assistant_message` items in chronological order,
  rendered as `You: <text>` / `Assistant: <text>`. Items of type `reasoning`,
  `todo`, `error`, `notification`, `compaction`, `tool_call`, and custom
  plugin items are skipped.

## 3. Architecture

The client drives the entire flow; the server only synthesizes audio.

```
pill menu onPress / slash onSubmit
  → readSession(agentId, scope)
      1. paginate  client.paseo.agents.ref(agentId).timeline.refetch(
           {direction:"tail", limit:50})   // newest page first; then
           // {direction:"before", cursor:{epoch,seq}} for older pages,
           // up to 10 pages (500 most recent items) — verified literals:
           // protocol/messages.d.ts fetch_agent_timeline_request direction
           // enum = "tail"|"before"|"after"; results reversed to
           // chronological for "all", scanned newest-first for "last"
      2. extract + label text per §2.3; truncate at 30,000 chars total
         (feedback notes truncation)
      3. split into chunks ≤ 3,600 chars at message/label boundaries
      4. for each chunk:
           audio = await client.rpc(reader.speak, {text: chunk})
           await client.playAudio({base64: audio.audioBase64,
                                   mimeType: audio.mimeType})
      5. generation guard: any new read or Stop increments the counter;
         stale loops exit before fetching/playing the next chunk
```

### 3.1 Why client-driven

- `PluginClientContext` extends `PluginCommandCapabilities`, so
  `contribute(client)` receives `client.paseo` (full `PaseoApi`) and
  `client.rpc(contract, input)` at load time. Evidence:
  `@getpaseo/plugin/dist/client/contracts.d.ts` (PluginClientContext,
  PluginCommandCapabilities); real users: `paseo-taskwarrior-dashboard/
  client/inbox/header-button.ts` (`PluginClientContext["paseo"]`) and
  `paseo-shared-browser/client/browser.tsx:842` (`client.rpc(...)`).
- Playback only exists client-side; there is no plugin server→client push
  channel, so server-initiated playback is impossible.

## 4. RPC contract (contracts.shared.ts)

```ts
reader.speak
  input:  { text: z.string().min(1).max(3600) }
  output: { success: boolean,
            audioBase64?: string,          // base64 WAV
            mimeType?: string,             // "audio/wav"
            message?: string }             // error explanation on failure
```

Method name conforms to the 0.11 host regex `^[a-z][a-z0-9._-]*$`.

## 5. Server (TTS)

- `server/tts.ts`: port of the verified `handleDashboardSpeak` piper path
  from `/home/x/paseo-dashboard/server/dashboard.server.ts`:
  - binary discovery: `/home/x/.local/bin/piper` (already present; smoke-
    tested 2026-10-07: produced valid 210,988-byte RIFF WAVE)
  - voice `~/.piper-voices/en_US-lessac-medium.onnx`, `length_scale 0.800`
  - `execAsync` (promisified `exec`) with `timeout: 25_000`
  - text is written to a temp file, output WAV read back, base64-encoded;
    temp files cleaned in `finally`
- `index.server.ts`: `server.handle(reader.speak, handler)` where handler
  validates input, runs piper, and returns
  `{success:true, audioBase64, mimeType:"audio/wav"}` or
  `{success:false, message}` (never throws).

## 6. Files

New standalone directory `/home/x/paseo-session-reader` (not a git repo,
mirroring paseo-dashboard; install via `paseo plugin add`):

| File | Purpose |
|---|---|
| `package.json` | deps `@getpaseo/client@0.11.0`, `@getpaseo/protocol@0.11.0`, `react@19.1.0`, `zod@^4.4.3`; devDeps `@getpaseo/plugin@^0.11.0`, `typescript`, `@types/react`, `react-native@0.81.5`, `zod`; peerDeps client+protocol `0.11.0`; script `typecheck` (no react-query needed — no query client in this plugin) |
| `paseo-plugin.json` | `{ "id": "paseo-session-reader", "requirements": {"paseo": ">=0.11.0"} }` |
| `tsconfig.json` | port of paseo-dashboard's (jsx, moduleResolution bundler, include `**/*.ts(x)`) |
| `contracts.shared.ts` | `reader.speak` contract (§4) |
| `client/playback.ts` | port of paseo-dashboard's bridge: `registerHostPlayAudio`, `hasHostPlayAudio`, `playHostAudio` |
| `client/read.ts` | `readSession(agentId, scope)`: pagination, extraction, labeling, chunking, generation/abort, error feedback |
| `client/pills.ts` | agents directory subscription → per-agent pill lifecycle |
| `index.client.tsx` | `contribute(client)`: register bridge, start pill sync, slash command; returns cleanup |
| `server/tts.ts` | piper helper (§5) |
| `index.server.ts` | `server.handle(reader.speak, …)` |

Dead-legacy files of paseo-dashboard (root `index.ts`, `main.client.tsx`)
are the cautionary example: this project ships exactly one entry pair and
nothing else.

## 7. Error handling

**Amended 2026-10-07 after SDK research:** `ToastApi` exists only as the
React hook `useToast()` (react-native.d.ts:34, backed by `useContext`).
Pill `onPress` and slash `onSubmit` callbacks run outside any component, so
toasts are impossible there; the SDK/host expose no non-hook notification
API (verified: no `notify`/`showToast`/`pushToast` in `@getpaseo/plugin`
`dist/**/*.d.ts` nor in the host web-ui bundle — only `useToast`).
Feedback mechanism = injectable `feedback(message: string)` dep:
`console.error("[session-reader] …")` always, plus a temporary pill
`registration.update()` patch (button `title: "⚠ Read"`, restored after
~4 s) when the failing read was triggered from a pill.

- Empty timeline / no text → feedback "Nothing to read yet" (no RPC calls).
- Truncation at 30,000 chars → feedback "Session truncated for reading".
- `reader.speak` returns `success:false` → feedback the `message`, stop the
  chunk loop.
- `playHostAudio` rejection → feedback "Audio play failed: …" (host
  permission or unsupported mimeType), stop the loop.
- Subscription/pill errors → `console.error("[session-reader] …")`, keep the
  plugin alive (never throw out of `contribute`).

## 8. Known limitations (documented, accepted)

1. **Stop cannot cancel in-flight host audio.** Paseo 0.11 exposes only
   `playAudio` (resolves when playback ends); no `stopAudio`. Stop aborts
   remaining queued chunks only. Verified absence in
   `@getpaseo/plugin/dist/client/contracts.d.ts` and host web-ui bundle.
2. **No per-message transcript buttons.** SDK has no message-action
   contribution; `addTimelineTransformer`/`addTimelineRenderer` can only
   inject plugin-kind items. (Proven by exhaustive `add*` inventory.)
3. **Auto-read of new replies is out of scope for v1** — a later task can
   use `client.paseo.agents.ref(id).timeline.subscribe(...)` (exists,
   `@getpaseo/client/dist/index.d.ts` PaseoAgentTimelineHandle).

## 9. Out of scope

- Any change to `/home/x/paseo-dashboard` (its own speak feature is done).
- Settings screen (`registerSettings`) — no user-configurable voice in v1.
- Auto-read toggle, per-message buttons, package-shared TTS code.
- Publishing; this is a local plugin (`paseo plugin add`).

## 10. Verification plan

1. `npm run typecheck` — exit 0 against 0.11 types.
2. `/tmp/trace-boundary.mjs` (replica of the 0.11 client-boundary walk) —
   must report no boundary error; no `node:` imports anywhere in the graph.
3. Real `compilePlugin({client: index.client.tsx, server: index.server.ts})`
   — both bundles compile; client bundle contains no Node builtins.
4. `paseo plugin add /home/x/paseo-session-reader` then
   `paseo plugin logs paseo-session-reader` — "Plugin ready";
   `paseo plugin ls` — running, ERROR column empty; daemon log shows
   `reader.speak` registered.
5. Piper smoke test: invoke the same command line the handler uses; expect a
   valid RIFF WAVE well under the 25s timeout.
6. Manual (user): open any session → `🔊 Read` pill → `Read last reply`
   → audible playback; `/read-session all` reads a full conversation.

## 11. Acceptance criteria

- [ ] Plugin loads on Paseo 0.11.0 with zero build/runtime errors
- [ ] Pill appears in the composer of an open session
- [ ] "Read last reply" plays the newest assistant message via
      `client.playAudio` (host queue)
- [ ] "/read-session all" narrates labeled user/assistant messages with
      truncation notice beyond 30,000 chars
- [ ] Stop prevents further chunks from playing
- [ ] All failures surface as console + pill feedback, never unhandled
      rejections
- [ ] `npm run typecheck` and boundary tracer pass
