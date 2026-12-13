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
