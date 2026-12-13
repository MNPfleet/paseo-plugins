import type { PluginCleanup } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { readerSpeak } from "./shared/contracts.shared";
import { readSettings } from "./shared/read-settings";
import { getPiperService, stopPiperService } from "./server/piper_service";
import { synthesizeWithScale } from "./server/tts";

/**
 * Validated `reader.speak` input. `lengthScale` is already clamped to 0.5-1.5
 * with a 0.8 default by the contract (shared/contracts.shared.ts:lengthScaleInput)
 * -- the handler forwards it as-is and never re-implements that rule.
 */
export type ReaderSpeakInput = { text: string; lengthScale?: number; voice?: "norman" | "amy" };

/**
 * Latched by the cleanup hook, which is terminal for the process. The host nulls
 * and awaits the cleanup once per process (plugin-process.js:275-281), but its
 * RPC dispatch has no `stopping` gate, so a request can still arrive during
 * teardown. Refusing here keeps teardown terminal: a dying process must never
 * cold-start a fresh ~250 MB piper worker, and `process.disconnect()` cannot
 * exit while a live child holds the event loop open.
 */
let stopped = false;

export const handleReaderSpeak = async (input: ReaderSpeakInput) => {
  try {
    if (stopped) return { success: false as const, message: "reader is stopping" };
    const r = await synthesizeWithScale(input.text, input.lengthScale, undefined, input.voice);
    return { success: true as const, audioBase64: r.audioBase64, mimeType: r.mimeType };
  } catch (err) {
    return { success: false as const, message: err instanceof Error ? err.message : String(err) };
  }
};

// 0.11 requires a cleanup function from the server contribution
// (plugin-process.js:243 throws "Plugin contribution must return a cleanup
// function" otherwise); the type is PluginServerContribution -> PluginCleanup.
export default function contribute(server: PluginServerContext): PluginCleanup {
  // Optional-chained: present on the 0.11 host; absent on older test mocks,
  // where skipping registration is the correct degradation.
  server.registerSettings?.(readSettings);
  server.handle(readerSpeak, handleReaderSpeak as any);
  console.log("Plugin ready: paseo-session-reader server");
  // Warm the voice in the background so the first real read doesn't pay the
  // ~1.5s cold voice load while the user waits. Fire-and-forget and silent:
  // any failure just leaves the lazy path (first read loads it instead).
  // Skipped under tests so unit runs never spawn python.
  if (!process.env.VITEST) {
    void getPiperService()
      .synthesize("Reader ready.", 0.8)
      .catch(() => undefined);
  }
  // Stop the warm piper worker so no orphan survives the plugin process. Safe
  // with zero prior reads: the service is lazy, so stopPiperService() is a
  // no-op over a null singleton. The returned promise is what the host awaits,
  // so the worker is really gone before teardown finishes -- and it can never
  // reject, which would surface as a plugin shutdown error.
  return () => {
    stopped = true;
    return stopPiperService().catch((err) => {
      console.error("reader cleanup: failed to stop piper worker", err);
    });
  };
}