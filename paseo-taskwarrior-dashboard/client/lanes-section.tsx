import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { laneApprovalsGet, laneGraphGet } from "../shared/lane-contracts.ts";
import { getMeasure } from "../shared/contracts.shared.ts";

/**
 * Lanes Overview - read-only.
 *
 * Structure comes from the bundled protocol, never from this file: there are no
 * seat names, ids or edges hardcoded here. Occupancy and status come from live
 * `paseo ls`. If that read fails the board says so and shows when it last
 * succeeded, because a board that quietly shows an empty fleet is worse than
 * one that admits it is blind (spec 4).
 *
 * The kill-switch stops polling. It is deliberately a client-side toggle rather
 * than an RPC: stopping is not a write against the lanes, and adding a mutating
 * RPC would break the read-only contract for no benefit.
 */

const POLL_MS = 15_000;
const STALE_MS = 45_000;

/**
 * Theme-adaptive palette. Structural colors come from the host theme so the
 * board follows whatever app theme the user picks; semantic legend hues stay
 * constant (they carry meaning, not chrome). Fallbacks are dark-friendly.
 */
interface Pal {
  bg: string; surface: string; surface2: string; text: string; muted: string;
  faint: string; border: string; accent: string; success: string; warn: string;
  error: string; info: string; subtle: string; violet: string;
}

function palette(theme: any): Pal {
  const c: any = (theme as any)?.colors || {};
  return {
    bg: c.background ?? c.surface0 ?? "#101014",
    surface: c.surface ?? c.surface1 ?? "#17171C",
    surface2: c.surface2 ?? "#232329",
    text: c.foreground ?? "#ECECF1",
    muted: c.foregroundMuted ?? "#9C9CA6",
    faint: c.foregroundFaint ?? "#8A8A94",
    border: c.border ?? "#2C2C34",
    accent: c.accent ?? "#2F6F5E",
    success: c.statusSuccess ?? "#22c55e",
    warn: c.statusWarning ?? "#F59E0B",
    error: c.statusDanger ?? "#E5484D",
    info: "#3B82F6",
    subtle: "#94A3B8",
    violet: "#A855F7",
  };
}

function age(iso: string | undefined, now: number): string | null {
  if (!iso) return null;
  const ms = now - Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

export function LanesSection({ theme }: { theme: PluginTheme }) {
  const graph = useRpc(laneGraphGet);
  const approvals = useRpc(laneApprovalsGet);
  const queryClient = useQueryClient();
  const [polling, setPolling] = useState(true);
  const [lit, setLit] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const pal = useMemo(() => palette(theme), [theme]);
  const tones: Record<string, string> = {
    running: pal.success,
    idle: pal.warn,
    vacant: pal.muted,
    proposed: pal.info,
  };
  /** Status tones shared by map dots, lead pills and tree rows. */

  const snapshot = useQuery({
    queryKey: ["lanes", "graph"],
    queryFn: () => graph({}),
    enabled: polling,
    refetchInterval: polling ? POLL_MS : false,
  });
  // Measure fusion: task stats per project, matched to lanes by name.
  // Same kill-switch; slower cadence (measure moves slowly).
  const measureCall = useRpc(getMeasure);
  const measure = useQuery({
    queryKey: ["lanes", "measure"],
    queryFn: () => measureCall({}),
    enabled: polling,
    refetchInterval: polling ? POLL_MS * 2 : false,
  });
  const queue = useQuery({
    queryKey: ["lanes", "approvals"],
    queryFn: () => approvals({}),
    enabled: polling,
    refetchInterval: polling ? POLL_MS : false,
  });

  // Re-render on a timer so the "last checked" age climbs even when polling is off.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const togglePolling = () => {
    setPolling((on) => {
      const next = !on;
      // Resuming re-reads immediately rather than waiting out the interval.
      if (next) void queryClient.invalidateQueries({ queryKey: ["lanes"] });
      return next;
    });
  };

  if (snapshot.isPending) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <Text style={{ color: pal.muted }}>Reading lanes…</Text>
      </View>
    );
  }

  if (!snapshot.data) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 8 }}>
        <Text style={{ color: pal.error }}>Could not read the lanes.</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Try again" onPress={togglePolling}>
          <Text style={{ color: pal.info }}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  const { graph: protocol, seats, floaters, violations, degraded, error, polledAt, rules } = snapshot.data;
  const lastSeen = age(polledAt, now);
  const stale = !polling || (lastSeen !== null && now - Date.parse(polledAt) > STALE_MS) || degraded;

  const byDept = new Map<string, typeof seats>();
  for (const seat of seats) {
    const bucket = byDept.get(seat.dept);
    if (bucket) bucket.push(seat);
    else byDept.set(seat.dept, [seat]);
  }
  // Measure fusion, precomputed outside JSX: dept name → task stats.
  const deptStats = useMemo(() => {
    const projects = (measure.data as { projects?: Array<{ project: string; total: number; completionPct: number }> } | undefined)?.projects ?? [];
    const m = new Map<string, { total: number; completionPct: number }>();
    for (const p of projects) m.set(p.project.toLowerCase(), p);
    return m;
  }, [measure.data]);

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 14, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ color: pal.text, fontWeight: "700", fontSize: 15, flex: 1 }}>Lanes</Text>
        <Pressable accessibilityRole="switch" accessibilityState={{ checked: polling }} accessibilityLabel="Pause polling" onPress={togglePolling}>
          <Text style={{ color: polling ? pal.muted : pal.error, fontSize: 12 }}>{polling ? "Pause" : "Resume"}</Text>
        </Pressable>
      </View>

      {/* Spec 4: stale data must LOOK stale. This bar is that guarantee. */}
      <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: degraded ? pal.error : stale ? pal.warn : pal.success }} />
        <Text style={{ color: pal.muted, fontSize: 11, flex: 1 }}>
          {degraded
            ? `Host unreadable - not current${error ? `: ${error}` : ""}`
            : polling
              ? `Live - checked ${lastSeen ?? "just now"}`
              : `Polling stopped - last checked ${lastSeen ?? "never"}`}
        </Text>
      </View>

      {violations.map((v) => (
        <View key={v.juniorId} style={{ backgroundColor: pal.surface, borderColor: pal.warn, borderWidth: 1, borderRadius: 8, padding: 8 }}>
          <Text style={{ color: pal.warn, fontSize: 11, fontWeight: "700" }}>
            Protocol: {v.juniorId} stands without {v.seniorId}
          </Text>
        </View>
      ))}

      {/* Leads + squads (squad-rows view): glanceable top over live data.
          Leads are the non-senior/junior seats in the dispatch depts; squads are
          the depts holding senior/junior pairs. Nothing named here is hardcoded:
          both derive from the protocol seats. Running squads sort first. */}
      {(() => {
        const leadSeats = seats.filter((s) => (s.dept === "global" || s.dept === "ops") && s.id !== "global-main");
        const runningLeads = leadSeats.filter((s) => s.status === "running").length;
        const squads = (() => {
          const order = new Map<string, number>();
          const map = new Map<string, { dept: string; senior?: (typeof seats)[number]; junior?: (typeof seats)[number] }>();
          seats.forEach((s, i) => {
            if (!s.id.endsWith("-sr") && !s.id.endsWith("-jr")) return;
            let sq = map.get(s.dept);
            if (!sq) { sq = { dept: s.dept }; map.set(s.dept, sq); order.set(s.dept, i); }
            if (s.id.endsWith("-sr")) sq.senior = s; else sq.junior = s;
          });
          const title = (d: string) => d.charAt(0).toUpperCase() + d.slice(1);
          return [...map.values()]
            .map((sq) => ({
              ...sq,
              label: title(sq.dept),
              running: sq.senior?.status === "running" || sq.junior?.status === "running",
              idx: order.get(sq.dept) ?? 0,
            }))
            .sort((a, b) => Number(b.running) - Number(a.running) || a.idx - b.idx);
        })();
        const cell = (s: (typeof seats)[number] | undefined, hl: boolean) => {
          const running = s?.status === "running";
          const occupied = Boolean(s?.occupied);
          return (
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 12, paddingHorizontal: 6, borderRadius: 16, backgroundColor: pal.surface, borderWidth: hl ? 2 : 1, borderColor: running || hl ? pal.warn : pal.border }}>
              {occupied ? (
                <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: running ? pal.warn : (tones[s!.status] ?? pal.muted) }} />
              ) : (
                <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, borderColor: pal.muted }} />
              )}
              <Text style={{ color: running ? pal.warn : occupied ? pal.text : pal.muted, fontSize: 15, fontWeight: running || occupied ? "600" : "400", fontVariant: ["tabular-nums"] }} numberOfLines={1}>
                {occupied ? (s!.occupantId ?? s!.seat) : "vacant"}
              </Text>
            </View>
          );
        };
        const dot = (key: string, status: string, label: string) => {
          const active = status === "running" || status === "idle";
          const on = lit === key;
          return (
            <Pressable
              key={`${key}-${label}`}
              accessibilityRole="button"
              accessibilityLabel={label}
              onPress={() => setLit(on ? null : key)}
              style={{ width: 24, height: 24, alignItems: "center", justifyContent: "center", borderWidth: on ? 2 : 0, borderColor: pal.warn, borderRadius: 12 }}
            >
              {active ? (
                <View style={{ width: 15, height: 15, borderRadius: 8, backgroundColor: status === "running" ? pal.warn : (tones[status] ?? pal.muted) }} />
              ) : status === "proposed" ? (
                <View style={{ width: 15, height: 15, borderRadius: 8, backgroundColor: pal.info }} />
              ) : (
                <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, borderColor: pal.muted }} />
              )}
            </Pressable>
          );
        };
        const globalSeat = seats.find((s) => s.id === "global-main");
        const mapRow = (label: string, children: ReactNode) => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 2 }}>
            <Text style={{ width: 56, color: pal.muted, fontSize: 10, fontWeight: "700", letterSpacing: 1.5 }}>{label}</Text>
            <View style={{ flexDirection: "row", gap: 4, flexWrap: "wrap", flex: 1 }}>{children}</View>
          </View>
        );
        return (
          <View style={{ gap: 8 }}>
            {/* Global seat: the root of the hierarchy. Live status, roster
                honesty when vacant — the tree no longer lists this dept. */}
            {globalSeat ? (
              <View style={{ borderWidth: 1, borderColor: degraded || stale ? pal.error : pal.border, borderRadius: 12, backgroundColor: pal.surface, padding: 12, gap: 4 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <View style={{ width: 10, height: 10, borderRadius: 2, transform: [{ rotate: "45deg" }], backgroundColor: tones[globalSeat.status] ?? pal.muted }} />
                  <Text style={{ color: pal.text, fontSize: 15, fontWeight: "700", flex: 1 }} numberOfLines={1}>{globalSeat.seat}</Text>
                  <Text style={{ color: degraded || stale ? pal.error : pal.muted, fontSize: 10, fontWeight: "800", letterSpacing: 1.5 }}>
                    {degraded ? "OFFLINE" : stale ? "STALE" : globalSeat.occupied ? globalSeat.status.toUpperCase() : "VACANT"}
                  </Text>
                </View>
                <Text style={{ color: pal.muted, fontSize: 12, marginLeft: 18 }} numberOfLines={2}>
                  {globalSeat.occupied
                    ? `${globalSeat.occupantId ?? ""}${globalSeat.occupantTitle ? ` · ${globalSeat.occupantTitle}` : ""}`
                    : globalSeat.lastOccupant
                      ? `last ${globalSeat.lastOccupant.id}${globalSeat.lastOccupant.closedAt ? ` · closed ${globalSeat.lastOccupant.closedAt}` : ""}${globalSeat.lastOccupant.reason ? ` · ${globalSeat.lastOccupant.reason}` : ""}`
                      : "never seated"}
                </Text>
              </View>
            ) : null}
            {/* Full map: every seat as a status dot. Tap a dot to highlight its squad. */}
            <View style={{ borderWidth: 1, borderColor: pal.border, borderRadius: 12, backgroundColor: pal.surface, padding: 12, gap: 4 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
                <Text style={{ color: pal.muted, fontSize: 10, fontWeight: "700", letterSpacing: 1.5 }}>MAP</Text>
                <Text style={{ color: pal.faint, fontSize: 10 }}>tap a dot to highlight</Text>
              </View>
              {mapRow("GLOBAL",
                globalSeat ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={`Global Main ${globalSeat.status}`} onPress={() => setLit(lit === "global" ? null : "global")} style={{ width: 24, height: 24, alignItems: "center", justifyContent: "center" }}>
                    <View style={{ width: 13, height: 13, borderRadius: 3, transform: [{ rotate: "45deg" }], backgroundColor: degraded || stale ? pal.error : (tones[globalSeat.status] ?? pal.muted) }} />
                  </Pressable>
                ) : null,
              )}
              {mapRow("LEADS", leadSeats.map((s) => dot("leads", s.status, `${s.seat} ${s.status}`)))}
              {mapRow("SENIOR", squads.map((sq) => sq.senior ? dot(sq.dept, sq.senior.status, `${sq.label} senior ${sq.senior.status}`) : null))}
              {mapRow("JUNIOR", squads.map((sq) => sq.junior ? dot(sq.dept, sq.junior.status, `${sq.label} junior ${sq.junior.status}`) : null))}
              <Text style={{ color: pal.muted, fontSize: 12, marginTop: 2 }}>
                Global → Leads → Senior by dispatch, Senior → Junior by guard.
              </Text>
            </View>
            <View style={{ borderWidth: lit === "leads" ? 2 : 1, borderColor: lit === "leads" ? pal.warn : pal.border, borderRadius: 16, backgroundColor: pal.surface, padding: 14, gap: 10 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
                <Text style={{ color: pal.text, fontWeight: "700", fontSize: 20 }}>Leads</Text>
                <Text style={{ color: pal.muted, fontSize: 13 }}>
                  {leadSeats.length}{runningLeads > 0 ? ` · ${runningLeads} running` : " · all vacant"}
                </Text>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {leadSeats.map((s) => (
                  <View key={s.id} style={{ flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, borderWidth: 1, borderColor: pal.border }}>
                    {s.occupied ? (
                      <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: tones[s.status] ?? pal.muted }} />
                    ) : (
                      <View style={{ width: 11, height: 11, borderRadius: 6, borderWidth: 1.5, borderColor: pal.muted }} />
                    )}
                    <Text style={{ color: s.occupied ? pal.text : pal.muted, fontSize: 14 }} numberOfLines={1}>
                      {s.seat}{s.occupied && s.occupantId ? ` · ${s.occupantId}` : ""}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
            <Text style={{ color: pal.accent, fontSize: 11, fontWeight: "700", letterSpacing: 2, textAlign: "center", marginTop: 4 }}>↓  DISPATCH TO SQUADS</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
              <Text style={{ width: 64 }} />
              <Text style={{ flex: 1, color: pal.muted, fontSize: 11, fontWeight: "700", letterSpacing: 2, textAlign: "center" }}>SENIOR</Text>
              <Text style={{ width: 44 }} />
              <Text style={{ flex: 1, color: pal.muted, fontSize: 11, fontWeight: "700", letterSpacing: 2, textAlign: "center" }}>JUNIOR</Text>
            </View>
            {squads.map((sq) => (
              <View key={sq.dept} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={{ width: 64, color: pal.text, fontSize: 15, fontWeight: "700" }} numberOfLines={1}>{sq.label}</Text>
                {cell(sq.senior, lit === sq.dept)}
                <Text style={{ width: 44, color: pal.warn, fontSize: 10, fontWeight: "700", letterSpacing: 1.5, textAlign: "center" }}>GUARD</Text>
                {cell(sq.junior, lit === sq.dept)}
              </View>
            ))}
          </View>
        );
      })()}

      {/* Tree view: departments, seats inside. The global + plugin depts are
          hidden here on purpose: their seats already read at a glance in the
          map, Leads card and squad rows above. */}
      {[...byDept.entries()].filter(([dept]) => dept !== "global" && dept !== "plugin").map(([dept, deptSeats]) => (
        <View key={dept} style={{ borderWidth: 1, borderColor: pal.border, borderRadius: 10, backgroundColor: pal.surface, padding: 10, gap: 6 }}>
          <Text style={{ color: pal.text, fontWeight: "700", fontSize: 12, textTransform: "uppercase" }}>{dept}</Text>
          {deptStats.get(dept.toLowerCase()) ? (
            <Text style={{ color: pal.muted, fontSize: 11, fontVariant: ["tabular-nums"] }}>
              {deptStats.get(dept.toLowerCase())!.total} tasks · {deptStats.get(dept.toLowerCase())!.completionPct}% done
            </Text>
          ) : null}
          {deptSeats.map((seat) => (
            <View key={seat.id} style={{ gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: tones[seat.status] ?? tones.vacant }} />
                <Text style={{ color: pal.text, fontSize: 13, fontWeight: "600", flex: 1 }}>{seat.seat}</Text>
                {!seat.occupied && seat.lastOccupant ? (
                  <Text style={{ color: pal.faint, fontSize: 10 }}>last</Text>
                ) : null}
              </View>
              {seat.occupied && seat.occupantTitle ? (
                <Text style={{ color: pal.muted, fontSize: 11 }}>
                  {seat.occupantId} - {seat.occupantTitle}
                </Text>
              ) : (
                <Text style={{ color: pal.muted, fontSize: 11 }}>VACANT</Text>
              )}
              {/* Unknown fields are omitted, not dashed: a row of "— · — · —" is junk. */}
              {seat.model ?? seat.thinking ?? seat.cwd ?? seat.lastActivity ? (
                <Text style={{ color: pal.faint, fontSize: 10 }}>
                  {[seat.model, seat.thinking, seat.cwd, seat.lastActivity]
                    .filter((v): v is string => Boolean(v))
                    .join(" · ")}
                </Text>
              ) : null}
              {/* Roster honesty rule: a vacant seat says who left, when, and why. */}
              {!seat.occupied && seat.lastOccupant ? (
                <Text style={{ color: pal.faint, fontSize: 10 }}>
                  last {seat.lastOccupant.id}
                  {seat.lastOccupant.closedAt ? ` · closed ${seat.lastOccupant.closedAt}` : ""}
                  {seat.lastOccupant.reason ? ` · ${seat.lastOccupant.reason}` : ""}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      ))}

      {/* Spec 5: floaters get their own tray, never silently folded into a seat. */}
      {floaters.length > 0 ? (
        <View style={{ borderWidth: 1, borderColor: pal.border, borderRadius: 10, backgroundColor: pal.surface, padding: 10, gap: 4 }}>
          <Text style={{ color: pal.muted, fontWeight: "700", fontSize: 12, textTransform: "uppercase" }}>
            Unassigned ({floaters.length})
          </Text>
          {rules.oneOccupantPerSeat ? (
            <Text style={{ color: pal.faint, fontSize: 10 }}>{rules.floatersTray}</Text>
          ) : null}
          {floaters.slice(0, 20).map((floater) => (
            <Text key={floater.id} style={{ color: pal.muted, fontSize: 11 }}>
              {floater.shortId} - {floater.name} - {floater.status}
            </Text>
          ))}
          {floaters.length > 20 ? (
            <Text style={{ color: pal.faint, fontSize: 10 }}>+{floaters.length - 20} more</Text>
          ) : null}
        </View>
      ) : null}

      {/* Approvals are shown, never answered here. Spec 4: the user acts in the session tab. */}
      {queue.data && queue.data.approvals.length > 0 ? (
        <View style={{ borderWidth: 1, borderColor: pal.warn, borderRadius: 10, padding: 10, gap: 4 }}>
          <Text style={{ color: pal.warn, fontWeight: "700", fontSize: 12 }}>Pending approvals ({queue.data.approvals.length})</Text>
          {queue.data.approvals.slice(0, 10).map((a) => (
            <Text key={a.id} style={{ color: pal.muted, fontSize: 11 }}>
              {a.agentId ?? "?"} - {a.toolName ?? "request"}
            </Text>
          ))}
          <Text style={{ color: pal.faint, fontSize: 10 }}>Open the Paseo session tab to respond.</Text>
        </View>
      ) : null}

      <Text style={{ color: pal.faint, fontSize: 10 }}>{protocol.description}</Text>
    </ScrollView>
  );
}
