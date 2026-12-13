export type ParsedVersion = [number, number, number];

export const MINIMUM_BASIC_CLI: ParsedVersion = [0, 18, 2];
export const MINIMUM_FLEET_UI: ParsedVersion = [0, 20, 0];

export function parseSemver(raw: string | null | undefined): ParsedVersion | null {
  if (typeof raw !== "string") return null;
  const match = /(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?/.exec(raw.trim());
  if (!match) return null;
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])] as ParsedVersion;
  return parts.every((part) => Number.isInteger(part) && part >= 0) ? parts : null;
}

export function compareSemver(left: ParsedVersion, right: ParsedVersion): number {
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference > 0 ? 1 : -1;
  }
  return 0;
}

export function atLeast(version: ParsedVersion | null, minimum: ParsedVersion): boolean {
  return version !== null && compareSemver(version, minimum) >= 0;
}

export interface VersionEvaluation {
  daemonVersion: string | null;
  cliVersion: string | null;
  source: "daemon" | "cli" | "unknown";
  basicCli: boolean;
  fleetUi: boolean;
  mode: "full" | "basic" | "unsupported";
}

/**
 * The daemon version is authoritative when present. If it cannot be parsed, fail closed instead
 * of silently trusting a newer CLI binary. The CLI version is a fallback only when the daemon
 * version is unavailable.
 */
export function evaluateVersion(
  daemonVersion: string | null,
  cliVersion: string | null,
): VersionEvaluation {
  const daemonParsed = parseSemver(daemonVersion);
  const cliParsed = parseSemver(cliVersion);
  const effective = daemonVersion ? daemonParsed : cliParsed;
  const source: VersionEvaluation["source"] = daemonVersion
    ? "daemon"
    : cliVersion
      ? "cli"
      : "unknown";
  const basicCli = atLeast(effective, MINIMUM_BASIC_CLI);
  const fleetUi = atLeast(effective, MINIMUM_FLEET_UI);
  return {
    daemonVersion: daemonVersion ?? null,
    cliVersion: cliVersion ?? null,
    source,
    basicCli,
    fleetUi,
    mode: fleetUi ? "full" : basicCli ? "basic" : "unsupported",
  };
}
