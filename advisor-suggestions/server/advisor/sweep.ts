import type { AdvisorSettings } from "../../shared/advisor";
import { resolveCloneProvider } from "./invite";

/**
 * Info-seat sweeps: constants + pure routing decisions. The daemon-context
 * orchestration (running the seat against a primary's recent timeline and
 * publishing notices) lives in index.server.ts; this module stays testable.
 */

/** Out-of-hook run: sweeps are not bound by the 30s event-hook budget. */
export const SWEEP_TIMEOUT_MS = 120_000;

/** Guard rail: per-primary sweep spacing floor regardless of settings. */
export const SWEEP_MIN_SPACING_MS = 15 * 60_000;

export interface InheritedAgent {
  provider?: string;
  model?: string;
  cwd?: string;
}

export type SeatTarget =
  | { provider: string; cwd: string | null; source: "explicit" | "inherit" }
  | { error: string };

/**
 * Where the seat runs:
 * 1. explicit seatProvider/seatModel in settings (cwd inherited when possible);
 * 2. else first pair's advisor provider/model (resolveCloneProvider join);
 * 3. else an actionable error — no silent fallback to the primary's provider.
 */
export function resolveSeatTarget(
  cfg: Pick<AdvisorSettings, "seatProvider" | "seatModel">,
  inherit: InheritedAgent | null,
): SeatTarget {
  const sp = cfg.seatProvider.trim();
  const sm = cfg.seatModel.trim();
  if (sp !== "" && sm !== "") {
    return { provider: `${sp}/${sm}`, cwd: inherit?.cwd ?? null, source: "explicit" };
  }
  if (sp.includes("/")) {
    return { provider: sp, cwd: inherit?.cwd ?? null, source: "explicit" };
  }
  if (sm !== "") {
    return {
      error:
        "Info seat model set without a provider — set provider too, or clear both to inherit your advisor's provider.",
    };
  }
  if (sp !== "") {
    return {
      error:
        "Info seat provider set without a model — set provider/model, or clear both to inherit your advisor's provider.",
    };
  }
  const provider = resolveCloneProvider(inherit?.provider, inherit?.model);
  if (!provider) {
    return {
      error:
        "No provider to inherit — map a pair first, or set info seat provider/model.",
    };
  }
  return { provider, cwd: inherit?.cwd ?? null, source: "inherit" };
}

/** Sweeps fire when past the interval; ui briefs bypass spacing entirely. */
export function isSweepDue(
  lastSweepAt: number | undefined,
  intervalMin: number,
  nowMs = Date.now(),
): boolean {
  if (lastSweepAt === undefined) return true;
  return nowMs - lastSweepAt >= Math.max(intervalMin * 60_000, SWEEP_MIN_SPACING_MS);
}
