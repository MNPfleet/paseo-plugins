import { Platform } from "react-native";
import {
  createPlaceholderController,
  type ComposerPlaceholderAdapter,
  type PlaceholderController,
} from "./advisor/placeholder";

// --- Advisor composer placeholder (best-effort) -------------------------------
//
// This is the only module in the plugin that touches the DOM. It is gated on
// Platform.OS === "web" and returns null on native, where the mobile card is
// the display surface instead. If Paseo changes how the composer is rendered,
// every selector here misses, install returns null, and the plugin falls back
// to the timeline card without erroring. See OVERVIEW.md "Known limits".

interface WebKeyEvent {
  key: string;
  shiftKey: boolean;
  preventDefault(): void;
}

interface WebComposerElement {
  value: string;
  placeholder: string;
  focus(): void;
  constructor: { prototype: Record<string, unknown> };
  addEventListener<E>(type: string, listener: (event: E) => void): void;
  removeEventListener<E>(type: string, listener: (event: E) => void): void;
  dispatchEvent(event: { type: string }): boolean;
}

interface WebDocumentLike {
  querySelector(selectors: readonly string[]): WebComposerElement | null;
}

declare const document: WebDocumentLike;

const COMPOSER_SELECTORS = [
  "textarea[data-testid='composer-input']",
  "textarea[data-placeholder]",
  "textarea[placeholder]",
  "textarea",
] as const;

/**
 * React tracks its own value on the DOM node, so a plain `element.value = text`
 * is reverted on the next render. Going through the prototype setter and firing
 * `input` lets React's controlled input adopt the text.
 */
function writeComposerValue(element: WebComposerElement, text: string): void {
  try {
    const setter = Object.getOwnPropertyDescriptor(element.constructor.prototype, "value")?.set;
    if (setter) setter.call(element, text);
    else element.value = text;
    element.dispatchEvent({ type: "input" });
  } catch {
    element.value = text;
  }
}

function resolveComposer(): WebComposerElement | null {
  try {
    return document.querySelector(COMPOSER_SELECTORS);
  } catch {
    return null;
  }
}

/**
 * Installs the Tab-to-fill composer placeholder. Returns null when the platform
 * is not web or the composer cannot be found, which keeps the card as the
 * only surface without throwing.
 */
export function installComposerPlaceholder(): PlaceholderController | null {
  if (Platform.OS !== "web") return null;

  const element = resolveComposer();
  if (!element) return null;

  const hostPlaceholder = element.placeholder;
  const adapter: ComposerPlaceholderAdapter = {
    setComposerPlaceholder(text) {
      element.placeholder = text ?? hostPlaceholder;
    },
    setComposerText(text) {
      writeComposerValue(element, text);
    },
    focusComposer() {
      element.focus();
    },
  };

  const onKeyDown = (event: WebKeyEvent): void => {
    controller.handleKeyDown({
      key: event.key,
      shiftKey: event.shiftKey,
      composerText: element.value,
      preventDefault: () => event.preventDefault(),
    });
  };
  const onInput = (): void => controller.handleInput(element.value);

  const controller = createPlaceholderController(adapter, {
    onDispose: () => {
      element.removeEventListener("keydown", onKeyDown);
      element.removeEventListener("input", onInput);
    },
  });

  element.addEventListener("keydown", onKeyDown);
  element.addEventListener("input", onInput);
  return controller;
}
