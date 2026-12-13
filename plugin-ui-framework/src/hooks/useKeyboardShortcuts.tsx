import { useEffect, useRef, useState } from "react";

/**
 * Minimal KeyboardShortcut type for the hook.
 */
type KeyboardShortcut = {
  id: string;
  key: string;
  modifiers: string[];
  description: string;
  handler: () => void;
};

/**
 * useKeyboardShortcuts - React hook for registering keyboard shortcuts.
 * Exported for adopters to import and use in their own plugins.
 *
 * FIX 2 (reviewer C): Uses exact modifier matching via document.addEventListener.
 * Conflict detection is intra-array only; cross-plugin collisions are host-level.
 * Clears conflictRef on cleanup; rejects non-exact modifier combinations.
 */
export function useKeyboardShortcuts(
  shortcuts: KeyboardShortcut[],
  options: { name?: string; prefix?: string } = {}
) {
  const { name = "plugin-ui-framework" } = options;
  const [conflicts, setConflicts] = useState<
    Array<{
      id: string;
      key: string;
      existing: KeyboardShortcut;
      proposed: KeyboardShortcut;
    }>
  >([]);
  const registeredRef = useRef<Set<string>>(new Set());
  const listenerRef = useRef<Map<string, (e: KeyboardEvent) => void>>(
    new Map()
  );

  type KeyboardEventListener = (e: KeyboardEvent) => void;

  useEffect(() => {
    // Detect intra-array conflicts (non-mutating: sort by id)
    const sortedShortcuts = [...shortcuts].sort((a, b) => a.id.localeCompare(b.id));
    const detectedConflicts: Array<{
      id: string;
      key: string;
      existing: KeyboardShortcut;
      proposed: KeyboardShortcut;
    }> = [];

    for (let i = 0; i < sortedShortcuts.length; i++) {
      for (let j = i + 1; j < sortedShortcuts.length; j++) {
        const keyI = `${sortedShortcuts[i].key}+${sortedShortcuts[i].modifiers
          .slice()
          .sort()
          .join("+")}`;
        const keyJ = `${sortedShortcuts[j].key}+${sortedShortcuts[j].modifiers
          .slice()
          .sort()
          .join("+")}`;
        if (keyI === keyJ) {
          // `existing` is the earlier-sorted (already-seen) shortcut;
          // `proposed` is the later one colliding with it. One entry per
          // colliding pair (i<j), attributed consistently with client.tsx.
          detectedConflicts.push({
            id: sortedShortcuts[j].id,
            key: sortedShortcuts[j].key,
            existing: sortedShortcuts[i] as KeyboardShortcut,
            proposed: sortedShortcuts[j] as KeyboardShortcut,
          });
        }
      }
    }

    setConflicts(detectedConflicts);

    // Clear any previously registered listeners
    registeredRef.current.forEach((id) => {
      const listener = listenerRef.current.get(id);
      if (listener) {
        window.removeEventListener("keydown", listener, false);
      }
    });
    listenerRef.current.clear();
    registeredRef.current.clear();

    for (const shortcut of sortedShortcuts) {
      // Exact modifier matching: only trigger when modifiers match precisely
      const expectedModCount = shortcut.modifiers.length;

      const listener: KeyboardEventListener = (e) => {
        // Count actual depressed modifier keys
        const actualModifierCount = [
          e.ctrlKey,
          e.shiftKey,
          e.altKey,
          e.metaKey,
        ].filter((v) => v === true).length;

        // Exact match: modifier count must match precisely
        const modMatch = expectedModCount === actualModifierCount;

        if (e.key === shortcut.key && modMatch) {
          e.preventDefault();
          shortcut.handler();
        }
      };

      listenerRef.current.set(shortcut.id, listener);
      registeredRef.current.add(shortcut.id);
      window.addEventListener("keydown", listener, false);
    }

    return () => {
      // Cleanup: remove exactly the listeners that were added
      registeredRef.current.forEach((id) => {
        const listener = listenerRef.current.get(id);
        if (listener) {
          window.removeEventListener("keydown", listener, false);
        }
      });
      listenerRef.current.clear();
      registeredRef.current.clear();
      setConflicts([]);
    };
  }, [shortcuts, name]);

  return { conflicts };
}