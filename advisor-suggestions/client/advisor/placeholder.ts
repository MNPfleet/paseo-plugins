import type { AdvisorSuggestion } from "../../shared/advisor";

/**
 * Composer placeholder logic. Deliberately free of `window` / `document`: the
 * host composer is reached through the injected adapter below, and only
 * `client/web.ts` supplies a DOM-backed one (see `installComposerPlaceholder`).
 */

/** Marks a fallback suggestion in the placeholder, per spec 3.6 step 7. */
export const SNAPSHOT_PLACEHOLDER_PREFIX = "[snapshot]";

/** Composer placeholders stay scannable; the full text lives in the card. */
export const MAX_PLACEHOLDER_CHARS = 280;

export function filterForPrimary(
  suggestions: readonly AdvisorSuggestion[],
  primaryId: string,
): AdvisorSuggestion[] {
  return suggestions.filter((suggestion) => suggestion.primaryId === primaryId);
}

/**
 * Pool order for the placeholder: live first, then newest, with a stable
 * advisor-id tiebreak so repeated polls never reshuffle what the user is
 * looking at. Tab / Shift+Tab walk this order, so a pool of N advisors stays
 * reachable from one composer instead of showing only the first advisor.
 */
export function rankSuggestions(
  suggestions: readonly AdvisorSuggestion[],
): AdvisorSuggestion[] {
  return [...suggestions].sort((left, right) => {
    if (left.live !== right.live) return left.live ? -1 : 1;
    const byRecency = Date.parse(right.at) - Date.parse(left.at);
    if (!Number.isNaN(byRecency) && byRecency !== 0) return byRecency;
    return left.advisorId.localeCompare(right.advisorId);
  });
}

export function formatPlaceholderText(suggestion: AdvisorSuggestion): string {
  const flat = suggestion.text.replace(/\s+/g, " ").trim();
  const clipped =
    flat.length > MAX_PLACEHOLDER_CHARS
      ? `${flat.slice(0, MAX_PLACEHOLDER_CHARS - 1)}…`
      : flat;
  return suggestion.live ? clipped : `${SNAPSHOT_PLACEHOLDER_PREFIX} ${clipped}`;
}

/** Host operations the placeholder needs. Implemented per platform. */
export interface ComposerPlaceholderAdapter {
  /** Sets the grey placeholder text, or restores the host default with null. */
  setComposerPlaceholder(text: string | null): void;
  /** Writes real input text into the composer (Tab-to-fill). */
  setComposerText(text: string): void;
  focusComposer(): void;
}

export interface PlaceholderState {
  visible: boolean;
  /** Text shown in the composer placeholder. */
  text: string;
  suggestion: AdvisorSuggestion | null;
  /** Position of the shown suggestion in the ranked pool. */
  index: number;
  total: number;
  /** True while the composer holds the text this controller filled. */
  filled: boolean;
}

export interface PlaceholderKeyEvent {
  key: string;
  shiftKey?: boolean;
  preventDefault(): void;
  /** Current composer content, so a second Tab can cycle instead of no-op. */
  composerText?: string;
}

export interface PlaceholderControllerOptions {
  onDispose?: () => void;
}

export interface PlaceholderController {
  /** Feed the suggestions for one primary. Safe to call on every poll. */
  sync(suggestions: readonly AdvisorSuggestion[]): void;
  /** Returns true when the key was consumed (Tab fill or pool cycle). */
  handleKeyDown(event: PlaceholderKeyEvent): boolean;
  /** Typing dismisses the placeholder. */
  handleInput(composerText: string): void;
  handleSend(): void;
  handleTurnStart(): void;
  cycle(delta: number): boolean;
  getState(): PlaceholderState;
  dispose(): void;
}

function isSameSuggestion(left: AdvisorSuggestion, right: AdvisorSuggestion): boolean {
  return left.advisorId === right.advisorId && left.at === right.at;
}

export function createPlaceholderController(
  adapter: ComposerPlaceholderAdapter,
  options: PlaceholderControllerOptions = {},
): PlaceholderController {
  let ranked: AdvisorSuggestion[] = [];
  let index = 0;
  let visible = false;
  let filledText: string | null = null;
  let disposed = false;

  const current = (): AdvisorSuggestion | null => ranked[index] ?? null;

  const show = (): void => {
    const suggestion = current();
    if (!suggestion || disposed) return;
    visible = true;
    adapter.setComposerPlaceholder(formatPlaceholderText(suggestion));
  };

  const hide = (): void => {
    if (!visible) return;
    visible = false;
    adapter.setComposerPlaceholder(null);
  };

  const fill = (): void => {
    const suggestion = current();
    if (!suggestion || disposed) return;
    const text = formatPlaceholderText(suggestion);
    filledText = text;
    visible = false;
    adapter.setComposerPlaceholder(null);
    adapter.setComposerText(text);
    adapter.focusComposer();
  };

  const cycle = (delta: number): boolean => {
    if (ranked.length === 0) return false;
    index = (index + delta + ranked.length) % ranked.length;
    // Keep the composer text in sync when it still holds what we filled.
    if (filledText !== null) fill();
    else if (visible) show();
    return true;
  };

  return {
    sync(suggestions) {
      if (disposed) return;
      const next = rankSuggestions(suggestions);
      const previous = current();
      ranked = next;
      if (next.length === 0) {
        index = 0;
        filledText = null;
        hide();
        return;
      }
      const previousIndex = previous ? next.findIndex((s) => isSameSuggestion(s, previous)) : -1;
      if (previousIndex >= 0) {
        index = previousIndex;
        return; // Same suggestion, nothing to repaint.
      }
      index = 0;
      filledText = null;
      show();
    },

    handleKeyDown(event) {
      if (disposed || event.key !== "Tab") return false;
      const stillFilled = filledText !== null && event.composerText === filledText;
      if (!visible && !stillFilled) return false;
      const cycling = stillFilled || (visible && event.shiftKey === true);
      // Nothing to walk with a single suggestion, so Tab keeps its normal focus
      // behaviour instead of being trapped in the composer.
      if (cycling && ranked.length < 2) return false;
      event.preventDefault();
      if (event.shiftKey) return cycle(-1);
      // Tab while the composer still holds what we filled walks the pool
      // instead of moving focus out of the composer.
      if (stillFilled) return cycle(1);
      fill();
      return true;
    },

    handleInput(composerText) {
      if (disposed) return;
      if (filledText !== null && composerText !== filledText) filledText = null;
      hide();
    },

    handleSend() {
      if (disposed) return;
      filledText = null;
      index = 0;
      hide();
    },

    handleTurnStart() {
      if (disposed) return;
      filledText = null;
      index = 0;
      hide();
    },

    cycle(delta) {
      return cycle(delta);
    },

    getState() {
      const suggestion = current();
      return {
        visible,
        text: suggestion ? formatPlaceholderText(suggestion) : "",
        suggestion,
        index,
        total: ranked.length,
        filled: filledText !== null,
      };
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      hide();
      ranked = [];
      filledText = null;
      options.onDispose?.();
    },
  };
}

export interface PlaceholderPollerDeps {
  /** Every primary the plugin may poll. Ambiguity is handled, never guessed. */
  listPrimaries(): Promise<readonly string[]>;
  fetchSuggestions(primaryId: string): Promise<readonly AdvisorSuggestion[]>;
  controller: PlaceholderController;
  intervalMs?: number;
  log?: (message: string) => void;
}

/**
 * Polls `advisor.get-latest` for the suggestions of a single primary and pushes
 * them into the controller.
 *
 * Multi-primary poller guard: the client entry has no agent context, so this
 * deliberately refuses to guess: with more than one candidate primary it stays
 * idle instead of showing one
 * agent's advisor text in another agent's composer. The timeline card remains
 * the always-correct surface; see OVERVIEW.md "Known limits".
 */
export function startPlaceholderPoller(deps: PlaceholderPollerDeps): () => void {
  const intervalMs = deps.intervalMs ?? 3000;
  const log = deps.log ?? ((message: string) => console.info(`[advisor-suggestions] ${message}`));
  let stopped = false;
  let warned = false;

  const tick = async (): Promise<void> => {
    if (stopped) return;
    try {
      const primaries = await deps.listPrimaries();
      if (primaries.length !== 1) {
        if (primaries.length > 1 && !warned) {
          warned = true;
          log("multiple primaries open; composer placeholder idle, use the timeline card");
        }
        return;
      }
      const suggestions = await deps.fetchSuggestions(primaries[0]);
      if (!stopped) deps.controller.sync(suggestions);
    } catch (error) {
      if (!warned) {
        warned = true;
        log(`placeholder poll failed: ${String(error)}`);
      }
    }
  };

  const timer = setInterval(() => void tick(), intervalMs);
  void tick();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}