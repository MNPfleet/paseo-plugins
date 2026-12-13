import { useCallback, useEffect, useMemo, useState } from "react";
import { Text, View, TouchableOpacity } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { getAgents } from "../shared/contracts.shared.ts";
import { PROTOCOL_OTHER } from "../shared/agent-protocol.ts";
import {
  formatTokens,
  formatCost,
  tokenLabel,
  pctColor,
  cacheRatio,
  cacheHitRate,
  totalTokens,
  agentTotal,
  peakContext,
  snapshotAge,
  share,
} from "./agents-format.ts";

// Colours resolve through the host theme first, so this tab follows the same
// light/dark decision as Board/List/Graph instead of pinning its own palette.
const FALLBACK = {
  bg: "#0e0e10",
  surface: "#141417",
  surface2: "#1c1c20",
  border: "#2a2a30",
  text: "#e8e8ea",
  muted: "#8a8a94",
};

const GREEN = "#22c55e";
const AMBER = "#F59E0B";
const RED = "#EF4444";

// Four type sizes only: hero 20, primary 15/13, secondary 11, meta 11.
// Seven sizes competed and the two smallest strings also failed AA contrast.
const HERO = 20;
const PRIMARY = 15;
const ROW = 13;
const SECONDARY = 11;

const PRESET: Record<ReturnType<typeof pctColor>, string> = {
  green: GREEN,
  amber: AMBER,
  red: RED,
  muted: FALLBACK.muted,
};

function usePalette(theme: any) {
  return useMemo(() => {
    const c: any = (theme as any).colors || {};
    return {
      bg: c.background ?? c.surface0 ?? FALLBACK.bg,
      surface: c.surface ?? c.surface1 ?? FALLBACK.surface,
      surface2: c.surface2 ?? FALLBACK.surface2,
      border: c.border ?? FALLBACK.border,
      text: c.foreground ?? FALLBACK.text,
      muted: c.foregroundMuted ?? FALLBACK.muted,
      onBg: c.background ? c.background : FALLBACK.bg,
    };
  }, [theme]);
}

type Row = {
  id: string;
  title: string;
  status: string;
  department: string;
  attention: string | null;
  provider: string;
  model: string;
  workspaceName: string;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalCostUsd: number;
  contextPercent: number | null;
  contextUsed: number;
  contextMax: number;
  hasUsage: boolean;
};

type Scope = "active" | "all" | "attention";
type Sort = "load" | "context" | "name";

/**
 * `attention` is not a yes/no flag. "finished" means the agent completed its
 * work — most agents carry it — so counting every non-null value would report a
 * large false alarm. Only a pending permission or an error blocks a human.
 */
function needsAction(a: Row): boolean {
  return a.attention != null && a.attention !== "finished";
}

function isActive(a: Row): boolean {
  return a.hasUsage || a.status === "running" || needsAction(a);
}

function total(a: Row): number {
  return agentTotal(a);
}

function sortRows(rows: Row[], sort: Sort): Row[] {
  const out = [...rows];
  if (sort === "name") return out.sort((a, b) => a.title.localeCompare(b.title));
  if (sort === "context") {
    return out.sort((a, b) => (b.contextPercent ?? -1) - (a.contextPercent ?? -1) || a.title.localeCompare(b.title));
  }
  // Default: biggest consumer first, which is what a usage screen exists to show.
  return out.sort((a, b) => total(b) - total(a) || a.title.localeCompare(b.title));
}

export function AgentsView({ theme, compact }: { theme: any; compact: boolean }) {
  const t = usePalette(theme);
  const callAgents = useRpc(getAgents);
  const [data, setData] = useState<any>(null);
  const [scope, setScope] = useState<Scope>("active");
  const [sort, setSort] = useState<Sort>("load");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [thrown, setThrown] = useState<string | null>(null);
  // Ticks on its own so the age label counts up between polls instead of
  // freezing at "0s ago" for the full 30s interval.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(id);
  }, []);

  const fetchAgents = useCallback(async () => {
    try {
      const res: any = await callAgents({ view: "protocol", workspaceId: null });
      if (res) {
        setData(res);
        setThrown(null);
      }
    } catch (e: any) {
      // A mid-flight failure keeps whatever data we already have on screen.
      setThrown(e?.message ?? "unavailable");
    }
  }, [callAgents]);

  useEffect(() => { fetchAgents(); }, [fetchAgents]);
  useEffect(() => {
    const id = setInterval(fetchAgents, 30_000);
    return () => clearInterval(id);
  }, [fetchAgents]);

  const agents: Row[] = data?.agents ?? [];
  const measured = agents.filter((a) => a.hasUsage);
  const unmeasured = agents.length - measured.length;
  const attentionRows = agents.filter(needsAction);

  const usage = useMemo(
    () =>
      agents.map((a) => ({
        inputTokens: a.inputTokens,
        cachedInputTokens: a.cachedInputTokens,
        outputTokens: a.outputTokens,
        hasUsage: a.hasUsage,
      })),
    [agents],
  );

  const ratio = cacheRatio(usage);
  const hit = cacheHitRate(usage);
  const fleetTotal = totalTokens(usage);
  const peak = peakContext(agents.map((a) => a.contextPercent));
  const running = agents.filter((a) => a.status === "running").length;
  const age = snapshotAge(data?.snapshotAt, now);

  const stale = data?.stale === true;
  const serverError: string | null = data?.error ?? null;
  const degraded = stale || serverError != null || thrown != null;

  const activeCount = agents.filter(isActive).length;

  const visible = useMemo(() => {
    const base =
      scope === "all" ? agents : scope === "attention" ? attentionRows : agents.filter(isActive);
    return sortRows(base, sort);
  }, [agents, scope, sort, attentionRows]);

  // Departments ordered by consumption, not by taxonomy: the SSOT order puts
  // "other" last, and "other" holds the large majority of tokens, so the
  // biggest consumer was buried at the bottom of a phone scroll.
  const groups = useMemo(() => {
    const m = new Map<string, Row[]>();
    for (const a of visible) {
      const list = m.get(a.department) ?? [];
      list.push(a);
      m.set(a.department, list);
    }
    return [...m.entries()].sort((a, b) => {
      const ta = a[1].reduce((n, r) => n + total(r), 0);
      const tb = b[1].reduce((n, r) => n + total(r), 0);
      return tb - ta || a[0].localeCompare(b[0]);
    });
  }, [visible]);

  if (!data && thrown) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, padding: 16, justifyContent: "center", gap: 12 }}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: "700" }}>Telemetry unavailable</Text>
        <Text style={{ color: t.muted, fontSize: SECONDARY }}>{thrown}</Text>
        <TouchableOpacity onPress={fetchAgents} style={{ alignSelf: "flex-start", backgroundColor: t.text, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 6 }}>
          <Text style={{ color: t.onBg, fontSize: SECONDARY, fontWeight: "700" }}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const verdictColor = attentionRows.length > 0 ? (attentionRows[0].attention === "permission" ? AMBER : RED) : degraded ? AMBER : GREEN;
  const verdictTitle =
    attentionRows.length > 0
      ? `${attentionRows.length} need${attentionRows.length === 1 ? "s" : ""} attention`
      : degraded
        ? (agents.length === 0 ? "No snapshot recorded" : "Showing last good snapshot")
        : "Nothing needs you";
  const verdictSub =
    attentionRows.length > 0
      ? `${attentionRows[0].title.slice(0, 36)} · ${attentionRows[0].attention}`
      : degraded
        ? `${serverError ?? thrown ?? "daemon unreachable"}`
        : `${running} running · ${peak === null ? "no context data" : `peak context ${peak}%`}`;

  return (
    <View style={{ flex: 1, backgroundColor: t.bg, padding: compact ? 10 : 14, gap: 14 }}>
      {/* Zone A — the verdict. Answers "is anything wrong" in under two seconds. */}
      <View style={{ flexDirection: "row", backgroundColor: t.surface, borderRadius: 10, borderWidth: 1, borderColor: t.border, overflow: "hidden" }}>
        <View style={{ width: 3, backgroundColor: verdictColor }} />
        <View style={{ flex: 1, paddingVertical: 11, paddingHorizontal: 12, gap: 3 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={{ color: verdictColor, fontSize: PRIMARY, fontWeight: "700" }} numberOfLines={1}>
              {verdictTitle}
            </Text>
            {age ? <Text style={{ color: t.muted, fontSize: SECONDARY }}>{age}</Text> : null}
          </View>
          <Text style={{ color: t.muted, fontSize: SECONDARY }} numberOfLines={1}>
            {verdictSub}
          </Text>
        </View>
      </View>

      {/* Zone B — fleet numerals. The hero is the true total (in+cached+out);
          `inputTokens` alone is only the uncached slice and understates by ~16x. */}
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 16 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: t.text, fontSize: HERO, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
            {fleetTotal > 0 ? formatTokens(fleetTotal) : "—"}
          </Text>
          <Text style={{ color: t.muted, fontSize: SECONDARY, fontWeight: "600" }}>FLEET TOKENS</Text>
        </View>
        <View style={{ gap: 2, alignItems: "flex-end" }}>
          <Text style={{ color: t.text, fontSize: PRIMARY, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
            {ratio === null ? "—" : `${ratio.toFixed(1)}×`}
          </Text>
          <Text style={{ color: t.muted, fontSize: SECONDARY }}>{hit === null ? "cache reuse" : `${hit}% cached`}</Text>
        </View>
      </View>

      {/* Zone C — scope and sort. The attention chip is a real filter. */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <Chip label={`Active ${activeCount}`} on={scope === "active"} onPress={() => setScope("active")} t={t} />
          <Chip label="All" badge={agents.length} on={scope === "all"} onPress={() => setScope("all")} t={t} />
          {attentionRows.length > 0 || scope === "attention" ? (
            <Chip label="⚑" badge={attentionRows.length} on={scope === "attention"} onPress={() => setScope(attentionRows.length > 0 ? "attention" : "active")} t={t} alert={attentionRows.length > 0} />
          ) : null}
        </View>
        <Chip
          label={sort === "load" ? "Biggest ▼" : sort === "context" ? "Context ▼" : "A-Z"}
          on={false}
          onPress={() => setSort(sort === "load" ? "context" : sort === "context" ? "name" : "load")}
          t={t}
        />
      </View>

      {/* Zone D — departments, biggest consumer first */}
      {!data ? (
        <Text style={{ color: t.muted, fontSize: SECONDARY }}>Loading agents…</Text>
      ) : groups.length === 0 ? (
        <Text style={{ color: t.muted, fontSize: SECONDARY }}>
          {scope === "attention" ? "Nothing needs attention." : scope === "active" ? "No active agents." : "No agents reported."}
        </Text>
      ) : (
        groups.map(([group, rows]) => {
          const groupTotal = rows.reduce((n, a) => n + total(a), 0);
          const isCollapsed = collapsed[group] === true;
          return (
            <View key={group} style={{ gap: 2 }}>
              <TouchableOpacity
                onPress={() => setCollapsed((c) => ({ ...c, [group]: !c[group] }))}
                style={{ paddingVertical: 6, flexDirection: "row", alignItems: "center", gap: 6 }}
              >
                <Text style={{ color: t.muted, fontSize: ROW, fontWeight: "700" }}>
                  {isCollapsed ? "▸" : "▾"}
                </Text>
                <Text style={{ color: t.text, fontSize: ROW, fontWeight: "700", flex: 1 }} numberOfLines={1}>
                  {group === PROTOCOL_OTHER ? "Other" : group}
                </Text>
                <Text style={{ color: t.muted, fontSize: SECONDARY }}>
                  {rows.length} · {groupTotal > 0 ? formatTokens(groupTotal) : "—"}
                </Text>
                <Text style={{ color: t.text, fontSize: SECONDARY, fontVariant: ["tabular-nums"] }}>
                  {fleetTotal > 0 ? `${Math.round(share(groupTotal, fleetTotal))}%` : ""}
                </Text>
              </TouchableOpacity>
              {fleetTotal > 0 && groupTotal > 0 ? (
                <View style={{ height: 3, borderRadius: 1.5, backgroundColor: t.surface2, marginBottom: 2 }}>
                  <View style={{ width: `${Math.min(100, share(groupTotal, fleetTotal))}%`, height: 3, borderRadius: 1.5, backgroundColor: t.text }} />
                </View>
              ) : null}

              {!isCollapsed
                ? rows.map((a) => (
                    <AgentRowView
                      key={a.id}
                      agent={a}
                      fleetTotal={fleetTotal}
                      expanded={expanded === a.id}
                      onToggle={() => setExpanded(expanded === a.id ? null : a.id)}
                      t={t}
                    />
                  ))
                : null}
            </View>
          );
        })
      )}

      {/* Zone E — the honest remainder */}
      {unmeasured > 0 && scope !== "attention" ? (
        <Text style={{ color: t.muted, fontSize: SECONDARY }}>
          {unmeasured} of {agents.length} agents have no usage recorded.
        </Text>
      ) : null}

      <Text style={{ color: t.muted, fontSize: SECONDARY }}>
        Context is each agent's own window. Lifetime counters — no rate available. All models on this host are free, so cost is omitted.
      </Text>
    </View>
  );
}

function Chip({
  label,
  badge,
  on,
  onPress,
  t,
  alert,
}: {
  label: string;
  badge?: number;
  on: boolean;
  onPress: () => void;
  t: any;
  alert?: boolean;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 10,
        minHeight: 32,
        justifyContent: "center",
        borderRadius: 6,
        backgroundColor: on ? t.text : "transparent",
        borderWidth: on ? 0 : 1,
        borderColor: alert ? AMBER : t.border,
      }}
    >
      <Text style={{ color: on ? t.onBg : alert ? AMBER : t.muted, fontSize: SECONDARY, fontWeight: "600" }}>
        {label}
      </Text>
      {badge !== undefined ? (
        <Text style={{ color: on ? t.onBg : alert ? AMBER : t.muted, fontSize: SECONDARY, fontVariant: ["tabular-nums"] }}>
          {badge}
        </Text>
      ) : null}
    </TouchableOpacity>
  );
}

function AgentRowView({
  agent,
  fleetTotal,
  expanded,
  onToggle,
  t,
}: {
  agent: Row;
  fleetTotal: number;
  expanded: boolean;
  onToggle: () => void;
  t: any;
}) {
  const ctxColor = PRESET[pctColor(agent.contextPercent)];
  const agentSum = total(agent);
  // One bar, one meaning: this agent's share of all fleet tokens. Context is
  // already stated as text, so encoding it twice is what forced the old
  // dimmed-bar ambiguity.
  const barPct = agent.hasUsage ? share(agentSum, fleetTotal) : 0;

  return (
    <View style={{ paddingVertical: 4, gap: 2 }}>
      <TouchableOpacity onPress={onToggle} style={{ gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ color: t.text, fontSize: ROW, fontWeight: "600", flex: 1 }} numberOfLines={1}>
            {agent.title}
          </Text>
          {needsAction(agent) ? <Text style={{ color: AMBER, fontSize: SECONDARY }}>⚑</Text> : null}
          {/* Tokens are the loud number: this tab exists to measure usage. */}
          <Text style={{ color: agent.hasUsage ? t.text : t.muted, fontSize: PRIMARY, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
            {tokenLabel(agentSum, agent.hasUsage)}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ color: t.muted, fontSize: SECONDARY, flex: 1 }} numberOfLines={1}>
            {/* Status is spelled out; the old status dot duplicated it. */}
            {[agent.status, agent.provider].filter(Boolean).join(" · ")}
          </Text>
          <Text style={{ color: ctxColor, fontSize: SECONDARY, fontVariant: ["tabular-nums"] }}>
            {agent.contextPercent === null ? "" : `ctx ${agent.contextPercent}%`}
          </Text>
        </View>
      </TouchableOpacity>

      {agent.hasUsage ? (
        <View style={{ height: 3, borderRadius: 1.5, backgroundColor: t.surface2 }}>
          <View style={{ width: `${barPct}%`, height: 3, borderRadius: 1.5, backgroundColor: t.muted }} />
        </View>
      ) : (
        <View style={{ height: 1, backgroundColor: t.border }} />
      )}

      {expanded ? (
        <View style={{ backgroundColor: t.surface2, borderRadius: 8, padding: 9, gap: 2, marginTop: 4 }}>
          {agent.hasUsage ? (
            <>
              <Detail k="uncached in" v={formatTokens(agent.inputTokens)} t={t} />
              <Detail k="from cache" v={formatTokens(agent.cachedInputTokens)} t={t} />
              <Detail k="output" v={formatTokens(agent.outputTokens)} t={t} />
              <Detail k="context" v={`${formatTokens(agent.contextUsed)} of ${formatTokens(agent.contextMax)}`} t={t} />
              <Detail k="share of fleet" v={fleetTotal > 0 ? `${share(agentSum, fleetTotal).toFixed(1)}%` : "—"} t={t} />
            </>
          ) : (
            // Zeros here would read as "this agent spent nothing" when in fact
            // no usage was ever recorded.
            <Detail k="usage" v="no data recorded" t={t} />
          )}
          <Detail k="department" v={agent.department} t={t} />
          <Detail k="workspace" v={agent.workspaceName || "—"} t={t} />
          <Detail k="cost" v={agent.totalCostUsd > 0 ? formatCost(agent.totalCostUsd) : "$0.00 · free tier"} t={t} />
        </View>
      ) : null}
    </View>
  );
}

function Detail({ k, v, t }: { k: string; v: string; t: any }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
      <Text style={{ color: t.muted, fontSize: SECONDARY }}>{k}</Text>
      <Text style={{ color: t.text, fontSize: SECONDARY, fontVariant: ["tabular-nums"] }}>{v}</Text>
    </View>
  );
}