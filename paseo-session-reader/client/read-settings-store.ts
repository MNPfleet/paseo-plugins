// Persisted-settings store for the client entry: auto-read flag, default
// speed and tap behavior, seeded from the daemon and saved back with
// revision-conflict retry. Plain state + functions (no hooks) so pill
// callbacks and the slash command can use it outside components.
import { settingsRpc } from "@getpaseo/plugin";
import {
  SPEED_KEYS,
  type ReadSettings,
  type SpeedKey,
  type VoiceKey,
} from "../shared/read-settings";

const SETTINGS_RPC_ID = "read";

export type RpcFn = (contract: any, input: any) => Promise<any>;

export function isSpeedKey(value: unknown): value is SpeedKey {
  return typeof value === "string" && (SPEED_KEYS as readonly string[]).includes(value);
}

export function isTapMode(value: unknown): value is "toggle" | "reread" {
  return value === "toggle" || value === "reread";
}

export function isVoiceKey(value: unknown): value is VoiceKey {
  return value === "norman" || value === "amy";
}

export interface SettingsStore {
  autoRead(): boolean;
  tapMode(): "toggle" | "reread";
  voice(): VoiceKey;
  load(): Promise<void>;
  persistSpeed(speed: SpeedKey): void;
  persistAutoRead(value: boolean): void;
  persistVoice(voice: VoiceKey): void;
}

export function createSettingsStore(
  rpc: RpcFn,
  opts: {
    applySpeed: (speed: SpeedKey) => void;
    currentSpeed: () => SpeedKey;
    log?: (message: string, error?: unknown) => void;
  },
): SettingsStore {
  let autoRead = false;
  let tapMode: "toggle" | "reread" = "toggle";
  let voice: VoiceKey = "norman";
  let revision = "";
  const log = opts.log ?? ((message, error) => console.error(`[session-reader] ${message}`, error ?? ""));

  const load = async (): Promise<void> => {
    try {
      const res: any = await rpc(settingsRpc(SETTINGS_RPC_ID).read, {});
      if (res?.status === "ready" && res?.values) {
        if (typeof res.values.autoRead === "boolean") autoRead = res.values.autoRead;
        if (isSpeedKey(res.values.speed)) opts.applySpeed(res.values.speed);
        if (isTapMode(res.values.tapMode)) tapMode = res.values.tapMode;
        if (isVoiceKey(res.values.voice)) voice = res.values.voice;
        if (typeof res?.revision === "string") revision = res.revision;
      }
    } catch (err) {
      log("settings load failed, using defaults", err);
    }
  };

  const save = async (values: ReadSettings): Promise<void> => {
    try {
      const attempt = async (rev: string): Promise<any> =>
        rpc(settingsRpc(SETTINGS_RPC_ID).write, { revision: rev, values });
      let res: any = await attempt(revision);
      if (res?.status === "conflict") {
        // Re-read the winner and retry once against its revision.
        try {
          const cur: any = await rpc(settingsRpc(SETTINGS_RPC_ID).read, {});
          if (cur?.status === "ready") {
            revision = typeof cur.revision === "string" ? cur.revision : "";
            res = await attempt(revision);
          }
        } catch (err) {
          log("settings conflict re-read failed", err);
          return;
        }
      }
      if (res?.status === "saved") {
        if (typeof res.values?.autoRead === "boolean") autoRead = res.values.autoRead;
        if (isTapMode(res.values?.tapMode)) tapMode = res.values.tapMode;
        if (isVoiceKey(res.values?.voice)) voice = res.values.voice;
        if (typeof res?.revision === "string") revision = res.revision;
      } else if (res?.status !== "saved") {
        log("settings save rejected", res);
      }
    } catch (err) {
      log("settings save failed", err);
    }
  };

  return {
    autoRead: () => autoRead,
    tapMode: () => tapMode,
    voice: () => voice,
    load,
    persistSpeed: (speed: SpeedKey): void => {
      void save({ autoRead, speed, tapMode, voice });
    },
    persistAutoRead: (value: boolean): void => {
      autoRead = value;
      void save({ autoRead, speed: opts.currentSpeed(), tapMode, voice });
    },
    persistVoice: (value: VoiceKey): void => {
      voice = value;
      void save({ autoRead, speed: opts.currentSpeed(), tapMode, voice });
    },
  };
}
