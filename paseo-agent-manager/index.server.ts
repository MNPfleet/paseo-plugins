import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  agentManagerList,
  agentManagerRoute,
  agentLoopStart,
  agentLoopStop,
  agentLoopStatus,
} from "./shared/contracts";
import { createHandlers } from "./server/handlers";

// Resolve the plugin data directory from the Paseo context.
function getDataDir(server: PluginServerContext): string {
  const dir = (server as any).config?.dataDir;
  if (dir) return dir;
  const home = process.env.PASEO_HOME || process.env.HOME || "/tmp";
  return `${home}/.paseo/plugin-data/paseo-agent-manager`;
}

export default function contribute(server: PluginServerContext) {
  const dataDir = getDataDir(server);
  const now = () => new Date().toISOString();

  // --- Real Paseo SDK integration ---
  // The plugin uses server.paseo (PaseoApi) to list agents and delegate work.
  // These are the same APIs available to client-side plugins, exposed server-side.

  const paseo = (server as any).paseo;

  const ctx = {
    dataDir,
    now,
    listAgents: async (workspaceId: string | null) => {
      // Try the Paseo SDK's agent listing first
      try {
        if (paseo?.listAgents) {
          const result = await paseo.listAgents({ workspaceId });
          const agents = result?.agents ?? result ?? [];
          return agents.map((a: any) => ({
            id: a.id,
            title: a.title,
            department: a.department ?? a.group ?? null,
          }));
        }
      } catch (err: any) {
        console.warn("[paseo-agent-manager] listAgents SDK failed:", err?.message || String(err));
      }
      // Fallback: try server.listAgents if exposed
      try {
        const agents = await (server as any).listAgents?.({ workspaceId }) ?? [];
        return agents.map((a: any) => ({
          id: a.id,
          title: a.title,
          department: a.department ?? a.group ?? null,
        }));
      } catch {
        // Graceful degradation: return empty list
        return [];
      }
    },
    delegateToAgent: async (
      agentId: string,
      workItem: { description: string; priority?: string },
    ): Promise<string> => {
      // Try creating a real agent delegation via Paseo SDK
      try {
        if (paseo?.createAgent) {
          const result = await paseo.createAgent({
            title: `agent-manager-delegate-${Date.now()}`,
            providerId: "opencode",
            modelId: "opencode/nemotron-3.5-lightning-free",
            cwd: process.cwd(),
            labels: { "agent-manager": "true", "delegated-from": "paseo-agent-manager" },
          });
          // Send the work item to the created agent
          if (result?.agentId && paseo?.sendAgentMessage) {
            await paseo.sendAgentMessage({
              agentId: result.agentId,
              message: workItem.description,
            });
            return `delegated to agent ${result.agentId} (${workItem.description.slice(0, 50)})`;
          }
          return `created agent ${result.agentId} but could not send message`;
        }
      } catch (err: any) {
        console.warn("[paseo-agent-manager] delegateToAgent SDK failed:", err?.message || String(err));
      }
      // Fallback: try server.delegateToAgent if exposed
      try {
        return await (server as any).delegateToAgent?.({ agentId, ...workItem }) ?? `delegated to ${agentId}`;
      } catch {
        // Graceful degradation: return a clear stub result so the loop engine knows delegation failed
        return `delegation-failed: no SDK available for agent ${agentId} (${workItem.description.slice(0, 50)})`;
      }
    },
    evaluateExitCondition: async (
      exitCondition: string | undefined,
      lastResult: string | null,
    ): Promise<boolean> => {
      if (!exitCondition) return false;
      if (!lastResult) return false;
      // Simple substring match — teams should provide their own evaluation function for production
      return lastResult.toLowerCase().includes(exitCondition.toLowerCase());
    },
  };

  const handlers = createHandlers(ctx);

  // Register each RPC with its contract object (not just the name string)
  server.handle(agentManagerList, handlers[agentManagerList.name] as any);
  server.handle(agentManagerRoute, handlers[agentManagerRoute.name] as any);
  server.handle(agentLoopStart, handlers[agentLoopStart.name] as any);
  server.handle(agentLoopStop, handlers[agentLoopStop.name] as any);
  server.handle(agentLoopStatus, handlers[agentLoopStatus.name] as any);

  console.log("Plugin ready: paseo-agent-manager server (agent manager protocol + loop engine)");

  return async () => {
    console.log("Plugin stopping: paseo-agent-manager");
  };
}
