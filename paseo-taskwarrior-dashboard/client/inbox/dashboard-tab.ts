/** Tabs the TaskWarrior dashboard can show. Commands use this to land on the Inbox tab. */
export type DashboardTab = "board" | "list" | "graph" | "measure" | "inbox";

let pending: DashboardTab | null = null;
const listeners = new Set<() => void>();

/** Ask the mounted dashboard to switch tabs; held until taken, like selection.ts. */
export function requestDashboardTab(tab: DashboardTab): void {
  pending = tab;
  for (const listener of listeners) listener();
}

export function takeDashboardTab(): DashboardTab | null {
  const next = pending;
  pending = null;
  return next;
}

export function onDashboardTabRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
