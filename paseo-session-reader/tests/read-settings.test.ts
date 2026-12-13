import { describe, expect, it } from "vitest";
import { SPEED_TO_LENGTH_SCALE, readSettings } from "../shared/read-settings";

describe("read settings", () => {
  it("defaults to auto-read off, 1.25x, toggle tap, norman voice", () => {
    const parsed = readSettings.schema.parse({});
    expect(parsed).toEqual({ autoRead: false, speed: "1.25", tapMode: "toggle", voice: "norman" });
  });

  it("maps playback speeds to piper length_scale", () => {
    expect(SPEED_TO_LENGTH_SCALE).toEqual({ "1": 1.0, "1.25": 0.8, "1.5": 0.65, "2": 0.5 });
  });

  it("migrates old docs by adding tap + voice defaults", () => {
    expect(readSettings.migrate?.({ autoRead: true, speed: "2" }, 1)).toEqual({
      autoRead: true,
      speed: "2",
      tapMode: "toggle",
      voice: "norman",
    });
  });

  it("rejects unknown voices", () => {
    expect(readSettings.schema.safeParse({ voice: "morgan" }).success).toBe(false);
  });
});
