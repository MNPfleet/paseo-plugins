/**
 * Frame network policy. The document is fully self-contained, so both
 * allowlists are explicitly empty: nothing can be loaded and nothing can be
 * contacted. If a future revision needs an origin, it must be an explicit
 * https/wss origin with a hostname (no paths, wildcards, IPs or quotes).
 */
import { validateCspDomains } from "../shared/bridge-core";

export const FRAME_CSP = Object.freeze(
  validateCspDomains([], []),
);
