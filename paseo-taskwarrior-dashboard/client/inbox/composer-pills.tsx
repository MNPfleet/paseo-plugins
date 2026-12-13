import type { PluginClientContext } from "@getpaseo/plugin/client";
import { requestDashboardTab } from "./dashboard-tab.ts";
import { InboxPopover } from "./inbox-popover.tsx";

const PILL_ID = "inbox-pill";
const PAGE_LIMIT = 200;
const POLL_MS = 30_000;

/**
 * One Inbox composer pill per live agent: tap lands on the Inbox tab.
 * Pills live in the agent's composer, so the Inbox is reachable without an
 * open session or an Explorer panel (mobile has neither). TEST builds toward
 * the user's "pills to see the inbox" request: static title for now, no
 * per-agent unread counts yet (that needs a per-agent inbox query fan-out).
 */
export function contributeComposerPills(client: PluginClientContext): () => void {
  const pills = new Map<string, { remove(): void }>();
  const report = (error: unknown) => console.error("[inbox] composer pills failed", error);
  let disposed = false;

  function sync(agents: Array<{ id: string; workspaceId: string | null }>) {
    const live = new Set<string>();
    for (const agent of agents) {
      if (!agent.workspaceId) continue;
      const key = `${agent.workspaceId}:${agent.id}`;
      const workspaceId: string = agent.workspaceId;
      const agentId: string = agent.id;
      live.add(key);
      if (!pills.has(key)) {
        try {
          pills.set(
            key,
            client.addComposerPill({
              id: PILL_ID,
              workspaceId,
              agentId,
              button: {
                title: "Inbox",
                icon: "Inbox",
                behavior: {
                  kind: "popover",
                  Content: (props) => (
                    <InboxPopover
                      theme={props.theme}
                      host={props.host}
                      workspaceId={workspaceId}
                      close={props.close}
                      onManage={() => {
                        requestDashboardTab("inbox");
                        (
                          client as unknown as { openSurface?: (id: string) => void }
                        ).openSurface?.("tw-dashboard");
                      }}
                    />
                  ),
                },
              },
            }),
          );
        } catch (error) {
          report(error);
        }
      }
    }
    for (const [key, pill] of [...pills]) {
      if (!live.has(key)) {
        try {
          pill.remove();
        } catch (error) {
          report(error);
        }
        pills.delete(key);
      }
    }
  }

  async function read() {
    try {
      const page = await (client.paseo.agents as unknown as {
        list: (options: unknown) => Promise<{ entries?: unknown[] }>;
      }).list({ page: { limit: PAGE_LIMIT } });
      if (disposed) return;
      const agents = ((page as { entries?: unknown[] }).entries ?? []).map((entry) => {
        const record = entry as { id?: unknown; workspaceId?: unknown; workspace?: { id?: unknown } };
        return {
          id: String(record.id ?? ""),
          workspaceId:
            typeof record.workspaceId === "string"
              ? record.workspaceId
              : typeof record.workspace?.id === "string"
                ? (record.workspace.id as string)
                : null,
        };
      }).filter((agent) => agent.id.length > 0);
      sync(agents);
    } catch (error) {
      if (!disposed) report(error);
    }
  }

  void read();
  const timer = setInterval(() => {
    if (!disposed) void read();
  }, POLL_MS);
  return () => {
    disposed = true;
    clearInterval(timer);
    for (const [, pill] of [...pills]) {
      try {
        pill.remove();
      } catch (error) {
        report(error);
      }
    }
    pills.clear();
  };
}
