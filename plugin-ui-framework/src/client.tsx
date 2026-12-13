import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";

// ============================================================
// Types
// ============================================================

export type KeyboardShortcut = {
  id: string;
  key: string;
  modifiers: string[];
  description: string;
  handler: () => void;
  enabled?: boolean;
};

export type ShortcutConflict = {
  id: string;
  key: string;
  existing: KeyboardShortcut;
  proposed: KeyboardShortcut;
};

export type SidebarStatusItem = {
  id: string;
  label: string;
  value: string | number | boolean;
  status?: "good" | "warning" | "error";
};

export type ComposerHealthReadout = {
  id: string;
  label: string;
  value: string | number;
  status?: "good" | "warning" | "error";
};

// ============================================================
// Keyboard Shortcuts Manager
// ============================================================

/**
 * Register keyboard shortcuts with collision awareness.
 * Warns if shortcuts conflict with existing registered shortcuts.
 * Returns a cleanup function to unregister all shortcuts.
 */
export function useKeyboardShortcuts(
  shortcuts: KeyboardShortcut[],
  options: { name?: string; prefix?: string } = {}
) {
  const { name = "plugin-ui-framework" } = options;
  const registeredRef = useRef<Set<string>>(new Set());
  const conflictRef = useRef<Map<string, ShortcutConflict[]>>(new Map());

  type KeyboardEventListener = (e: KeyboardEvent) => void;

  useEffect(() => {
    // Conflicts describe the current registration pass only.
    conflictRef.current.clear();
    // Store and remove exact listeners on cleanup
    const storedListeners = new Map<string, KeyboardEventListener>();

    for (const shortcut of shortcuts) {
      // Check if this shortcut key+mods already has an ID
      if (registeredRef.current.has(shortcut.id)) {
        // Already registered, skip
        continue;
      }

      // Single-pass conflict check (round-2 Santa fix: this previously ran
      // TWO passes — a registered-id loop plus a keyMatch scan — pushing a
      // duplicate entry per colliding pair and attributing `existing` to
      // the first registered shortcut rather than the actual key-matching
      // partner). Now: one lookup, at most one entry per proposed shortcut,
      // attributed to the registered shortcut with the same key+mods.
      // Non-mutating: copy before sorting so caller-owned arrays are never
      // reordered (SantaC F5: shortcut.modifiers.sort() mutated input).
      const conflictKey = `${shortcut.key}+${[...shortcut.modifiers].sort().join("+")}`;
      const existing = shortcuts.find(
        (s) =>
          s !== shortcut &&
          registeredRef.current.has(s.id) &&
          `${s.key}+${[...s.modifiers].sort().join("+")}` === conflictKey
      );
      if (existing) {
        if (!conflictRef.current.has(shortcut.id)) {
          conflictRef.current.set(shortcut.id, []);
        }
        conflictRef.current.get(shortcut.id)!.push({
          id: shortcut.id,
          key: shortcut.key,
          existing: existing,
          proposed: shortcut,
        });
      }

      // Register the shortcut
      if (shortcut.enabled !== false) {
        const handler = () => {
          // Already ensured not disabled by outer condition (shortcut.enabled !== false)
          shortcut.handler();
        };

        const listener: KeyboardEventListener = (e) => {
          // Check if the event matches our registered shortcut
          const hasCtrl = e.ctrlKey || e.metaKey;
          const hasShift = e.shiftKey;
          const hasAlt = e.altKey;

          const expectedMods = shortcut.modifiers;
          const modMatch =
            expectedMods.length === 0 ||
            (expectedMods.includes("Ctrl") ? hasCtrl : true) &&
              (expectedMods.includes("Shift") ? hasShift : true) &&
              (expectedMods.includes("Alt") ? hasAlt : true) &&
              (expectedMods.includes("Cmd") ? e.metaKey : true);

          if (e.key === shortcut.key && modMatch) {
            e.preventDefault();
            handler();
          }
        };

        storedListeners.set(shortcut.id, listener);
        document.addEventListener("keydown", listener, false);
        registeredRef.current.add(shortcut.id);
      }
    }

    return () => {
      // Cleanup: remove exactly the listeners that were added
      registeredRef.current.forEach(id => {
        const listener = storedListeners.get(id);
        if (listener) {
          document.removeEventListener("keydown", listener, false);
        }
      });
      registeredRef.current.clear();
    };
  }, [shortcuts, name]);

  return { conflicts: () => conflictRef.current };
}

// ============================================================
// Sidebar View & Status Table
// ============================================================

/**
 * Render a sidebar view with a status table.
 * Provides a template any plugin can adopt for their sidebar.
 */
export function SidebarStatusTable({
  items,
  title,
  subtitle,
  onItemClick,
}: {
  items: SidebarStatusItem[];
  title: string;
  subtitle?: string;
  onItemClick?: (itemId: string) => void;
}) {
  return (
    <div className="paseo-sidebar-status-table">
      <h3 className="paseo-sidebar-status-table-title">{title}</h3>
      {subtitle && (
        <p className="paseo-sidebar-status-table-subtitle">{subtitle}</p>
      )}
      <div className="paseo-sidebar-status-table-grid">
        {items.map(item => (
          <div
            key={item.id}
            className={`paseo-sidebar-status-item ${item.status || ""}`}
            onClick={() => onItemClick && onItemClick(item.id)}
          >
            <span className="paseo-sidebar-status-item-label">{item.label}:</span>
            <span className="paseo-sidebar-status-item-value">{String(item.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Render a minimal sidebar view template.
 * Plugins can provide their own items and title.
 */
export function SidebarViewTemplate({
  title,
  subtitle,
  items,
  onItemClick,
  showToggle,
  toggleLabel,
}: {
  title: string;
  subtitle?: string;
  items: SidebarStatusItem[];
  onItemClick?: (itemId: string) => void;
  showToggle?: boolean;
  toggleLabel?: string;
}) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div className="paseo-sidebar-view">
      <header className="paseo-sidebar-view-header">
        <h2 className="paseo-sidebar-view-title">{title}</h2>
        {subtitle && (
          <p className="paseo-sidebar-view-subtitle">{subtitle}</p>
        )}
        {showToggle && (
          <button
            className="paseo-sidebar-view-toggle"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((c) => !c)}
          >
            {toggleLabel || "Toggle"}
          </button>
        )}
      </header>
      {!collapsed && (
        <div className="paseo-sidebar-view-content">
          <SidebarStatusTable
            items={items}
            title={title}
            subtitle={subtitle}
            onItemClick={onItemClick}
          />
        </div>
      )}
    </div>
  );
}

// ============================================================
// Composer Controls for Health Readouts
// ============================================================

/**
 * Composer pill that displays health readouts.
 * Plugins can add their own health readouts via addComposerPill.
 */
export function ComposerHealthPill({
  readouts,
}: {
  readouts: ComposerHealthReadout[];
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="paseo-composer-health-pill" onClick={() => setExpanded(!expanded)}>
      <span className="paseo-composer-health-pill-label">Health</span>
      <span className="paseo-composer-health-pill-count">
        {readouts.length}
      </span>
      {expanded && (
        <ul className="paseo-composer-health-pill-details">
          {readouts.map((r) => (
            <li
              key={r.id}
              className={`paseo-composer-health-readout${r.status ? ` status-${r.status}` : ""}`}
            >
              <span className="paseo-composer-health-readout-label">{r.label}</span>:{" "}
              <span className="paseo-composer-health-readout-value">{r.value}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Render health readout details in a popover/composer pill.
 */
export function ComposerHealthReadoutItem({
  readout,
  onSelect,
}: {
  readout: ComposerHealthReadout;
  onSelect?: () => void;
}) {
  const statusClass =
    readout.status === "good"
      ? "status-good"
      : readout.status === "warning"
      ? "status-warning"
      : readout.status === "error"
      ? "status-error"
      : "";

  return (
    <div
      className={`paseo-composer-health-readout ${statusClass}`}
      onClick={onSelect}
    >
      <span className="paseo-composer-health-readout-label">
        {readout.label}: {String(readout.value)}
      </span>
    </div>
  );
}

// ============================================================
// Scoped Browser Tabs
// ============================================================

/**
 * Manage scoped browser tabs for a plugin.
 * Each tab is associated with a workspace/agent context.
 */
export function useScopedBrowserTabs<
  T extends { id: string; title: string; url: string; agentId?: string }
>(tabs: T[]) {
  const [tabState, setTabState] = useState<Map<string, T>>(new Map());

  // Sync tabs from the provided array
  useEffect(() => {
    const map = new Map<string, T>();
    for (const tab of tabs) {
      map.set(tab.id, tab);
    }
    setTabState(map);
  }, [tabs]);

  const addTab = (tab: T) => {
    setTabState(prev => {
      const newMap = new Map(prev);
      newMap.set(tab.id, tab);
      return newMap;
    });
  };

  const removeTab = (tabId: string) => {
    setTabState(prev => {
      const newMap = new Map(prev);
      newMap.delete(tabId);
      return newMap;
    });
  };

  const getTab = (tabId: string) => {
    return tabState.get(tabId) || null;
  };

  const updateTab = (tabId: string, updates: Partial<T>) => {
    setTabState(prev => {
      const newMap = new Map(prev);
      const existing = newMap.get(tabId);
      if (existing) {
        newMap.set(tabId, { ...existing, ...updates } as T);
      }
      return newMap;
    });
  };

  return {
    tabs: tabState,
    addTab,
    removeTab,
    getTab,
    updateTab,
  };
}

// ============================================================
// Compressed-Connection Awareness
// ============================================================

/**
 * Detect if we're running in a compressed connection mode.
 * Used for adaptive UI behavior.
 *
 * Opt-in per plugin (CodeBot adjudication 2026-12-12, Open Decision 3):
 * detection is OFF unless the adopting plugin passes `{ enabled: true }`.
 * With the default (no options / enabled:false) this hook performs no
 * DOM observation and always returns false.
 */
export function useCompressedConnection(options?: { enabled?: boolean }) {
  const enabled = options?.enabled ?? false;
  const [compressed, setCompressed] = useState(false);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);

  useEffect(() => {
    if (!enabled) return;
    if (typeof window === "undefined") return;

    // Check compressed connection via window flags or metadata
    const checkCompressed = () => {
      // Look for compressed connection indicators
      const meta = document.querySelector(
        'meta[name="paseo-compressed"]'
      ) as HTMLMetaElement | null;
      if (meta && meta.content === "true") {
        setCompressed(true);
      } else {
        setCompressed(false);
      }
    };

    checkCompressed();

    // Observe DOM changes
    resizeObserverRef.current = new ResizeObserver(() => {
      checkCompressed();
    });
    resizeObserverRef.current.observe(document.body);

    return () => {
      resizeObserverRef.current?.disconnect();
    };
  }, [enabled]);

  return compressed;
}

// ============================================================
// Host shortcut registration (Settings -> Shortcuts aware)
// ============================================================

const HOST_MODIFIERS: Record<string, string> = {
  ctrl: "Ctrl",
  control: "Ctrl",
  meta: "Mod",
  cmd: "Mod",
  command: "Mod",
  shift: "Shift",
  alt: "Alt",
  option: "Alt",
};

/**
 * Convert a framework shortcut to a host keybinding combo string such
 * as `"Mod+Shift+I"` (host syntax: `Mod` = Cmd/Ctrl, single keys are
 * upper-cased; see PluginKeybindingContribution in @getpaseo/plugin).
 * Non-mutating: modifiers are copied before mapping/deduping.
 */
export function shortcutToCombo(
  shortcut: Pick<KeyboardShortcut, "key" | "modifiers">
): string {
  const mapped = [...shortcut.modifiers].map((m) => {
    const known = HOST_MODIFIERS[m.toLowerCase()];
    if (known) return known;
    return m.length > 0 ? m[0]!.toUpperCase() + m.slice(1).toLowerCase() : m;
  });
  const mods = [...new Set(mapped)].filter((m) => m.length > 0);
  const key = shortcut.key.length === 1 ? shortcut.key.toUpperCase() : shortcut.key;
  return [...mods, key].join("+");
}

/**
 * Register framework shortcuts through the HOST action/keybinding API
 * (`client.addAction` + `client.addKeybinding`) so they appear in
 * Settings -> Shortcuts and the Command Center, where the host owns
 * cross-plugin collision display. This complements the local
 * `useKeyboardShortcuts` hook (DOM listeners + intra-plugin conflict
 * detection). Returns a cleanup that undoes every registration.
 * Shortcuts with `enabled: false` are skipped.
 */
export function registerHostShortcuts(
  client: PluginClientContext,
  shortcuts: KeyboardShortcut[]
): () => void {
  const cleanups: Array<() => void> = [];
  for (const shortcut of shortcuts) {
    if (shortcut.enabled === false) continue;
    cleanups.push(
      client.addAction({
        id: shortcut.id,
        title: shortcut.description || shortcut.id,
        context: "global",
        run: () => {
          shortcut.handler();
        },
      })
    );
    cleanups.push(
      client.addKeybinding({ action: shortcut.id, combo: shortcutToCombo(shortcut) })
    );
  }
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}

// ============================================================
// Plugin Contribution
// ============================================================

/**
 * Default plugin contribution that sets up the UI framework.
 * Plugins can import and extend this or provide their own contribution.
 */
export function contributePluginUiFramework(
  client: PluginClientContext,
  shortcuts: KeyboardShortcut[] = []
) {
  const cleanups: Array<() => void> = [];

  // Add sidebar item
  cleanups.push(
    client.addSidebarItem({
      id: "ui-framework-sidebar",
      title: "UI Framework",
      icon: "Shield",
      surface: "ui-framework-main",
    })
  );

  // Add a surface for the framework
  cleanups.push(
    client.addSurface("ui-framework-main", () => {
      return null; // Surface is rendered via the sidebar template
    })
  );

  // Register any shortcuts via the host API so they are visible and
  // remappable in Settings -> Shortcuts.
  cleanups.push(registerHostShortcuts(client, shortcuts));

  // NOTE: no default composer pill is registered here. addComposerPill
  // needs real workspace/agent ids from the adopting plugin's runtime
  // context; registering with empty ids (as an earlier revision did)
  // produces an invalid contribution. Adopters should register their
  // own pill with `ComposerHealthPill` readouts bound to live data.

  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}

export default contributePluginUiFramework;