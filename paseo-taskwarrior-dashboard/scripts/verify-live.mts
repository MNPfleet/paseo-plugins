// End-to-end verification against the live daemon.
// Run: npx tsx scripts/verify-live.mts
import { handleGetAgents } from "../server/agents.ts";
import { AgentSnapshotStore } from "../server/agents-store.ts";
import { createDaemonConnection } from "../server/inbox/daemon.ts";
import { getAgents } from "../shared/contracts.shared.ts";

const store = new AgentSnapshotStore({ dir: "/tmp/tw-verify-live" });
const res: any = await handleGetAgents({ view: "protocol", workspaceId: null }, store, createDaemonConnection());
(getAgents as any).output.parse(res);

const wire = JSON.stringify(res);
const noUsage = res.agents.filter((a: any) => !a.hasUsage);
const pct = res.agents.map((a: any) => a.contextPercent).filter((p: any) => p !== null);

console.log("stale:", res.stale, "| agents:", res.agents.length);
console.log("totals.inputTokens:", res.totals.inputTokens);
console.log("LEAK /home/:", wire.includes("/home/"));
console.log("LEAK /Users/:", wire.includes("/Users/"));
console.log("LEAK /root/:", wire.includes("/root/"));
// Scan agent fields only. A bare \d+\.\d+ also matches the snapshotAt
// timestamp, which is not a leak.
const agentWire = JSON.stringify(res.agents);
console.log("LEAK model ids:", /sonnet|space-bunny|flash-free|muse-spark|gpt-[0-9]|claude-[a-z]/.test(agentWire));
console.log("no-usage agents:", noUsage.length, "| all have null pct:", noUsage.every((a: any) => a.contextPercent === null));
console.log("all pct within 0..100:", pct.every((p: number) => p >= 0 && p <= 100));
console.log("distinct pct values:", [...new Set(pct)].sort((a, b) => a - b).join(","));
const byDept = new Map<string, number>();
for (const a of res.agents) byDept.set(a.department, (byDept.get(a.department) ?? 0) + 1);
console.log("buckets:", [...byDept.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(" "));
console.log("bare-tilde workspaceName:", res.agents.some((a: any) => a.workspaceName === "~"));
console.log("sample titles:", res.agents.slice(0, 4).map((a: any) => a.title).join(" | "));
process.exit(0);
