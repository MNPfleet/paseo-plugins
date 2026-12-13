import { expect, vi } from "vitest";

/**
 * Shared test helpers. This file defines NO tests and must NEVER match the
 * `tests/*.test.ts` glob in package.json — keep the `helpers.ts` name, so the
 * runner keeps executing exactly the same test files.
 *
 * Every helper here is byte-for-byte the logic previously copy-pasted across
 * test files. Callers keep their own fixture data and every `expect` below
 * still executes inside the calling test, so no assertion changed.
 */

/**
 * Decode a fake-worker WAV payload back to the text embedded in it.
 * Shared by tests/piper-service.test.ts and tests/server-entry-cleanup.test.ts.
 */
export function spokenText(b64: string): string {
  const buf = Buffer.from(b64, "base64");
  expect(buf.subarray(0, 4).toString("ascii")).toBe("RIFF");
  expect(buf.subarray(8, 12).toString("ascii")).toBe("WAVE");
  // The fixture pads odd-length payloads to keep the WAV data chunk even, and
  // places the payload AFTER a 331-sample (15ms) lead-in pad — server/tts.ts
  // applies its raised-cosine fade-in over exactly those first samples, so the
  // text has to be read from beyond the ramp window.
  return buf.subarray(44 + 6615 * 2).toString("utf-8").replace(/\0+$/, "");
}

/**
 * Two presses 100ms apart: inside the 200ms double-tap window. On the speed
 * pill that reads last-2; on the follow pill it cycles the speed.
 * Shared by tests/pills.test.ts and tests/contribute.test.ts.
 */
export function pressTwice(button: { behavior: { onPress: () => void } }): void {
  const t0 = Date.now();
  const spy = vi.spyOn(Date, "now");
  let t = t0;
  spy.mockImplementation(() => t);
  button.behavior.onPress();
  t += 100;
  button.behavior.onPress();
  spy.mockRestore();
}

/** One agent entry for {@link makePillRig} — only the fields pills sync reads. */
export interface PillRigAgent {
  id: string;
  workspaceId?: string;
  status?: string;
  title?: string | null;
}

/**
 * Shared pill-test rig core: pill registrations, the agents-directory `list`
 * stub resolving the caller's own entries, and the `addComposerPill` stub.
 * Shared by tests/pills.test.ts and tests/contribute.test.ts, which pass
 * their own entries (2-agent incl. workspace-less vs 1-agent) and, for
 * contribute, layer the slash/settings/playAudio/rpc surfaces on top.
 */
export function makePillRig(entries: Array<{ agent: PillRigAgent }>) {
  const registrations = new Map<
    string,
    { update: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> }
  >();
  const subscription = { subscribe: vi.fn(), release: vi.fn().mockResolvedValue(undefined) };
  const list = vi.fn().mockResolvedValue({ entries, subscription });
  const addComposerPill = vi.fn((c: any) => {
    const reg = { update: vi.fn(), remove: vi.fn() };
    registrations.set(`${c.id}:${c.agentId}`, reg);
    return reg;
  });
  return { list, addComposerPill, subscription, registrations };
}
