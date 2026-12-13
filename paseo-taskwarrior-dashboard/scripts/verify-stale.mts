// Live verification of the stale-response path against a simulated daemon outage.
// Run: npx tsx scripts/verify-stale.ts
import { handleGetAgents } from "../server/agents.ts";
import { AgentSnapshotStore } from "../server/agents-store.ts";
import { getAgents } from "../shared/contracts.shared.ts";

const store = new AgentSnapshotStore({ dir: "/tmp/tw-verify-stale" });

const oneAgent = {
  id: "a1",
  title: "Forge Senior S3 guard",
  provider: "opencode/opencode/mimo-v2.6-flash-free",
  model: "opencode/opencode/mimo-v2.6-flash-free",
  status: "running",
  workspaceId: "w1",
  cwd: "/home/x/2BFD-AF42-command",
  lastUsage: { inputTokens: 10, contextWindowUsedTokens: 5, contextWindowMaxTokens: 100 },
};

const good: any = {
  get: async () => ({
    fetchAgents: async () => ({ entries: [{ agent: oneAgent }], pageInfo: { hasMore: false } }),
  }),
};

const seeded = await handleGetAgents({ view: "protocol", workspaceId: null }, store, good);
if (seeded.agents.length !== 1) throw new Error("seed failed: no row recorded");

const broken: any = {
  get: async () => {
    throw new Error("daemon down");
  },
};

const res: any = await handleGetAgents({ view: "protocol", workspaceId: null }, store, broken);
(getAgents as any).output.parse(res);

const wire = JSON.stringify(res);
console.log("stale:", res.stale, "| error:", res.error);
console.log("agents returned:", res.agents.length, "(must be 1, not 0)");
console.log("cached row valid:", res.agents[0].id, "| dept:", res.agents[0].department, "| ctx:", res.agents[0].contextPercent + "%");
console.log("no leak in stale path:", !wire.includes("/home/x"), !wire.includes("mimo-v2.6-flash-free"));
process.exit(0);