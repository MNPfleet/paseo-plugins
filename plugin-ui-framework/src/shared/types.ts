/**
 * Shared types for the Plugin UI Framework.
 * Used by both client and server portions of plugins.
 */

// Keyboard shortcut definition
export interface KeyboardShortcut {
  id: string;
  key: string;
  modifiers: string[];
  description: string;
  handler: () => void;
  enabled?: boolean;
}

// Shortcut conflict info
export interface ShortcutConflict {
  id: string;
  key: string;
  existing: KeyboardShortcut;
  proposed: KeyboardShortcut;
}

// Sidebar status item
export interface SidebarStatusItem {
  id: string;
  label: string;
  value: string | number | boolean;
  status?: "good" | "warning" | "error";
}

// Composer health readout
export interface ComposerHealthReadout {
  id: string;
  label: string;
  value: string | number;
  status?: "good" | "warning" | "error";
}

// Scoped browser tab metadata
export interface ScopedBrowserTab {
  id: string;
  title: string;
  url: string;
  agentId?: string;
  workspaceId?: string;
  kind?: "read" | "write" | "preview";
}

// Plugin framework configuration
export interface PluginUiFrameworkConfig {
  name: string;
  version: string;
  shortcuts: KeyboardShortcut[];
  sidebar: {
    title: string;
    items: SidebarStatusItem[];
    showToggle?: boolean;
    toggleLabel?: string;
  };
  composerHealth: {
    readouts: ComposerHealthReadout[];
    showInPill?: boolean;
  };
  browserTabs: {
    initialTabs: ScopedBrowserTab[];
    allowMultiple?: boolean;
  };
}