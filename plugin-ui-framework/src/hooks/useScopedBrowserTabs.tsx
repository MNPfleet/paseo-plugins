import { useEffect, useState } from "react";

/**
 * ScopedBrowserTab type minimal definition for useScopedBrowserTabs hook.
 */
type ScopedBrowserTab = {
  id: string;
  title: string;
  url: string;
  agentId?: string;
  workspaceId?: string;
  kind?: "read" | "write" | "preview";
};

/**
 * useScopedBrowserTabs - React hook for managing scoped browser tabs.
 * Exported for adopters to import and use in their own plugins.
 *
 * FIX 4 (reviewer C): This hook stores tab metadata locally and provides
 * an openTab helper that indicates intent to open via Paseo SDK surfaces
 * (openPanel, addAgentPanel, addWorkspacePanel). Without a client context,
 * it manages tab state locally.
 *
 * @param initialTabs - Initial tab definitions
 * @returns Object with tab state, add/remove/update helpers, and openTab
 */
export function useScopedBrowserTabs(
  initialTabs: ScopedBrowserTab[] = []
) {
  const [tabState, setTabState] = useState<Map<string, ScopedBrowserTab>>(
    new Map()
  );

  // Initialize with provided tabs
  useEffect(() => {
    const tabMap = new Map<string, ScopedBrowserTab>();
    for (const tab of initialTabs) {
      tabMap.set(tab.id, tab);
    }
    setTabState(tabMap);
  }, [initialTabs]);

  const addTab = (tab: ScopedBrowserTab) => {
    setTabState((prev) => {
      const newMap = new Map(prev);
      newMap.set(tab.id, tab);
      return newMap;
    });
  };

  const removeTab = (tabId: string) => {
    setTabState((prev) => {
      const newMap = new Map(prev);
      newMap.delete(tabId);
      return newMap;
    });
  };

  const getTab = (tabId: string) => {
    return tabState.get(tabId) || null;
  };

  const updateTab = (tabId: string, updates: Partial<ScopedBrowserTab>) => {
    setTabState((prev) => {
      const newMap = new Map(prev);
      const existing = newMap.get(tabId);
      if (existing) {
        newMap.set(tabId, { ...existing, ...updates } as ScopedBrowserTab);
      }
      return newMap;
    });
  };

  const openTab = (tabId: string) => {
    const tab = getTab(tabId);
    if (!tab) return;

    // Intent to open via Paseo SDK surfaces.
    // In a real plugin: usePaseo().openPanel("agent", { workspaceId, agentId })
    // or usePaseo().addAgentPanel({ workspaceId, agentId, title, url })
    // or usePaseo().addWorkspacePanel({ workspaceId, title, icon, locations })
    console.log(
      `[scoped-browser] Opening tab "${tab.id}": ${tab.title} (${tab.url})`
    );
  };

  return {
    tabs: tabState,
    addTab,
    removeTab,
    getTab,
    updateTab,
    openTab,
  };
}