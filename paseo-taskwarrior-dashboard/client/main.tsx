import type { PluginSurfaceProps, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { useRpc } from "@getpaseo/plugin/client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Easing,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import {
  listTasks,
  getBoard,
  doneTask,
  addTask,
  updateTask,
  getStats,
  getDashboard,
  getOpenPorts,
  getNetworkStats,
  getSystemHealth,
  getMeasure,
  type Task,
  type FilterParams,
} from "../shared/contracts.shared";
import { InboxSurface } from "./inbox/inbox-surface.tsx";
import { AgentsView } from "./agents-view.tsx";
import { LanesSection } from "./lanes-section.tsx";
import { onDashboardTabRequest, takeDashboardTab } from "./inbox/dashboard-tab.ts";

// Sayr-clean palette — light, warm paper; theme.colors take precedence when present
// (shared module: client/theme.ts — SAYR + appTheme live there)
import { SAYR, appTheme } from "./theme.ts";

function fmtDate(s?: string): string {
  if (!s) return "";
  if (s.length >= 8 && s.includes("T")) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return s.slice(0, 10);
}

// Map add-form due quick pick → local YYYY-MM-DD for the server
function dueDateForPick(pick: "today" | "tomorrow" | "week"): string {
  const d = new Date();
  if (pick === "tomorrow") d.setDate(d.getDate() + 1);
  if (pick === "week") d.setDate(d.getDate() + 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Validate a manually typed YYYY-MM-DD date (real calendar date)
function isValidDateStr(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
}

function priorityDot(p?: string): string {
  if (p === "H") return SAYR.priH;
  if (p === "M") return SAYR.priM;
  if (p === "L") return SAYR.priL;
  return SAYR.priNone;
}

function urgencyLabel(u?: number): string {
  if (u === undefined) return "";
  return u.toFixed(1);
}

// ── Shared date utilities (module scope — no per-render allocation) ──
function startOfWeek(d: Date): Date {
  const r = new Date(d);
  r.setDate(r.getDate() - r.getDay());
  r.setHours(0, 0, 0, 0);
  return r;
}
function fmtWeek(d: Date): string {
  return `${d.toLocaleString("en", { month: "short" })} ${d.getDate()}`;
}
function parseTaskDate(s?: string): Date | null {
  if (!s) return null;
  if (s.length >= 8 && s.includes("T")) {
    return new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));
  }
  if (s.length >= 10) return new Date(s.slice(0, 10));
  return null;
}
function daysBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

// Due date utilities — Taskwarrior uses e.g. 20260903T090000Z; ISO uses 2026-09-03.
// We normalize to a comparable YYYYMMDD string key.
function dueDateKey(s?: string): string | null {
  if (!s) return null;
  if (s.length >= 10) return s.slice(0, 10).replace(/-/g, "");
  return s.replace(/-/g, "").slice(0, 8);
}

// Human due label — ADHD/mobile: one glanceable pill, hidden when far out.
// Returns null when no pill should show in collapsed state (no due or >7d out).
function humanDue(s?: string): { label: string; tone: "overdue" | "today" | "week" } | null {
  const k = dueDateKey(s);
  if (!k) return null;
  const todayK = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  if (k < todayK) {
    const dd = parseTaskDate(s);
    const now = new Date();
    const diff = dd ? daysBetween(dd, now) : 1;
    return { label: diff > 1 ? `OVERDUE ${diff}d` : "OVERDUE", tone: "overdue" };
  }
  if (k === todayK) return { label: "Today", tone: "today" };
  const dd = parseTaskDate(s);
  if (!dd) return null;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const diffDays = Math.round((dd.getTime() - now.getTime()) / 86400000);
  if (diffDays === 1) return { label: "Tomorrow", tone: "week" };
  if (diffDays >= 2 && diffDays <= 7)
    return { label: dd.toLocaleString("en", { weekday: "short" }), tone: "week" };
  return null;
}

// Bucket a due date into overdue / today / week / none for client-side filtering.
function dueBucket(s?: string): "overdue" | "today" | "week" | null {
  const k = dueDateKey(s);
  if (!k) return null;
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  if (k < today) return "overdue";
  if (k === today) return "today";
  const weekOut = new Date(Date.now() + 7 * 86400000);
  const weekKey = weekOut.toISOString().slice(0, 10).replace(/-/g, "");
  if (k <= weekKey) return "week";
  return "none" as any;
}

// Kanban mapping — client-side only, no data changes.
// pending -> Todo, waiting -> Backlog. In Progress = pending carrying an
// active-ish tag; Done = completed/deleted (from filter "all").
const ACTIVE_TAGS = new Set(["active", "inprogress", "in-progress", "wip", "doing", "started"]);

function kanbanKey(tk: Task): "backlog" | "todo" | "inprogress" | "done" {
  const st = (tk.status || "pending").toLowerCase();
  if (st === "waiting") return "backlog";
  if (st === "completed" || st === "deleted") return "done";
  const tags = (tk.tags || []).map((x) => x.toLowerCase());
  if (tags.some((x) => ACTIVE_TAGS.has(x))) return "inprogress";
  return "todo";
}

const KANBAN_COLS = [
  { key: "backlog", title: "Backlog" },
  { key: "todo", title: "Todo" },
  { key: "inprogress", title: "In Progress" },
  { key: "done", title: "Done" },
] as const;

type KanbanKey = (typeof KANBAN_COLS)[number]["key"];
type ViewMode = "board" | "list" | "graph" | "measure" | "inbox";

function TaskDetail({
  task,
  onClose,
  onDone,
  onUpdate,
  doing,
  updating,
  theme,
  t,
  S,
}: {
  task: Task;
  onClose: () => void;
  onDone: (uuid: string) => void;
  onUpdate: (uuid: string, patch: { description?: string; project?: string; priority?: "H" | "M" | "L" | null; due?: string; adminToken?: string }) => Promise<boolean>;
  doing: boolean;
  updating: boolean;
  theme: any;
  t: any;
  S: any;
}) {
  const c: any = (theme as any).colors || {};
  const surface = c.surface ?? c.surface1 ?? SAYR.surface;
  const border = c.border ?? SAYR.border;
  const [editing, setEditing] = useState(false);
  const [editDesc, setEditDesc] = useState(task.description);
  const [editProject, setEditProject] = useState(task.project || "");
  const [editPriority, setEditPriority] = useState<"H" | "M" | "L" | "">((task.priority as any) || "");
  const [editDue, setEditDue] = useState(task.due ? fmtDate(task.due) : "");
  const [editToken, setEditToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  // Lightweight enter animation: opacity + scale only (compositor, native driver, 150-180ms)
  const anim = useRef(new Animated.Value(0)).current;
  const isCompact = !!(S?.compact);
  useEffect(() => {
    Animated.timing(anim, { toValue: 1, duration: isCompact ? 150 : 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, []);
  useEffect(() => {
    setEditDesc(task.description);
    setEditProject(task.project || "");
    setEditPriority((task.priority as any) || "");
    setEditDue(task.due ? fmtDate(task.due) : "");
    setEditToken("");
    setShowToken(false);
    setSaveErr(null);
    setEditing(false);
  }, [task.uuid, task.description, task.project, task.priority, task.due]);

  const clearToken = useCallback(() => { setEditToken(""); setShowToken(false); }, []);
  const handleClose = useCallback(() => { clearToken(); onClose(); }, [clearToken, onClose]);

  const handleSave = async () => {
    const patch: any = {};
    if (editDesc.trim() !== task.description) patch.description = editDesc.trim();
    if (editProject.trim() !== (task.project || "")) patch.project = editProject.trim();
    const curPri = task.priority || null;
    const newPri = editPriority || null;
    if (newPri !== curPri) patch.priority = newPri;
    const curDue = task.due ? fmtDate(task.due) : "";
    if (editDue.trim() !== curDue) patch.due = editDue.trim();
    if (editToken.trim()) patch.adminToken = editToken.trim().slice(0, 256);
    if (Object.keys(patch).length === 0 || (Object.keys(patch).length === 1 && patch.adminToken)) { setEditing(false); clearToken(); return; }
    setSaveErr(null);
    const ok = await onUpdate(task.uuid, patch);
    // Never keep token in memory — clear on both paths (security + hygiene)
    clearToken();
    if (ok) setEditing(false);
    else setSaveErr("Save failed - if 2nd edit, admin token required");
  };

  return (
    <View
      style={{
        position: "absolute",
        top: 0, left: 0, right: 0, bottom: 0,
        backgroundColor: "rgba(0,0,0,0.35)",
        justifyContent: "center",
        alignItems: "center",
        padding: 16,
        zIndex: 50,
      }}
    >
      <TouchableOpacity style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} onPress={handleClose} activeOpacity={1} />
      <Animated.View style={{ backgroundColor: surface, borderRadius: 12, padding: 16, gap: 10, width: "100%", maxWidth: 480, borderWidth: 1, borderColor: border, maxHeight: "85%", opacity: anim, transform: [{ scale: isCompact ? 1 : anim.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: priorityDot(editing ? (editPriority || undefined) as any : task.priority) }} />
            <Text style={{ color: t.text, fontSize: 12, fontWeight: "700" }}>Task #{task.id}</Text>
            {!editing && task.project ? <Text style={{ color: t.muted, fontSize: 11 }}>· {task.project}</Text> : null}
          </View>
          <TouchableOpacity onPress={handleClose} hitSlop={8} style={{ padding: 4 }}><Icon name="X" size={16} color={t.muted} /></TouchableOpacity>
        </View>
        <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ gap: 8 }}>
          {editing ? (
            <>
              <Text style={{ color: t.muted, fontSize: 11, fontWeight: "600" }}>Description</Text>
              <TextInput value={editDesc} onChangeText={setEditDesc} placeholder="Description" placeholderTextColor={t.muted} style={{ backgroundColor: t.surface2, borderWidth: 1, borderColor: border, color: t.text, borderRadius: 8, paddingHorizontal: 10, minHeight: 40, fontSize: 13 }} multiline />
              <Text style={{ color: t.muted, fontSize: 11, fontWeight: "600" }}>Project</Text>
              <TextInput value={editProject} onChangeText={setEditProject} placeholder="project (empty to clear)" placeholderTextColor={t.muted} style={{ backgroundColor: t.surface2, borderWidth: 1, borderColor: border, color: t.text, borderRadius: 8, paddingHorizontal: 10, minHeight: 36, fontSize: 13 }} />
              <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
                <Text style={{ color: t.muted, fontSize: 11, fontWeight: "600" }}>Priority:</Text>
                {(["H","M","L",""] as const).map((p) => (
                  <TouchableOpacity key={p || "none"} onPress={() => setEditPriority(p as any)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: editPriority===p ? t.text : t.surface2, borderWidth: 1, borderColor: border }}>
                    <Text style={{ color: editPriority===p ? t.bg : t.muted, fontSize: 11, fontWeight: "600" }}>{p || "—"}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={{ color: t.muted, fontSize: 11, fontWeight: "600" }}>Due (YYYY-MM-DD or empty to clear)</Text>
              <TextInput value={editDue} onChangeText={setEditDue} placeholder="2026-09-20" placeholderTextColor={t.muted} style={{ backgroundColor: t.surface2, borderWidth: 1, borderColor: border, color: t.text, borderRadius: 8, paddingHorizontal: 10, minHeight: 36, fontSize: 13 }} />
              <Text style={{ color: t.muted, fontSize: 11, fontWeight: "600" }}>Admin token (only needed after 1st edit)</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <TextInput value={editToken} onChangeText={(v) => { setEditToken(v); if (saveErr) setSaveErr(null); }} placeholder="admin token" placeholderTextColor={t.muted} secureTextEntry={!showToken} autoCapitalize="none" autoCorrect={false} autoComplete="off" accessibilityLabel="Admin token" style={{ flex: 1, backgroundColor: t.surface2, borderWidth: 1, borderColor: border, color: t.text, borderRadius: 8, paddingHorizontal: 10, minHeight: 36, fontSize: 13 }} />
                <TouchableOpacity onPress={() => setShowToken((s) => !s)} hitSlop={8} accessibilityRole="button" accessibilityLabel={showToken ? "Hide admin token" : "Show admin token"} style={{ padding: 8, borderRadius: 8, borderWidth: 1, borderColor: border, backgroundColor: t.surface2 }}>
                  <Icon name={showToken ? "EyeOff" : "Eye"} size={16} color={t.muted} />
                </TouchableOpacity>
              </View>
              {saveErr ? <Text accessibilityRole="alert" style={{ color: t.error, fontSize: 11 }}>{saveErr}</Text> : null}
            </>
          ) : (
            <>
              <Text style={{ color: t.text, fontSize: 15, lineHeight: 20 }}>{task.description}</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {task.tags?.map((tag) => <Text key={tag} style={{ color: SAYR.faint, fontSize: 11 }}>#{tag}</Text>)}
                {task.urgency !== undefined ? <Text style={{ color: SAYR.faint, fontSize: 11 }}>· ⧗ {urgencyLabel(task.urgency)}</Text> : null}
              </View>
              <Text style={{ color: t.muted, fontSize: 11 }}>UUID: {task.uuid}</Text>
              <Text style={{ color: t.muted, fontSize: 11 }}>Status: {task.status} · Priority: {task.priority || "—"} · Due: {task.due ? fmtDate(task.due) : "—"}</Text>
              <Text style={{ color: t.muted, fontSize: 11 }}>Entry: {task.entry ? fmtDate(task.entry) : "—"} · Modified: {task.modified ? fmtDate(task.modified) : "—"}</Text>
              {task.annotations?.length ? (
                <View style={{ gap: 6, marginTop: 4 }}>
                  <Text style={{ color: t.text, fontSize: 12, fontWeight: "700" }}>Annotations ({task.annotations.length})</Text>
                  {task.annotations.map((a, i) => (
                    <View key={i} style={{ backgroundColor: t.surface2, borderRadius: 8, padding: 8, borderWidth: 1, borderColor: border }}>
                      <Text style={{ color: t.muted, fontSize: 11 }}>{a.description}</Text>
                      <Text style={{ color: SAYR.faint, fontSize: 10 }}>{fmtDate(a.entry)}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </>
          )}
        </ScrollView>
        <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
          {editing ? (
            <>
              <TouchableOpacity onPress={() => { setEditing(false); clearToken(); }} disabled={updating} style={{ paddingHorizontal: 14, minHeight: 36, borderRadius: 8, backgroundColor: t.surface2, justifyContent: "center", borderWidth: 1, borderColor: border, opacity: updating ? 0.5 : 1 }}>
                <Text style={{ color: t.muted, fontSize: 13 }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleSave} disabled={updating || !editDesc.trim()} style={{ paddingHorizontal: 16, minHeight: 36, borderRadius: 8, backgroundColor: t.text, justifyContent: "center", opacity: updating || !editDesc.trim() ? 0.5 : 1 }}>
                <Text style={{ color: t.bg, fontSize: 13, fontWeight: "700" }}>{updating ? "…" : "Save"}</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <TouchableOpacity onPress={handleClose} style={{ paddingHorizontal: 14, minHeight: 36, borderRadius: 8, backgroundColor: t.surface2, justifyContent: "center", borderWidth: 1, borderColor: border }}>
                <Text style={{ color: t.muted, fontSize: 13 }}>Close</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setEditing(true)} style={{ paddingHorizontal: 14, minHeight: 36, borderRadius: 8, backgroundColor: t.surface2, justifyContent: "center", borderWidth: 1, borderColor: border }}>
                <Text style={{ color: t.muted, fontSize: 13 }}>Edit</Text>
              </TouchableOpacity>
              {kanbanKey(task) !== "done" ? (
                <TouchableOpacity
                  onPress={() => { onDone(task.uuid); handleClose(); }}
                  disabled={doing}
                  style={{ paddingHorizontal: 16, minHeight: 36, borderRadius: 8, backgroundColor: t.text, justifyContent: "center", opacity: doing ? 0.5 : 1 }}
                >
                  <Text style={{ color: t.bg, fontSize: 13, fontWeight: "700" }}>{doing ? "…" : "Mark Done"}</Text>
                </TouchableOpacity>
              ) : null}
            </>
          )}
        </View>
      </Animated.View>
    </View>
  );
}

const TaskCard = React.memo(function TaskCard({
  task,
  onDone,
  onOpen,
  doing,
  compact,
  showPill,
  theme,
}: {
  task: Task;
  onDone: (uuid: string) => void;
  onOpen: (task: Task) => void;
  doing: boolean;
  compact: boolean;
  showPill: "always" | "week" | "never";
  theme: any;
}) {
  const tags = task.tags || [];
  const c: any = theme?.colors || {};
  const surface = c.surface ?? c.surface1 ?? SAYR.surface;
  const surface2 = c.surface2 ?? SAYR.surface2;
  const border = c.border ?? SAYR.border;
  const text = c.foreground ?? SAYR.text;
  const muted = c.foregroundMuted ?? SAYR.muted;
  const faint = SAYR.faint;
  const dot = priorityDot(task.priority);
  const isDone = kanbanKey(task) === "done";
  const dueRaw = humanDue(task.due);
  const due = showPill === "never" ? null : showPill === "always" && task.due && !dueRaw ? { label: fmtDate(task.due), tone: "week" as const } : dueRaw;
  const pillBg = due?.tone === "overdue" ? "#FDECEC" : due?.tone === "today" ? "#FFF4D6" : surface2;
  const pillFg = due?.tone === "overdue" ? "#C81E1E" : due?.tone === "today" ? "#92580A" : muted;
  const pillBorder = due?.tone === "overdue" ? "#F5C2C2" : due?.tone === "today" ? "#F0D998" : border;

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={() => onOpen(task)}
      style={{
        backgroundColor: surface,
        borderRadius: 8,
        padding: compact ? 8 : 10,
        gap: 5,
        borderWidth: 1,
        borderColor: border,
      }}
    >
      {/* Title: priority dot + task id + description */}
      <View style={{ flexDirection: "row", gap: 6, alignItems: "flex-start" }}>
        <View style={{ alignItems: "center", gap: 2, marginTop: 5 }}>
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 3.5,
              backgroundColor: dot,
            }}
          />
          <Text style={{ color: faint, fontSize: 8, transform: [{ rotate: "90deg" }], marginTop: 4 }}>{task.id}</Text>
        </View>
        <Text
          style={{ color: text, fontSize: compact ? 13 : 14, flex: 1, lineHeight: compact ? 17 : 19, textDecorationLine: isDone ? "line-through" : "none" }}
          numberOfLines={2}
        >
          {task.description}
        </Text>
      </View>

      {/* Tags row: centered, wraps to 2 lines */}
      {tags.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, justifyContent: "center", paddingLeft: 13 }}>
          {tags.map((tag) => (
            <Text key={tag} style={{ color: faint, fontSize: 10 }}>
              #{tag}
            </Text>
          ))}
        </View>
      ) : null}

      {/* Bottom row: due pill + project left, urgency + Done right */}
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingLeft: 13, marginTop: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {due ? (
            <View style={{ backgroundColor: pillBg, borderColor: pillBorder, borderWidth: 1, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 999 }}>
              <Text style={{ color: pillFg, fontSize: 10, fontWeight: "700" }} numberOfLines={1}>{due.label}</Text>
            </View>
          ) : null}
          {task.project ? (
            <View style={{ backgroundColor: "#1A56DB", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8 }}>
              <Text style={{ color: "#FFFFFF", fontSize: 10, fontWeight: "600" }} numberOfLines={1}>{task.project}</Text>
            </View>
          ) : null}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {task.due && !due ? (
            <Text style={{ color: faint, fontSize: 10 }}>{fmtDate(task.due)}</Text>
          ) : null}
          {task.urgency !== undefined ? (
            <Text style={{ color: faint, fontSize: 10 }}>⧗ {urgencyLabel(task.urgency)}</Text>
          ) : null}
          {isDone ? (
            <Text style={{ color: faint, fontSize: 10, fontWeight: "600" }}>✓</Text>
          ) : (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`Mark done: ${task.description}`}
              onPress={() => onDone(task.uuid)}
              disabled={doing}
              activeOpacity={0.7}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              style={{
                paddingHorizontal: 10,
                minHeight: 32,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: border,
                backgroundColor: surface,
                opacity: doing ? 0.5 : 1,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <Text style={{ color: muted, fontSize: 11, fontWeight: "600" }}>{doing ? "…" : "Done"}</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </TouchableOpacity>
  );
});

function GraphView({ stats, tasks, theme, compact, graphToggles, chartHeight, ports, netStats, health }: { stats: any; tasks: Task[]; theme: any; compact: boolean; graphToggles: any; chartHeight: "small" | "medium" | "large"; ports: Array<{ port: number; protocol: string; process: string; state: string; address?: string }>; fetchPorts: () => void; netStats: any; health: any }) {
  const [selectedCalDay, setSelectedCalDay] = useState<string | null>(() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
  });
  const [calMonth, setCalMonth] = useState(() => { const n = new Date(); return { year: n.getFullYear(), month: n.getMonth() }; });
  const [calendarExpanded, setCalendarExpanded] = useState(false);
  const [clockTime, setClockTime] = useState(() => new Date());
  useEffect(() => { const id = setInterval(() => setClockTime(new Date()), 60000); return () => clearInterval(id); }, []);
  const t = useMemo(() => {
    const c: any = (theme as any).colors || {};
    return {
      bg: c.background ?? c.surface0 ?? SAYR.bg,
      surface: c.surface ?? c.surface1 ?? SAYR.surface,
      surface2: c.surface2 ?? SAYR.surface2,
      text: c.foreground ?? SAYR.text,
      muted: c.foregroundMuted ?? SAYR.muted,
      border: c.border ?? SAYR.border,
    };
  }, [theme]);

  const now = useMemo(() => new Date(), []);
  const thisWeek = useMemo(() => startOfWeek(now), [now]);
  const chartH = chartHeight === "small" ? 80 : chartHeight === "large" ? 160 : 120;
  const gapPx = compact ? 4 : 6;

  // ── 1. Creation vs Completion (dual bar per week, last 8 weeks) ──
  const creationCompletion = useMemo(() => {
    const buckets: { week: Date; created: number; completed: number }[] = [];
    for (let i = 7; i >= 0; i--) {
      const d = new Date(thisWeek);
      d.setDate(d.getDate() - i * 7);
      buckets.push({ week: d, created: 0, completed: 0 });
    }
    for (const tk of tasks) {
      const wk = parseTaskDate(tk.entry);
      if (wk) {
        const key = startOfWeek(wk).getTime();
        const b = buckets.find((x) => x.week.getTime() === key);
        if (b) b.created++;
      }
      if (tk.status === "completed" || tk.status === "deleted") {
        const wk = parseTaskDate(tk.modified);
        if (wk) {
          const key = startOfWeek(wk).getTime();
          const b = buckets.find((x) => x.week.getTime() === key);
          if (b) b.completed++;
        }
      }
    }
    return buckets;
  }, [tasks]);
  const maxCC = Math.max(1, ...creationCompletion.map((b) => Math.max(b.created, b.completed)));

  // ── 2. Overdue Accumulation (last 8 weeks) ──
  const overdueHistory = useMemo(() => {
    const buckets: { week: Date; count: number }[] = [];
    for (let i = 7; i >= 0; i--) {
      const d = new Date(thisWeek);
      d.setDate(d.getDate() - i * 7);
      buckets.push({ week: d, count: 0 });
    }
    for (const tk of tasks) {
      if (tk.status !== "pending" && tk.status !== "waiting") continue;
      const due = parseTaskDate(tk.due);
      if (!due || due > now) continue;
      const entry = parseTaskDate(tk.entry) || now;
      for (const b of buckets) {
        if (entry < b.week && b.week <= due) b.count++;
      }
    }
    return buckets;
  }, [tasks]);
  const maxOH = Math.max(1, ...overdueHistory.map((b) => b.count));

  // ── 3. Aging Tasks (histogram of days open for pending tasks) ──
  const agingData = useMemo(() => {
    const buckets = [
      { label: "0-7d", min: 0, max: 7, count: 0, color: SAYR.accent },
      { label: "8-14d", min: 8, max: 14, count: 0, color: SAYR.priL },
      { label: "15-30d", min: 15, max: 30, count: 0, color: SAYR.priM },
      { label: "31-60d", min: 31, max: 60, count: 0, color: "#E8784D" },
      { label: "60d+", min: 61, max: Infinity, count: 0, color: SAYR.priH },
    ];
    for (const tk of tasks) {
      if (tk.status !== "pending" && tk.status !== "waiting") continue;
      const entry = parseTaskDate(tk.entry);
      if (!entry) continue;
      const age = daysBetween(entry, now);
      const b = buckets.find((x) => age >= x.min && age <= x.max);
      if (b) b.count++;
    }
    return buckets;
  }, [tasks]);
  const maxAge = Math.max(1, ...agingData.map((b) => b.count));

  // ── 4. Overdue by Priority ──
  const overdueByPri = useMemo(() => {
    const data = [
      { label: "High", count: 0, color: SAYR.priH },
      { label: "Med", count: 0, color: SAYR.priM },
      { label: "Low", count: 0, color: SAYR.priL },
      { label: "None", count: 0, color: SAYR.faint },
    ];
    for (const tk of tasks) {
      if (tk.status !== "pending" && tk.status !== "waiting") continue;
      const due = parseTaskDate(tk.due);
      if (!due || due > now) continue;
      const pri = (tk.priority || "").toUpperCase();
      const b = data.find((x) => (x.label === "High" && pri === "H") || (x.label === "Med" && pri === "M") || (x.label === "Low" && pri === "L") || (x.label === "None" && !pri));
      if (b) b.count++;
    }
    return data;
  }, [tasks]);
  const maxOP = Math.max(1, ...overdueByPri.map((b) => b.count));

  // ── 5. Project Burndown (pending per project, top 8) ──
  const projectBurndown = useMemo(() => {
    const map = new Map<string, number>();
    for (const tk of tasks) {
      if (tk.status !== "pending" && tk.status !== "waiting") continue;
      const p = tk.project || "— no project";
      map.set(p, (map.get(p) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([project, count]) => ({ project, count }));
  }, [tasks]);
  const maxPB = Math.max(1, ...projectBurndown.map((d) => d.count));

  // ── 6. Project Departments (total vs completed per project) ──
  const projectDepts = useMemo(() => {
    return (stats?.projectSummary || []).slice(0, 8);
  }, [stats]);
  const maxPD = Math.max(1, ...projectDepts.map((d) => d.total));

  // ── 7. Due Date Distribution (next 8 weeks) ──
  const dueDistribution = useMemo(() => {
    const buckets: { week: Date; count: number }[] = [];
    for (let i = 0; i < 8; i++) {
      const d = new Date(thisWeek);
      d.setDate(d.getDate() + i * 7);
      buckets.push({ week: d, count: 0 });
    }
    for (const tk of tasks) {
      const due = parseTaskDate(tk.due);
      if (!due) continue;
      const key = startOfWeek(due).getTime();
      const b = buckets.find((x) => x.week.getTime() === key);
      if (b) b.count++;
    }
    return buckets;
  }, [tasks]);
  const maxDue = Math.max(1, ...dueDistribution.map((b) => b.count));

  // ── 7. Tag Cloud ──
  const tagCloud = useMemo(() => {
    const map = new Map<string, number>();
    for (const tk of tasks) for (const tag of tk.tags || []) map.set(tag, (map.get(tag) || 0) + 1);
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]).slice(0, 12);
  }, [tasks]);
  const maxTag = Math.max(1, ...tagCloud.map(([, n]) => n));

  // ── 9. Calendar Heatmap — last 12 weeks of activity (created + completed per day) ──
  const calendarData = useMemo(() => {
    const dayMs = 86400000;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    // Start 12 weeks ago on Sunday
    const start = new Date(today);
    start.setDate(start.getDate() - 83);
    start.setDate(start.getDate() - start.getDay());
    // Build 12 weeks × 7 days
    const weeks: { date: Date; created: number; completed: number }[][] = [];
    let cursor = new Date(start);
    for (let w = 0; w < 12; w++) {
      const week: { date: Date; created: number; completed: number }[] = [];
      for (let d = 0; d < 7; d++) {
        week.push({ date: new Date(cursor), created: 0, completed: 0 });
        cursor.setDate(cursor.getDate() + 1);
      }
      weeks.push(week);
    }
    for (const tk of tasks) {
      const entry = parseTaskDate(tk.entry);
      if (entry) {
        entry.setHours(0, 0, 0, 0);
        const diff = Math.floor((entry.getTime() - start.getTime()) / dayMs);
        if (diff >= 0 && diff < 84) {
          const w = Math.floor(diff / 7);
          const d = diff % 7;
          if (weeks[w] && weeks[w][d]) weeks[w][d].created++;
        }
      }
      if (tk.status === "completed" || tk.status === "deleted") {
        const mod = parseTaskDate(tk.modified);
        if (mod) {
          mod.setHours(0, 0, 0, 0);
          const diff = Math.floor((mod.getTime() - start.getTime()) / dayMs);
          if (diff >= 0 && diff < 84) {
            const w = Math.floor(diff / 7);
            const d = diff % 7;
            if (weeks[w] && weeks[w][d]) weeks[w][d].completed++;
          }
        }
      }
    }
    return weeks;
  }, [tasks]);
  const maxCalDay = useMemo(() => {
    let mx = 0;
    for (const week of calendarData) for (const day of week) mx = Math.max(mx, day.created + day.completed);
    return Math.max(1, mx);
  }, [calendarData]);

  // ── reusable bar chart ──
  const BarChart = ({ data, max, color, label }: { data: { week: Date; count: number }[]; max: number; color: string; label: string }) => (
    <View style={{ backgroundColor: t.surface, borderRadius: 10, padding: compact ? 10 : 14, borderWidth: 1, borderColor: t.border, gap: 8 }}>
      <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>{label}</Text>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: gapPx, height: chartH, paddingTop: 4 }}>
        {data.map((b, i) => {
          const h = max > 0 ? (b.count / max) * (chartH - 20) : 0;
          return (
            <View key={i} style={{ alignItems: "center", gap: 3, flex: 1 }}>
              {b.count > 0 ? <Text style={{ color: t.muted, fontSize: 9 }}>{b.count}</Text> : null}
              <View style={{ width: compact ? 26 : 34, height: Math.max(h, b.count > 0 ? 4 : 0), backgroundColor: color, borderRadius: 4 }} />
              <Text style={{ color: t.muted, fontSize: 9 }} numberOfLines={1}>{fmtWeek(b.week)}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: compact ? 12 : 16, paddingBottom: 20 }}>
      {/* 0. Task Calendar — interactive, month navigation */}
      {graphToggles.taskCalendar ? (() => {
        const { year, month } = calMonth;
        const firstDay = new Date(year, month, 1);
        const lastDay = new Date(year, month + 1, 0);
        const daysInMonth = lastDay.getDate();
        const startPad = firstDay.getDay();
        const monthName = firstDay.toLocaleString("en", { month: "long", year: "numeric" });
        const today = new Date();
        const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
        const byDay = new Map<string, Task[]>();
        for (const tk of tasks) {
          const k = dueDateKey(tk.due);
          if (!k) continue;
          const y = +k.slice(0, 4), m = +k.slice(4, 6) - 1, d = +k.slice(6, 8);
          const key = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
          if (!byDay.has(key)) byDay.set(key, []);
          byDay.get(key)!.push(tk);
        }
        const selectedTasks = selectedCalDay ? (byDay.get(selectedCalDay) || []) : [];
        const cellSize = compact ? 34 : 42;
        return (
          <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ backgroundColor: t.surface, borderRadius: 10, padding: compact ? 10 : 14, borderWidth: 1, borderColor: t.border, gap: 8, flex: 0 }}>
            {/* Header with month nav */}
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <TouchableOpacity onPress={() => { setSelectedCalDay(null); setCalMonth((p) => p.month === 0 ? { year: p.year - 1, month: 11 } : { year: p.year, month: p.month - 1 }); }} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Text style={{ color: SAYR.accent, fontSize: 16, fontWeight: "700" }}>‹</Text>
              </TouchableOpacity>
              <View style={{ alignItems: "center", flex: 1 }}>
                <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>{monthName}</Text>
              </View>
              <TouchableOpacity onPress={() => { setSelectedCalDay(null); setCalMonth((p) => p.month === 11 ? { year: p.year + 1, month: 0 } : { year: p.year, month: p.month + 1 }); }} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Text style={{ color: SAYR.accent, fontSize: 16, fontWeight: "700" }}>›</Text>
              </TouchableOpacity>
            </View>
            {/* Day headers */}
            <View style={{ flexDirection: "row", width: cellSize * 7 }}>
              {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => (
                <Text key={d} style={{ width: cellSize, textAlign: "center", color: t.muted, fontSize: 9, fontWeight: "600" }}>{d}</Text>
              ))}
            </View>
            {/* Calendar grid */}
            <View style={{ flexDirection: "row", flexWrap: "wrap", width: cellSize * 7 }}>
              {Array.from({ length: startPad }).map((_, i) => {
                const prevLast = new Date(year, month, 0).getDate();
                const day = prevLast - startPad + i + 1;
                const pm = month === 0 ? 11 : month - 1;
                const py = month === 0 ? year - 1 : year;
                const key = `${py}-${String(pm + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                const dayTasks = byDay.get(key) || [];
                return (
                  <View key={`pad-${i}`} style={{ width: cellSize, height: cellSize, justifyContent: "center", alignItems: "center", opacity: 0.3 }}>
                    <Text style={{ color: t.muted, fontSize: 10 }}>{day}</Text>
                    {dayTasks.length > 0 ? (
                      <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: SAYR.priL, marginTop: 1 }} />
                    ) : null}
                  </View>
                );
              })}
              {Array.from({ length: daysInMonth }, (_, i) => {
                const day = i + 1;
                const key = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                const isToday = key === todayKey;
                const isSelected = key === selectedCalDay;
                const dayTasks = byDay.get(key) || [];
                const overdue = dayTasks.filter((tk) => dueBucket(tk.due) === "overdue").length;
                const pending = dayTasks.filter((tk) => tk.status === "pending" || tk.status === "waiting").length;
                const done = dayTasks.filter((tk) => tk.status === "completed" || tk.status === "deleted").length;
                return (
                  <TouchableOpacity
                    key={day}
                    onPress={() => setSelectedCalDay(isSelected ? null : key)}
                    activeOpacity={0.7}
                    style={{
                      width: cellSize,
                      height: cellSize,
                      justifyContent: "center",
                      alignItems: "center",
                      borderRadius: 6,
                      borderWidth: isSelected ? 1.5 : isToday ? 1 : 0,
                      borderColor: isSelected ? SAYR.accent : t.border,
                      backgroundColor: isSelected ? SAYR.accent : isToday ? t.surface2 : dayTasks.length > 0 ? (overdue > 0 ? "#FDECEC" : t.surface2) : "transparent",
                    }}
                  >
                    <Text style={{ color: isSelected ? "#fff" : overdue > 0 ? "#C81E1E" : t.text, fontSize: 10, fontWeight: isSelected || isToday || overdue > 0 ? "700" : "400" }}>{day}</Text>
                    {dayTasks.length > 0 ? (
                      <View style={{ flexDirection: "row", gap: 1.5, marginTop: 1 }}>
                        {overdue > 0 ? <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: isSelected ? "#fff" : SAYR.priH }} /> : null}
                        {pending > 0 ? <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: isSelected ? "#fff" : SAYR.priL }} /> : null}
                        {done > 0 ? <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: isSelected ? "#fff" : SAYR.accent }} /> : null}
                      </View>
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </View>
            {/* Selected day tasks */}
            {selectedCalDay ? (
              <View style={{ borderTopWidth: 1, borderTopColor: t.border, paddingTop: 8, gap: 4 }}>
                <Text style={{ color: t.muted, fontSize: 10, fontWeight: "600" }}>
                  {selectedTasks.length} task{selectedTasks.length !== 1 ? "s" : ""} due
                </Text>
                {selectedTasks.map((tk) => {
                  const b = dueBucket(tk.due);
                  return (
                    <View key={tk.uuid} style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 }}>
                      <View style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: b === "overdue" ? SAYR.priH : b === "today" ? "#F59E0B" : SAYR.priL }} />
                      <Text style={{ color: t.text, fontSize: 11, flex: 1 }} numberOfLines={1}>{tk.description}</Text>
                      {tk.project ? <View style={{ backgroundColor: "#1A56DB", paddingHorizontal: 4, paddingVertical: 1, borderRadius: 4 }}><Text style={{ color: "#fff", fontSize: 8, fontWeight: "600" }}>{tk.project}</Text></View> : null}
                      {tk.urgency !== undefined ? <Text style={{ color: t.muted, fontSize: 9 }}>⧗{tk.urgency.toFixed(1)}</Text> : null}
                    </View>
                  );
                })}
                {selectedTasks.length === 0 ? (
                  <Text style={{ color: t.muted, fontSize: 11, textAlign: "center", paddingVertical: 4 }}>No tasks due</Text>
                ) : null}
              </View>
            ) : null}
            {/* Legend */}
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                <View style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: SAYR.priL }} />
                <Text style={{ color: t.muted, fontSize: 8 }}>Pending</Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                <View style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: SAYR.priH }} />
                <Text style={{ color: t.muted, fontSize: 8 }}>Overdue</Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                <View style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: SAYR.accent }} />
                <Text style={{ color: t.muted, fontSize: 8 }}>Done</Text>
              </View>
            </View>
          </View>
          {/* Overview panel */}
          <View style={{ backgroundColor: t.surface, borderRadius: 10, padding: compact ? 10 : 14, borderWidth: 1, borderColor: t.border, gap: 6, flex: 1, minWidth: 0 }}>
            <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>Overview</Text>
            {(() => {
              const pending = tasks.filter((tk) => tk.status === "pending").length;
              const done = tasks.filter((tk) => tk.status === "completed").length;
              const overdue = tasks.filter((tk) => dueBucket(tk.due) === "overdue").length;
              const dueToday = tasks.filter((tk) => dueBucket(tk.due) === "today").length;
              const dueWeek = tasks.filter((tk) => { const b = dueBucket(tk.due); return b === "today" || b === "week"; }).length;
              return (
                <>
                  {/* Stat rows: connected disks. Falls back to task counts when
                      the server predates the disks field. */}
                  {Array.isArray(health?.disks) && health.disks.length > 0
                    ? health.disks.map((dsk: { mount: string; source: string }) => (
                        <View key={dsk.mount} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: "#22c55e" }} />
                          <Text style={{ color: t.text, fontSize: 12, fontWeight: "600", flex: 1 }} numberOfLines={1}>{dsk.mount}</Text>
                          <Text style={{ color: t.muted, fontSize: 10 }} numberOfLines={1}>{dsk.source}</Text>
                        </View>
                      ))
                    : [
                        { label: "Pending", value: pending, color: SAYR.priL },
                        { label: "Overdue", value: overdue, color: SAYR.priH },
                        { label: "Due today", value: dueToday, color: "#F59E0B" },
                        { label: "Due this week", value: dueWeek, color: SAYR.accent },
                        { label: "Done", value: done, color: "#22c55e" },
                      ].map((s) => (
                        <View key={s.label} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                            <View style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: s.color }} />
                            <Text style={{ color: t.muted, fontSize: 10 }}>{s.label}</Text>
                          </View>
                          <Text style={{ color: t.text, fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{s.value}</Text>
                        </View>
                      ))}
                  {/* Services — ports sorted by connection count */}
                  {(() => {
                    const portMap = new Map<number, { port: number; count: number; process: string; state: string }>();
                    for (const p of ports.filter((p) => p.state === "LISTEN")) {
                      portMap.set(p.port, { port: p.port, count: 1, process: p.process, state: "LISTEN" });
                    }
                    if (netStats?.topPorts) {
                      for (const tp of netStats.topPorts) {
                        const existing = portMap.get(tp.port);
                        portMap.set(tp.port, { port: tp.port, count: tp.count, process: tp.process || existing?.process || "unknown", state: existing?.state || "ESTAB" });
                      }
                    }
                    const sorted = [...portMap.values()].sort((a, b) => b.count - a.count).slice(0, 5);
                    if (sorted.length === 0) return null;
                    return (
                      <>
                        <View style={{ borderTopWidth: 1, borderTopColor: t.border, marginTop: 2, paddingTop: 4 }}>
                          <Text style={{ color: t.muted, fontSize: 9, fontWeight: "600", marginBottom: 2 }}>SERVICES</Text>
                        </View>
                        {sorted.map((p) => (
                          <View key={p.port} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                            <Text style={{ color: t.text, fontSize: 10, fontVariant: ["tabular-nums"] }}>{p.port}</Text>
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                              <View style={{ height: 3, borderRadius: 1.5, backgroundColor: p.count >= 3 ? "#F59E0B" : SAYR.accent, width: Math.min(40, p.count * 4) }} />
                              <Text style={{ color: t.muted, fontSize: 9, fontVariant: ["tabular-nums"], width: 16, textAlign: "right" }}>{p.count}</Text>
                            </View>
                          </View>
                        ))}
                      </>
                    );
                  })()}
                  {/* Top ports by connections */}
                  {netStats?.topPorts?.length > 0 ? (
                    <>
                      <View style={{ borderTopWidth: 1, borderTopColor: t.border, marginTop: 2, paddingTop: 4 }}>
                        <Text style={{ color: t.muted, fontSize: 9, fontWeight: "600", marginBottom: 2 }}>TOP PORTS</Text>
                      </View>
                      {netStats.topPorts.slice(0, 3).map((tp: any) => (
                        <View key={tp.port} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                          <Text style={{ color: t.text, fontSize: 10, fontVariant: ["tabular-nums"] }}>{tp.port}</Text>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                            <View style={{ height: 3, borderRadius: 1.5, backgroundColor: SAYR.accent, width: Math.min(40, tp.count * 4) }} />
                            <Text style={{ color: t.muted, fontSize: 9, fontVariant: ["tabular-nums"], width: 16, textAlign: "right" }}>{tp.count}</Text>
                          </View>
                        </View>
                      ))}
                    </>
                  ) : null}
                </>
              );
            })()}
          </View>
          </View>
        );
      })() : null}

      {/* Activity + Network card */}
      {graphToggles.taskCalendar ? (() => {
        const stateColor = (s: string) => s === "LISTEN" ? "#22c55e" : s === "ESTAB" ? "#3B82F6" : s === "TIME-WAIT" ? "#F59E0B" : s === "UNCONN" ? "#8B5CF6" : "#888";
        const clockSize = compact ? 90 : 100;
        const clockCx = clockSize / 2;
        const clockCy = clockSize / 2;
        const clockR = clockSize * 0.40;
        const clockR2 = clockSize * 0.26;
        const timeStr = `${String(clockTime.getHours()).padStart(2, "0")}:${String(clockTime.getMinutes()).padStart(2, "0")}`;
        const dateStr = clockTime.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
        return (
          <View style={{ backgroundColor: t.surface, borderRadius: 10, borderWidth: 1, borderColor: t.border, overflow: "hidden" }}>
            {/* Tap to expand/collapse */}
            <TouchableOpacity onPress={() => setCalendarExpanded(!calendarExpanded)} activeOpacity={0.7} style={{ padding: compact ? 10 : 14 }}>
              {calendarExpanded ? (
                /* EXPANDED: side-by-side — heatmap left, ports right */
                <View style={{ gap: 8 }}>
                  {/* Header row */}
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                    <Text style={{ color: t.text, fontSize: 12, fontWeight: "700" }}>Activity</Text>
                    <Text style={{ color: t.muted, fontSize: 10, fontVariant: ["tabular-nums"] }}>{timeStr}</Text>
                  </View>
                  <View style={{ flexDirection: "row", gap: 12 }}>
                  {/* Heatmap — left */}
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: "row", gap: compact ? 2 : 3 }}>
                      {["", "Mo", "", "We", "", "Fr", ""].map((d, i) => (
                        <Text key={i} style={{ width: compact ? 14 : 16, fontSize: 7, color: t.muted, textAlign: "center" }}>{d}</Text>
                      ))}
                    </View>
                    {calendarData.map((week, wi) => (
                      <View key={wi} style={{ flexDirection: "row", gap: compact ? 2 : 3 }}>
                        {week.map((day, di) => {
                          const total = day.created + day.completed;
                          const ratio = maxCalDay > 0 ? total / maxCalDay : 0;
                          const isToday = day.date.getTime() === (() => { const n = new Date(); n.setHours(0,0,0,0); return n; })().getTime();
                          const cellSize = compact ? 12 : 14;
                          let bg = t.surface2;
                          if (total > 0) bg = day.created > day.completed ? SAYR.accent : SAYR.priL;
                          return (
                            <View key={di} style={{ width: cellSize, height: cellSize, borderRadius: 2, backgroundColor: bg, opacity: ratio > 0 ? 0.3 + ratio * 0.7 : 0.15, borderWidth: isToday ? 1.5 : 0, borderColor: t.text }} />
                          );
                        })}
                      </View>
                    ))}
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 3, marginTop: 3 }}>
                      <Text style={{ color: t.muted, fontSize: 7 }}>Less</Text>
                      {[0.15, 0.3, 0.5, 0.75, 1.0].map((op) => (
                        <View key={op} style={{ width: 6, height: 6, borderRadius: 1, backgroundColor: SAYR.accent, opacity: op }} />
                      ))}
                      <Text style={{ color: t.muted, fontSize: 7 }}>More</Text>
                      <View style={{ marginLeft: 6, flexDirection: "row", alignItems: "center", gap: 3 }}>
                        <View style={{ width: 6, height: 6, borderRadius: 1, backgroundColor: SAYR.accent }} />
                        <Text style={{ color: t.muted, fontSize: 7 }}>Created</Text>
                      </View>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                        <View style={{ width: 6, height: 6, borderRadius: 1, backgroundColor: SAYR.priL }} />
                        <Text style={{ color: t.muted, fontSize: 7 }}>Done</Text>
                      </View>
                    </View>
                  </View>

                  {/* Ports — right */}
                  {ports.length > 0 ? (() => {
                    const counts = [
                      { key: "LISTEN", label: "LSN", color: "#22c55e", n: ports.filter((p) => p.state === "LISTEN").length },
                      { key: "ESTAB", label: "EST", color: "#3B82F6", n: ports.filter((p) => p.state === "ESTAB").length },
                      { key: "TIME-WAIT", label: "TW", color: "#F59E0B", n: ports.filter((p) => p.state === "TIME-WAIT").length },
                      { key: "UNCONN", label: "UDP", color: "#8B5CF6", n: ports.filter((p) => p.state === "UNCONN").length },
                    ];
                    const h = clockTime.getHours() % 12;
                    const m = clockTime.getMinutes();
                    const timeDeg = ((h + m / 60) / 12) * 360;
                    const handLen = clockR * 0.75;
                    return (
                      <View style={{ alignItems: "center" }}>
                        <Text style={{ color: t.text, fontSize: 10, fontWeight: "700", marginBottom: 4 }}>Ports ({ports.length})</Text>
                          <View style={{ width: clockSize, height: clockSize, borderRadius: clockSize / 2, borderWidth: 1, borderColor: t.border, backgroundColor: t.surface2, position: "relative" }}>
                            <View style={{ position: "absolute", width: 3, height: 3, borderRadius: 1.5, backgroundColor: SAYR.accent, top: clockCy - 1.5, left: clockCx - 1.5, zIndex: 3 }} />
                            {/* Time hand — rotating container, hand points up at 0° */}
                            <View style={{ position: "absolute", left: clockCx - handLen, top: clockCy - handLen, width: handLen * 2, height: handLen * 2, transform: [{ rotate: `${timeDeg}deg` }], zIndex: 4 }}>
                              <View style={{ position: "absolute", left: handLen - 0.75, top: 0, width: 1.5, height: handLen, backgroundColor: SAYR.accent, opacity: 0.7 }} />
                            </View>
                            {[0, 16384, 32768, 49152, 65535].map((p) => {
                              const deg = (p / 65535) * 360;
                              const rad = (deg - 90) * (Math.PI / 180);
                              const x = clockCx + Math.cos(rad) * (clockR + 5);
                              const y = clockCy + Math.sin(rad) * (clockR + 5);
                              return <Text key={p} style={{ position: "absolute", left: x - 5, top: y - 3, fontSize: 5, color: t.muted, width: 10, textAlign: "center" }}>{p > 0 ? `${p / 1000}k` : "0"}</Text>;
                            })}
                            {ports.map((p, i) => {
                              const deg = (p.port / 65535) * 360;
                              const rad = (deg - 90) * (Math.PI / 180);
                              const dist = p.state === "LISTEN" ? clockR : p.state === "ESTAB" ? clockR2 + 3 : clockR2 - 3;
                              const x = clockCx + Math.cos(rad) * dist;
                              const y = clockCy + Math.sin(rad) * dist;
                              const dotSize = p.state === "LISTEN" ? 4 : 2.5;
                              return <View key={`${p.protocol}:${p.port}:${p.state}:${i}`} style={{ position: "absolute", left: x - dotSize / 2, top: y - dotSize / 2, width: dotSize, height: dotSize, borderRadius: dotSize / 2, backgroundColor: stateColor(p.state), zIndex: 2 }} />;
                            })}
                          </View>
                          <View style={{ flexDirection: "row", gap: 5, marginTop: 4, flexWrap: "wrap", justifyContent: "center" }}>
                            {counts.map((c) => (
                              <View key={c.key} style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                                <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: c.color }} />
                                <Text style={{ color: t.muted, fontSize: 7 }}>{c.label}</Text>
                                <Text style={{ color: t.text, fontSize: 7, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{c.n}</Text>
                              </View>
                            ))}
                          </View>
                      </View>
                    );
                  })() : null}
                  </View>
                </View>
              ) : (
                /* COLLAPSED: digital time + network only */
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
                    <Text style={{ color: t.text, fontSize: 22, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{timeStr}</Text>
                    <Text style={{ color: t.muted, fontSize: 10 }}>{dateStr}</Text>
                  </View>
                  <View style={{ flex: 1, alignItems: "flex-end", justifyContent: "center", gap: 2 }}>
                    {netStats ? (
                      <View style={{ alignItems: "flex-end", gap: 2 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>
                          {[
                            { label: "EST", value: netStats.connections?.tcpEstablished || 0, color: "#3B82F6" },
                            { label: "LSN", value: netStats.connections?.tcpListen || 0, color: "#22c55e" },
                            { label: "TW", value: netStats.connections?.tcpTimeWait || 0, color: "#F59E0B" },
                            { label: "CW", value: netStats.connections?.tcpCloseWait || 0, color: "#EF4444" },
                            { label: "UDP", value: netStats.connections?.udp || 0, color: "#8B5CF6" },
                          ].filter((s) => s.value > 0).map((s) => (
                            <Text key={s.label} style={{ color: t.muted, fontSize: 7 }}>
                              <Text style={{ color: s.color, fontWeight: "600" }}>{s.value}</Text>
                              {s.label}
                            </Text>
                          ))}
                        </View>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>
                          {netStats.interfaces?.slice(0, 2).map((iface: any) => (
                            <Text key={iface.name} style={{ color: t.muted, fontSize: 7 }}>
                              {iface.name.slice(0, 8)}: <Text style={{ color: t.text }}>↓{(iface.rxBytes / 1048576).toFixed(1)}M ↑{(iface.txBytes / 1048576).toFixed(1)}M</Text>
                            </Text>
                          ))}
                        </View>
                      </View>
                    ) : null}
                  </View>
                </View>
              )}
            </TouchableOpacity>
          </View>
        );
      })() : null}

      {/* 1. Creation vs Completion */}
      {graphToggles.createdCompleted ? (
      <View style={{ backgroundColor: t.surface, borderRadius: 10, padding: compact ? 10 : 14, borderWidth: 1, borderColor: t.border, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>Created vs Completed</Text>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: SAYR.accent }} />
              <Text style={{ color: t.muted, fontSize: 10 }}>Created</Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: SAYR.priH }} />
              <Text style={{ color: t.muted, fontSize: 10 }}>Done</Text>
            </View>
          </View>
        </View>
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: gapPx, height: chartH, paddingTop: 4 }}>
          {creationCompletion.map((b, i) => {
            const hC = maxCC > 0 ? (b.created / maxCC) * (chartH - 20) : 0;
            const hD = maxCC > 0 ? (b.completed / maxCC) * (chartH - 20) : 0;
            return (
              <View key={i} style={{ alignItems: "center", gap: 3, flex: 1 }}>
                <View style={{ flexDirection: "row", gap: 2, alignItems: "flex-end", height: chartH - 20 }}>
                  <View style={{ width: compact ? 10 : 14, height: Math.max(hC, b.created > 0 ? 3 : 0), backgroundColor: SAYR.accent, borderRadius: 3 }} />
                  <View style={{ width: compact ? 10 : 14, height: Math.max(hD, b.completed > 0 ? 3 : 0), backgroundColor: SAYR.priH, borderRadius: 3 }} />
                </View>
                <Text style={{ color: t.muted, fontSize: 9 }} numberOfLines={1}>{fmtWeek(b.week)}</Text>
              </View>
            );
          })}
        </View>
      </View>
      ) : null}

      {/* 2. Overdue Accumulation */}
      {graphToggles.overdueAccum ? (
      <View style={{ backgroundColor: t.surface, borderRadius: 10, padding: compact ? 10 : 14, borderWidth: 1, borderColor: t.border, gap: 8 }}>
        <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>Overdue Accumulation</Text>
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: gapPx, height: chartH, paddingTop: 4 }}>
          {overdueHistory.map((b, i) => {
            const h = maxOH > 0 ? (b.count / maxOH) * (chartH - 20) : 0;
            const c = b.count > 0 ? SAYR.priH : SAYR.accent;
            return (
              <View key={i} style={{ alignItems: "center", gap: 3, flex: 1 }}>
                {b.count > 0 ? <Text style={{ color: SAYR.priH, fontSize: 9, fontWeight: "600" }}>{b.count}</Text> : null}
                <View style={{ width: compact ? 26 : 34, height: Math.max(h, b.count > 0 ? 4 : 0), backgroundColor: c, borderRadius: 4 }} />
                <Text style={{ color: t.muted, fontSize: 9 }} numberOfLines={1}>{fmtWeek(b.week)}</Text>
              </View>
            );
          })}
        </View>
      </View>
      ) : null}

      {/* 3. Aging Tasks */}
      {graphToggles.agingTasks ? (
      <View style={{ backgroundColor: t.surface, borderRadius: 10, padding: compact ? 10 : 14, borderWidth: 1, borderColor: t.border, gap: compact ? 6 : 8 }}>
        <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>Aging Tasks (days open)</Text>
        {agingData.map((b) => (
          <View key={b.label} style={{ gap: 3 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={{ color: t.muted, fontSize: 11 }}>{b.label}</Text>
              <Text style={{ color: t.text, fontSize: 11, fontWeight: "600" }}>{b.count}</Text>
            </View>
            <View style={{ height: compact ? 14 : 18, backgroundColor: t.surface2, borderRadius: 4, overflow: "hidden" }}>
              <View style={{ height: "100%", width: `${(b.count / maxAge) * 100}%`, backgroundColor: b.color, borderRadius: 4, minWidth: b.count > 0 ? 4 : 0 }} />
            </View>
          </View>
        ))}
      </View>
      ) : null}

      {/* 4. Overdue by Priority */}
      {graphToggles.overdueByPri ? (
      <View style={{ backgroundColor: t.surface, borderRadius: 10, padding: compact ? 10 : 14, borderWidth: 1, borderColor: t.border, gap: compact ? 6 : 8 }}>
        <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>Overdue by Priority</Text>
        {overdueByPri.map((b) => (
          <View key={b.label} style={{ gap: 3 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={{ color: t.muted, fontSize: 11 }}>{b.label}</Text>
              <Text style={{ color: t.text, fontSize: 11, fontWeight: "600" }}>{b.count}</Text>
            </View>
            <View style={{ height: compact ? 14 : 18, backgroundColor: t.surface2, borderRadius: 4, overflow: "hidden" }}>
              <View style={{ height: "100%", width: `${(b.count / maxOP) * 100}%`, backgroundColor: b.color, borderRadius: 4, minWidth: b.count > 0 ? 4 : 0 }} />
            </View>
          </View>
        ))}
      </View>
      ) : null}

      {/* 5. Project Burndown */}
      {graphToggles.projectBurndown && projectBurndown.length > 0 ? (
        <View style={{ backgroundColor: t.surface, borderRadius: 10, padding: compact ? 10 : 14, borderWidth: 1, borderColor: t.border, gap: compact ? 6 : 8 }}>
          <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>Project Burndown (open tasks)</Text>
          {projectBurndown.map((d) => (
            <View key={d.project} style={{ gap: 3 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ color: t.muted, fontSize: 11 }} numberOfLines={1}>{d.project}</Text>
                <Text style={{ color: t.text, fontSize: 11, fontWeight: "600" }}>{d.count}</Text>
              </View>
              <View style={{ height: compact ? 14 : 18, backgroundColor: t.surface2, borderRadius: 4, overflow: "hidden" }}>
                <View style={{ height: "100%", width: `${(d.count / maxPB) * 100}%`, backgroundColor: SAYR.accent, borderRadius: 4, minWidth: d.count > 0 ? 4 : 0 }} />
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {/* 6. Project Departments — Total vs Completed */}
      {graphToggles.projectDepts && projectDepts.length > 0 ? (
        <View style={{ backgroundColor: t.surface, borderRadius: 10, padding: compact ? 10 : 14, borderWidth: 1, borderColor: t.border, gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>Total vs Completed by Project</Text>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: SAYR.priL }} />
                <Text style={{ color: t.muted, fontSize: 10 }}>Total</Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: SAYR.accent }} />
                <Text style={{ color: t.muted, fontSize: 10 }}>Completed</Text>
              </View>
            </View>
          </View>
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: gapPx, height: chartH, paddingTop: 4 }}>
            {projectDepts.map((d, i) => {
              const hTotal = maxPD > 0 ? (d.total / maxPD) * (chartH - 20) : 0;
              const hComp = maxPD > 0 ? (d.completed / maxPD) * (chartH - 20) : 0;
              return (
                <View key={i} style={{ alignItems: "center", gap: 3, flex: 1 }}>
                  <View style={{ flexDirection: "row", gap: 2, alignItems: "flex-end", height: chartH - 20 }}>
                    <View style={{ width: compact ? 10 : 14, height: Math.max(hTotal, d.total > 0 ? 3 : 0), backgroundColor: SAYR.priL, borderRadius: 3 }} />
                    <View style={{ width: compact ? 10 : 14, height: Math.max(hComp, d.completed > 0 ? 3 : 0), backgroundColor: SAYR.accent, borderRadius: 3 }} />
                  </View>
                  <Text style={{ color: t.muted, fontSize: 9 }} numberOfLines={1}>{d.project}</Text>
                </View>
              );
            })}
          </View>
          {/* Legend: completed/total counts */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {projectDepts.map((d, i) => (
              <Text key={i} style={{ color: t.muted, fontSize: 9 }}>{d.project}: {d.completed}/{d.total}</Text>
            ))}
          </View>
        </View>
      ) : null}

      {/* 7. Due Date Distribution */}
      {graphToggles.dueDistribution ? (
      <BarChart data={dueDistribution} max={maxDue} color={SAYR.priL} label="Due This Week + Next 7" />
      ) : null}

      {/* 8. Tag Cloud */}
      {graphToggles.tagCloud && tagCloud.length > 0 ? (
        <View style={{ backgroundColor: t.surface, borderRadius: 10, padding: compact ? 10 : 14, borderWidth: 1, borderColor: t.border, gap: 8 }}>
          <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>Tag Cloud</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: compact ? 6 : 8 }}>
            {tagCloud.map(([tag, n]) => {
              const ratio = n / maxTag;
              const size = compact ? 10 + ratio * 8 : 11 + ratio * 10;
              const opacity = 0.4 + ratio * 0.6;
              return (
                <View key={tag} style={{ backgroundColor: t.surface2, paddingHorizontal: compact ? 6 : 8, paddingVertical: compact ? 3 : 4, borderRadius: 10, borderWidth: 1, borderColor: t.border, opacity }}>
                  <Text style={{ color: t.text, fontSize: size, fontWeight: ratio > 0.5 ? ("700" as const) : ("500" as const) }}>#{tag} <Text style={{ color: t.muted, fontSize: size - 2 }}>{n}</Text></Text>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

    </ScrollView>
  );
}

export function MeasureView({ theme, compact }: { theme: any; compact: boolean }) {
  const callMeasure = useRpc(getMeasure);
  const [data, setData] = useState<any>(null);
  const [projA, setProjA] = useState<string | null>(null);
  const [projB, setProjB] = useState<string | null>(null);
  const t = useMemo(() => {
    const c: any = (theme as any).colors || {};
    return {
      bg: c.background ?? c.surface0 ?? SAYR.bg,
      surface: c.surface ?? c.surface1 ?? SAYR.surface,
      surface2: c.surface2 ?? SAYR.surface2,
      text: c.foreground ?? SAYR.text,
      muted: c.foregroundMuted ?? SAYR.muted,
      border: c.border ?? SAYR.border,
      accent: c.accent ?? SAYR.accent,
      error: c.statusDanger ?? SAYR.priH,
    };
  }, [theme]);

  const fetching = useRef(false);
  const fetchMeasure = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const res: any = await callMeasure({});
      if (res) setData(res);
    } catch {} finally {
      fetching.current = false;
    }
  }, [callMeasure]);
  useEffect(() => { fetchMeasure(); }, [fetchMeasure]);
  useEffect(() => {
    const id = setInterval(fetchMeasure, 30000);
    return () => clearInterval(id);
  }, [fetchMeasure]);

  const projects: any[] = data?.projects || [];
  // Default A/B to top 2 projects by total
  useEffect(() => {
    if (projects.length >= 1 && !projA) setProjA(projects[0].project);
    if (projects.length >= 2 && !projB) setProjB(projects[1].project);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const byName = useMemo(() => {
    const m = new Map<string, any>();
    for (const p of projects) m.set(p.project, p);
    return m;
  }, [projects]);
  const A = projA ? byName.get(projA) : null;
  const B = projB ? byName.get(projB) : null;

  const rows: Array<{ label: string; a: string; b: string; win: "A" | "B" | null; hint?: string }> = useMemo(() => {
    if (!A || !B) return [];
    const cmp = (label: string, av: number, bv: number, fmt: (v: number) => string, better: "high" | "low", suffix = ""): { label: string; a: string; b: string; win: "A" | "B" | null; hint?: string } => {
      const win = av === bv ? null : better === "high" ? (av > bv ? "A" : "B") : (av < bv ? "A" : "B");
      const d = bv - av;
      const hint = d === 0 ? "tie" : `${d > 0 ? "+" : ""}${fmt(d)} B vs A`;
      return { label, a: `${fmt(av)}${suffix}`, b: `${fmt(bv)}${suffix}`, win, hint };
    };
    const f0 = (v: number) => `${v}`;
    const f1 = (v: number) => `${v.toFixed(1)}`;
    return [
      cmp("Total", A.total, B.total, f0, "high"),
      cmp("Pending", A.pending, B.pending, f0, "low"),
      cmp("Completed", A.completed, B.completed, f0, "high"),
      cmp("Done %", A.completionPct, B.completionPct, f1, "high", "%"),
      cmp("Overdue", A.overdue, B.overdue, f0, "low"),
      cmp("Due today", A.dueToday, B.dueToday, f0, "low"),
      cmp("Avg urgency", A.avgUrgency, B.avgUrgency, f1, "low"),
      cmp("Avg lead", A.avgLeadDays, B.avgLeadDays, f1, "low", "d"),
      cmp("Done 7d", A.completed7d, B.completed7d, f0, "high"),
      cmp("Notes", A.annotationCount, B.annotationCount, f0, "high"),
    ];
  }, [A, B]);

  const pickRow = (label: string, sel: string | null, setSel: (v: string) => void, dot: string) => (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} />
        <Text style={{ color: t.muted, fontSize: 11, fontWeight: "700" }}>{label}: {sel || "—"}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingRight: 8 }}>
        {projects.slice(0, 12).map((p) => {
          const active = sel === p.project;
          return (
            <TouchableOpacity key={p.project} onPress={() => setSel(p.project)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: active ? t.text : t.surface2, borderWidth: 1, borderColor: active ? t.text : t.border }}>
              <Text style={{ color: active ? t.bg : t.muted, fontSize: 11, fontWeight: active ? "700" : "500" }} numberOfLines={1}>{p.project} · {p.total}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <View style={{ gap: 8 }}>
      {/* Throughput — completions per day, last 7 days. Pure views, no new fetch.
          Hidden when the server predates the field (old servers omit it). */}
      {Array.isArray(data?.completedByDay) ? (
      <View style={{ backgroundColor: t.surface, borderRadius: 10, padding: compact ? 10 : 14, borderWidth: 1, borderColor: t.border, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
          <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>Throughput</Text>
          <Text style={{ color: t.muted, fontSize: 10 }}>done per day · 7d</Text>
        </View>
        {(() => {
          const days: number[] = data.completedByDay.slice(0, 7);
          if (!days.length) return <Text style={{ color: t.muted, fontSize: 12 }}>Loading…</Text>;
          const max = Math.max(1, ...days);
          const labels = days.map((_, i) => {
            const d = new Date();
            d.setDate(d.getDate() - (days.length - 1 - i));
            return d.toLocaleDateString(undefined, { weekday: "narrow" });
          });
          const total = days.reduce((a, b) => a + b, 0);
          return (
            <View accessibilityRole="summary" accessibilityLabel={`Completed per day, last 7 days: ${days.join(", ")}. Total ${total}.`}>
              <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 4, height: 56 }}>
                {days.map((v, i) => (
                  <View key={i} style={{ flex: 1, alignItems: "center", gap: 3 }}>
                    <Text style={{ color: t.muted, fontSize: 10, fontVariant: ["tabular-nums"] }}>{v}</Text>
                    <View style={{ width: "100%", height: Math.max(3, Math.round((v / max) * 36)), borderRadius: 2, backgroundColor: v > 0 ? t.accent : t.surface2 }} />
                  </View>
                ))}
              </View>
              <View style={{ flexDirection: "row", gap: 4, marginTop: 2 }}>
                {labels.map((l, i) => (
                  <Text key={i} style={{ flex: 1, color: t.muted, fontSize: 9, textAlign: "center" }}>{l}</Text>
                ))}
              </View>
            </View>
          );
        })()}
      </View>
      ) : null}

      {/* AB compare */}
      <View style={{ backgroundColor: t.surface, borderRadius: 10, padding: compact ? 10 : 14, borderWidth: 1, borderColor: t.border, gap: 8 }}>
        <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>AB Test — new protocol vs baseline</Text>
        <Text style={{ color: t.muted, fontSize: 11 }}>Pick two projects. Winner dot per metric: green = better.</Text>
        {pickRow("A · baseline", projA, setProjA, SAYR.priL)}
        {pickRow("B · new protocol", projB, setProjB, SAYR.accent)}
        {A && B ? (
          <View style={{ gap: 0, borderTopWidth: 1, borderTopColor: t.border, marginTop: 2 }}>
            {(() => {
              const a = rows.filter((r) => r.win === "A").length;
              const b = rows.filter((r) => r.win === "B").length;
              const ties = rows.length - a - b;
              return (
                <Text style={{ color: t.text, fontSize: 12, fontWeight: "700", paddingVertical: 6 }} numberOfLines={1}>
                  A wins {a} · B wins {b} · ties {ties}
                </Text>
              );
            })()}
            <View style={{ flexDirection: "row", paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: t.border }}>
              <Text style={{ flex: 1.4, color: t.muted, fontSize: 10, fontWeight: "700" }}>METRIC</Text>
              <Text style={{ flex: 1, color: t.muted, fontSize: 10, fontWeight: "700", textAlign: "right" }} numberOfLines={1}>A {String(A.project).slice(0, 12)}</Text>
              <Text style={{ flex: 1, color: t.muted, fontSize: 10, fontWeight: "700", textAlign: "right" }} numberOfLines={1}>B {String(B.project).slice(0, 12)}</Text>
            </View>
            {rows.map((r) => (
              <View key={r.label} style={{ flexDirection: "row", alignItems: "center", paddingVertical: 5, borderBottomWidth: 1, borderBottomColor: t.border + "55" }}>
                <Text style={{ flex: 1.4, color: t.text, fontSize: 11 }} numberOfLines={1}>{r.label}</Text>
                <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 4 }}>
                  {r.win === "A" ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: "#22c55e" }} /> : null}
                  <Text style={{ color: t.text, fontSize: 11, fontWeight: r.win === "A" ? "700" : "500", fontVariant: ["tabular-nums"] }}>{r.a}</Text>
                </View>
                <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 4 }}>
                  {r.win === "B" ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: "#22c55e" }} /> : null}
                  <Text style={{ color: t.text, fontSize: 11, fontWeight: r.win === "B" ? "700" : "500", fontVariant: ["tabular-nums"] }}>{r.b}</Text>
                </View>
              </View>
            ))}
          </View>
        ) : (
          <Text style={{ color: t.muted, fontSize: 12 }}>Loading projects…</Text>
        )}
      </View>

      {/* Per-project score */}
      <View style={{ backgroundColor: t.surface, borderRadius: 10, padding: compact ? 10 : 14, borderWidth: 1, borderColor: t.border, gap: 8 }}>
        <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>Projects ({projects.length})</Text>
        {projects.slice(0, 15).map((p) => (
          <View key={p.project} style={{ gap: 3 }}>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
              <Text style={{ flex: 1, color: t.text, fontSize: 12, fontWeight: "600" }} numberOfLines={1}>{p.project}</Text>
              <Text style={{ color: t.muted, fontSize: 10, fontVariant: ["tabular-nums"] }}>{p.completed}/{p.total} · {p.completionPct}% · ⧗{p.avgUrgency} · {p.avgLeadDays}d</Text>
            </View>
            <View style={{ height: 6, borderRadius: 3, backgroundColor: t.surface2, overflow: "hidden", flexDirection: "row" }}>
              {p.completed > 0 ? <View style={{ width: `${(p.completed / p.total) * 100}%`, height: 6, backgroundColor: t.accent }} /> : null}
              {p.pending > 0 ? <View style={{ width: `${(p.pending / p.total) * 100}%`, height: 6, backgroundColor: SAYR.priM }} /> : null}
              {p.waiting > 0 ? <View style={{ width: `${(p.waiting / p.total) * 100}%`, height: 6, backgroundColor: SAYR.priL }} /> : null}
            </View>
            {p.overdue > 0 ? <Text style={{ color: t.error, fontSize: 10 }}>{p.overdue} overdue · {p.pending} pending · {p.completed7d} done 7d</Text> : null}
          </View>
        ))}
        {!projects.length ? <Text style={{ color: t.muted, fontSize: 12 }}>Loading…</Text> : null}
      </View>


      {/* Activity log */}
      <View style={{ backgroundColor: t.surface, borderRadius: 10, padding: compact ? 10 : 14, borderWidth: 1, borderColor: t.border, gap: 8 }}>
        <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>Activity log</Text>
        <Text style={{ color: t.muted, fontSize: 11, fontWeight: "700" }}>RECENT DONE</Text>
        {(data?.recentCompleted || []).map((r: any) => (
          <View key={r.uuid} style={{ flexDirection: "row", gap: 6, alignItems: "baseline" }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: "#22c55e", marginTop: 4 }} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.text, fontSize: 12 }} numberOfLines={2}>{r.description}</Text>
              <Text style={{ color: t.muted, fontSize: 10 }} numberOfLines={1}>{r.project}{r.leadDays !== undefined ? ` · done in ${r.leadDays}d` : ""}{r.modified ? ` · ${String(r.modified).slice(0, 10)}` : ""}</Text>
            </View>
          </View>
        ))}
        {!(data?.recentCompleted || []).length ? <Text style={{ color: t.muted, fontSize: 11 }}>No completed tasks yet.</Text> : null}
        <Text style={{ color: t.muted, fontSize: 11, fontWeight: "700", marginTop: 4 }}>RECENT NOTES</Text>
        {(data?.recentAnnotations || []).map((r: any, i: number) => (
          <View key={`${r.uuid}-${i}`} style={{ flexDirection: "row", gap: 6, alignItems: "baseline" }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: SAYR.priM, marginTop: 4 }} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.text, fontSize: 12 }} numberOfLines={2}>{r.text}</Text>
              <Text style={{ color: t.muted, fontSize: 10 }} numberOfLines={1}>{r.project} · {String(r.description).slice(0, 40)}</Text>
            </View>
          </View>
        ))}
        {!(data?.recentAnnotations || []).length ? <Text style={{ color: t.muted, fontSize: 11 }}>No annotations yet.</Text> : null}
      </View>
    </View>
  );
}

// One dot + label line in the health block. `dot` null = neutral grey dot
// (for non-percentage readouts like uptime and WireGuard state).
function HealthRow({ color, label, dot }: { color: string; label: string; dot?: string | null }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
      <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: dot ?? color }} />
      <Text style={{ color, fontSize: 9, fontVariant: ["tabular-nums"] }}>{label}</Text>
    </View>
  );
}

const pctColor = (v: number) => (v > 80 ? "#EF4444" : v > 50 ? "#F59E0B" : "#22c55e");

// Full health block: three percentage indicators (left column) plus WireGuard,
// max temp and the 4TB mount flag (right column).
function HealthBlock({ health, muted }: { health: any; muted: string }) {
  // Text stays muted in both states; the dot alone carries green/grey state.
  // Label is the bare interface name when up (wg8), or "wg-OFF" when down.
  const wgLabel = health.wgUp && health.wgInterface ? health.wgInterface : "wg-OFF";
  const wgDot = health.wgUp ? "#22c55e" : null;
  // Single dot driven by the hotter of the two readings; the label carries both.
  const tempCpu = Number(health.tempCpuC) || 0;
  const tempDisk = Number(health.tempDiskC) || 0;
  const fmt = (c: number) => (c > 0 ? `${Math.round(c)}°C` : "--");
  const tempHot = Math.max(tempCpu, tempDisk);
  const tempLabel = tempHot > 0 ? `${fmt(tempCpu)} - ${fmt(tempDisk)}` : "--";

  // The 4TB external: mounted, plugged-but-unmounted, or gone. df only sees
  // mounts; the by-label presence flag covers the middle state.
  const bigDisk = (Array.isArray(health.disks) ? health.disks : [])
    .filter((d: { total: number }) => Number(d.total) >= 1099511627776)
    .sort((a: { total: number }, b: { total: number }) => b.total - a.total)[0] as
    | { mount: string }
    | undefined;
  const bigLabel = bigDisk
    ? String(bigDisk.mount).split("/").filter(Boolean).pop() ?? ""
    : health.bigDiskPresent
      ? "UNMOUNTED"
      : "2BFD-AF42 OFF";
  const bigDot = bigDisk ? "#22c55e" : health.bigDiskPresent ? "#F59E0B" : null;

  return (
    <View style={{ flexDirection: "row", gap: 14 }}>
      <View style={{ gap: 2 }}>
        <HealthRow color={muted} dot={pctColor(health.cpu)} label={`CPU ${health.cpu}%`} />
        <HealthRow color={muted} dot={pctColor(health.memPercent)} label={`RAM ${health.memPercent}%`} />
        <HealthRow color={muted} dot={pctColor(health.diskPercent)} label={`DISK ${health.diskPercent}%`} />
      </View>
      <View style={{ gap: 2 }}>
        <HealthRow color={muted} dot={wgDot} label={wgLabel} />
        <HealthRow color={muted} dot={tempHot > 0 ? pctColor(tempHot) : null} label={tempLabel} />
        <HealthRow color={muted} dot={bigDot} label={bigLabel} />
      </View>
    </View>
  );
}

export function DashboardSurface({ theme, layout, navigation, host }: PluginSurfaceProps) {
  const [viewMode, setViewMode] = useState<ViewMode>("board");
  // Commands (⌘K inbox entries) steer the dashboard via requestDashboardTab.
  useEffect(() => {
    const take = () => {
      const tab = takeDashboardTab();
      if (tab) setViewMode(tab);
    };
    take();
    return onDashboardTabRequest(take);
  }, []);
  const [search, setSearch] = useState("");
  const [projectFilter, setProjectFilter] = useState<string | null>(null);
  const [priorityFilter, setPriorityFilter] = useState<"H" | "M" | "L" | null>(null);
  const [dueFilter, setDueFilter] = useState<"overdue" | "today" | "week" | null>(null);

  const [tasks, setTasks] = useState<Task[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [doingUuid, setDoingUuid] = useState<string | null>(null);
  const [updatingUuid, setUpdatingUuid] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [stats, setStats] = useState<any>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [newDesc, setNewDesc] = useState("");
  const [newProject, setNewProject] = useState("");
  const [newPriority, setNewPriority] = useState<"H" | "M" | "L" | "">("");
  const [newDue, setNewDue] = useState<null | "today" | "tomorrow" | "week">(null);
  const [newDueCustom, setNewDueCustom] = useState("");
  const [newCalOpen, setNewCalOpen] = useState(false);
  const [newCalMonth, setNewCalMonth] = useState(() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; });
  const [newTags, setNewTags] = useState<string[]>([]);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [projectFocused, setProjectFocused] = useState(false);
  const descRef = useRef<any>(null);
  const projectRef = useRef<any>(null);
  const projectBlurTimer = useRef<any>(null);
  const [selected, setSelected] = useState<Task | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [tagFilters, setTagFilters] = useState<string[]>([]);
  const [chipOrder, setChipOrder] = useState<string[]>(["all", "focus", "overdue", "today", "week"]);
  const [showChipSettings, setShowChipSettings] = useState(false);
  const [graphToggles, setGraphToggles] = useState({
    createdCompleted: true,
    overdueAccum: true,
    agingTasks: true,
    overdueByPri: true,
    projectBurndown: true,
    projectDepts: true,
    dueDistribution: true,
    tagCloud: true,
    taskCalendar: true,
  });
  const [ports, setPorts] = useState<Array<{ port: number; protocol: string; process: string; state: string; address?: string }>>([]);
  const [netStats, setNetStats] = useState<any>(null);
  const [health, setHealth] = useState<any>(null);
  const [chartHeight, setChartHeight] = useState<"small" | "medium" | "large">("medium");
  const [cardDensity, setCardDensity] = useState<"cozy" | "compact">("cozy");
  const [showDuePill, setShowDuePill] = useState<"always" | "week" | "never">("week");
  const [refreshInterval, setRefreshInterval] = useState<8 | 12 | 30 | 60>(12);
  const [defaultTab, setDefaultTab] = useState<"board" | "list" | "graph" | "measure" | "inbox">("board");

  // Combined filter params sent to the server so getDashboard filters
  // (search / project / priority / tags / due) instead of the client
  // re-filtering a fixed page of tasks. status is left unset so the server
  // keeps its current default (pending). focusMode is intentionally
  // client-only — it's a "top 3 actionable" selection not expressible in
  // FilterParams.
  const activeFilters: FilterParams = useMemo(() => ({
    search: search.trim() || undefined,
    project: projectFilter || undefined,
    priority: priorityFilter || undefined,
    tags: tagFilters.length ? tagFilters : undefined,
    dueToday: dueFilter || undefined,
  }), [search, projectFilter, priorityFilter, tagFilters, dueFilter]);

  // RPC hooks — tasks.list, board.get, tasks.done/add, stats.get (no sync)
  const callList = useRpc(listTasks);
  const callBoard = useRpc(getBoard);
  const callDone = useRpc(doneTask);
  const callAdd = useRpc(addTask);
  const callUpdate = useRpc(updateTask);
  const callStats = useRpc(getStats);
  const callDashboard = useRpc(getDashboard);
  const callPorts = useRpc(getOpenPorts);
  const callNet = useRpc(getNetworkStats);
  // Keep board.get wired (legacy grouping available) without altering contracts.
  void callBoard;

  const compact = layout.compact;
  const t = useMemo(() => appTheme(theme), [theme]);

  const fetchTasks = useCallback(async () => {
    setErr(null);
    setLoading(true);
    try {
      // Single source: tasks.list with filter "all" so Backlog(waiting),
      // Todo(pending), In Progress(pending+active tag), Done(completed) all render.
      const res: any = await callList({
        filter: "all",
        search: search.trim() || undefined,
        project: projectFilter || undefined,
        priority: priorityFilter || undefined,
        limit: 200,
      });
      const all: Task[] = res.tasks || [];
      setTasks(all);
      setTotal(all.length);
    } catch (e: any) {
      setErr(String(e?.message || e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [callList, search, projectFilter, priorityFilter]);

  const fetchStats = useCallback(async () => {
    try {
      const s: any = await callStats({});
      setStats(s);
    } catch {}
  }, [callStats]);

  // Unified fetch: getDashboard (primary, single round-trip) with backward
  // fallback to listTasks + getStats when the dashboard RPC is unavailable.
  // Only shows loading spinner on first load, not on background refreshes.
  const fetchDashboard = useCallback(async (isInitial = false) => {
    setErr(null);
    setRefreshing(true);
    if (isInitial) setLoading(true);
    try {
      const dash: any = await callDashboard({ filter: activeFilters });
      if (dash && Array.isArray(dash.tasks)) {
        setTasks(dash.tasks);
        setTotal(dash.tasks.length);
        if (dash.stats) setStats(dash.stats);
      } else {
        throw new Error("invalid dashboard payload");
      }
    } catch (e: any) {
      // Fallback: old listTasks + getStats path (backward compat REQUIRED).
      try {
        await Promise.all([fetchTasks(), fetchStats()]);
      } catch (e2: any) {
        setErr(String((e2 as any)?.message || e2));
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [callDashboard, activeFilters, fetchTasks, fetchStats]);

  // Initial load
  const didInit = useRef(false);
  useEffect(() => {
    if (!didInit.current) { didInit.current = true; fetchDashboard(true); }
  }, [fetchDashboard]);
  // Background refresh — no loading spinner
  useEffect(() => {
    const id = setInterval(() => fetchDashboard(false), refreshInterval * 1000);
    return () => clearInterval(id);
  }, [fetchDashboard, refreshInterval]);

  // Fetch open ports — cached on server, no loading spinner
  const fetchPorts = useCallback(async () => {
    try {
      const res: any = await callPorts({});
      if (res && Array.isArray(res.ports)) setPorts(res.ports);
    } catch {}
  }, [callPorts]);
  useEffect(() => { fetchPorts(); }, [fetchPorts]);
  useEffect(() => {
    const id = setInterval(fetchPorts, 15000);
    return () => clearInterval(id);
  }, [fetchPorts]);

  // Fetch network stats
  const fetchNet = useCallback(async () => {
    try {
      const res: any = await callNet({});
      if (res) setNetStats(res);
    } catch {}
  }, [callNet]);
  useEffect(() => { fetchNet(); }, [fetchNet]);
  useEffect(() => {
    const id = setInterval(fetchNet, 10000);
    return () => clearInterval(id);
  }, [fetchNet]);

  // Fetch system health
  const callHealth = useRpc(getSystemHealth);
  const fetchHealth = useCallback(async () => {
    try {
      const res: any = await callHealth({});
      if (res) setHealth(res);
    } catch {}
  }, [callHealth]);
  useEffect(() => { fetchHealth(); }, [fetchHealth]);
  useEffect(() => {
    const id = setInterval(fetchHealth, 10000);
    return () => clearInterval(id);
  }, [fetchHealth]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchDashboard(false);
    fetchPorts();
    fetchHealth();
  }, [fetchDashboard, fetchPorts, fetchHealth]);

  const onDone = useCallback(
    async (uuid: string) => {
      setDoingUuid(uuid);
      try {
        const res: any = await callDone({ uuid });
if (res?.success) {
        setTasks((prev) => prev.filter((x) => x.uuid !== uuid));
        setTotal((n) => Math.max(0, n - 1));
        fetchDashboard();
      } else {
          setErr(res?.message || "Done failed");
        }
      } catch (e: any) {
        setErr(String(e?.message || e));
      } finally {
        setDoingUuid(null);
      }
    },
    [callDone, fetchDashboard]
  );

  const onAdd = useCallback(async () => {
    if (!newDesc.trim()) return;
    try {
      const customDue = isValidDateStr(newDueCustom) ? newDueCustom.trim() : undefined;
      const res: any = await callAdd({
        description: newDesc.trim(),
        project: newProject.trim() || undefined,
        priority: newPriority || undefined,
        due: newDue ? dueDateForPick(newDue) : customDue,
        tags: newTags.length ? newTags : undefined,
      });
      if (res?.success) {
        setNewDesc("");
        setNewProject("");
        setNewPriority("");
        setNewDue(null);
        setNewDueCustom("");
        setNewCalOpen(false);
        setNewTags([]);
        setShowAdvanced(false);
        setShowAdd(false);
        fetchDashboard();
      } else {
        setErr(res?.message || "Add failed");
      }
    } catch (e: any) {
      setErr(String(e?.message || e));
    }
  }, [newDesc, newProject, newPriority, newDue, newDueCustom, newTags, callAdd, fetchDashboard]);

  const onUpdate = useCallback(async (uuid: string, patch: { description?: string; project?: string; priority?: "H" | "M" | "L" | null; due?: string; adminToken?: string }) => {
    setUpdatingUuid(uuid);
    try {
      const res: any = await callUpdate({ uuid, ...patch });
      if (res?.success) {
        setErr(null);
        // optimistic update selected
        setSelected((prev) => prev && prev.uuid === uuid ? { ...prev, description: patch.description ?? prev.description, project: patch.project !== undefined ? (patch.project || undefined) : prev.project, priority: patch.priority !== undefined ? (patch.priority || undefined) : prev.priority, due: patch.due !== undefined ? (patch.due ? patch.due : undefined) : prev.due } as any : prev);
        // Single smooth refresh: compound getDashboard (was fetchTasks+fetchStats = 2 RPCs)
        fetchDashboard(false);
        return true;
      } else {
        setErr(res?.message || "Update failed");
        return false;
      }
    } catch (e: any) {
      setErr(String(e?.message || e));
      return false;
    } finally {
      setUpdatingUuid(null);
    }
  }, [callUpdate, fetchDashboard]);

  const projects = useMemo(() => {
    const map = new Map<string, number>();
    for (const tk of tasks) {
      const p = tk.project || "— no project";
      map.set(p, (map.get(p) || 0) + 1);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([k]) => k);
  }, [tasks]);

  const topTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const tk of tasks) for (const tag of tk.tags || []) map.set(tag, (map.get(tag) || 0) + 1);
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [tasks]);

  // Project suggestions with counts for the add form (excludes pseudo "no project")
  const projectCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const tk of tasks) {
      const p = (tk.project || "").trim();
      if (!p || p === "— no project") continue;
      map.set(p, (map.get(p) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [tasks]);

  // Next-3 focus: top 3 actionable (not done) by due-rank then urgency,
  // backfilled from the week and beyond so the list is never empty.
  const focusPick = useMemo(() => {
    if (!focusMode) return null;
    const rank = (tk: Task) => {
      const b = dueBucket(tk.due);
      return b === "overdue" ? 0 : b === "today" ? 1 : b === "week" ? 2 : 3;
    };
    const pool = tasks.filter((tk) => kanbanKey(tk) !== "done");
    const sorted = [...pool].sort((a, b) => rank(a) - rank(b) || (b.urgency || 0) - (a.urgency || 0));
    const top = sorted.slice(0, 3);
    const topIds = new Set(top.map((tk) => tk.uuid));
    const remainingWeek = sorted.filter((tk) => !topIds.has(tk.uuid) && rank(tk) <= 2).length;
    const hasDueNow = sorted.some((tk) => rank(tk) <= 1);
    return { top, remainingWeek, isClear: !hasDueNow, nextUp: !hasDueNow ? sorted[0] : undefined };
  }, [tasks, focusMode]);

  const visibleTasks = useMemo(() => {
    let out = tasks;
    if (focusMode && focusPick) out = focusPick.top;
    return out;
  }, [tasks, focusMode, focusPick]);

  const kanban = useMemo(() => {
    const buckets: Record<KanbanKey, Task[]> = { backlog: [], todo: [], inprogress: [], done: [] };
    for (const tk of visibleTasks) buckets[kanbanKey(tk)].push(tk);
    for (const k of Object.keys(buckets) as KanbanKey[]) {
      buckets[k].sort((a, b) => (b.urgency || 0) - (a.urgency || 0));
    }
    // Keep Done readable: most recently modified first, cap at 20, still sorted by urgency otherwise
    if (buckets.done.length > 20) buckets.done = buckets.done.slice(0, 20);
    return KANBAN_COLS.map((c) => ({ ...c, tasks: buckets[c.key] }));
  }, [visibleTasks]);

  const S = useMemo(
    () => ({
      screen: { flexGrow: 1, backgroundColor: t.bg, padding: compact ? 10 : 14, gap: compact ? 10 : 12 },
      title: { color: t.text, fontSize: compact ? 18 : 20, fontWeight: "700" as const },
      subtitle: { color: t.muted, fontSize: 12, marginTop: 2 },
      segRow: {
        flexDirection: "row" as const,
        backgroundColor: t.surface,
        borderRadius: 10,
        padding: 3,
        gap: 3,
        borderWidth: 1,
        borderColor: t.border,
      },
      segBtn: (active: boolean) => ({
        paddingHorizontal: 12,
        minHeight: 32,
        borderRadius: 8,
        backgroundColor: active ? t.text : "transparent",
        alignItems: "center" as const,
        justifyContent: "center" as const,
      }),
      segText: (active: boolean) => ({
        color: active ? t.bg : t.muted,
        fontSize: 12,
        fontWeight: active ? ("700" as const) : ("500" as const),
      }),
      chip: (active: boolean) => ({
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 14,
        backgroundColor: active ? t.text : t.surface,
        borderWidth: 1,
        borderColor: active ? t.text : t.border,
      }),
      chipText: (active: boolean) => ({
        color: active ? t.bg : t.muted,
        fontSize: 11,
        fontWeight: active ? ("700" as const) : ("500" as const),
      }),
      card: { backgroundColor: t.surface, borderRadius: 10, padding: 12, borderWidth: 1, borderColor: t.border },
      input: {
        backgroundColor: t.surface,
        borderWidth: 1,
        borderColor: t.border,
        color: t.text,
        borderRadius: 10,
        paddingHorizontal: 12,
        minHeight: 38,
        fontSize: 13,
      },
      colWrap: {
        backgroundColor: "transparent",
        borderRadius: 10,
        padding: compact ? 6 : 8,
        gap: 8,
        flex: compact ? undefined : 1,
        minWidth: compact ? undefined : 220,
      },
      // Fixed-width column for the horizontal board scroller (non-compact).
      // flex must NOT be set here: inside a horizontal ScrollView it would
      // collapse the column width and break scrolling.
      boardCol: {
        backgroundColor: "transparent",
        borderRadius: 10,
        padding: 8,
        gap: 8,
        width: 264,
        flexShrink: 0,
      },
      colHeader: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
      // Wide-board layout (non-compact Board): the board horizontal scroller
      // gets flex:1 so its height is bounded by the screen, and each column
      // gets its own vertical scroller. This avoids nesting a horizontal
      // ScrollView inside the page vertical ScrollView (gesture fight +
      // unbounded column height = no scrolling).
      boardWrap: { flex: 1, minHeight: 0 } as any,
      boardColFull: {
        backgroundColor: "transparent",
        borderRadius: 10,
        padding: 8,
        gap: 8,
        width: 264,
        flexShrink: 0,
        maxHeight: "100%",
      } as any,
      colScroll: { flex: 1, minHeight: 0 } as any,
      colScrollContent: { gap: 8, paddingBottom: 8 } as any,
      colTitle: { color: t.muted, fontSize: 11, fontWeight: "700" as const, textTransform: "uppercase" as const, letterSpacing: 0.6, flex: 1 },
      count: {
        backgroundColor: t.surface,
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: t.border,
      },
    }),
    [t, compact]
  );

  const hasFilter = Boolean(projectFilter || priorityFilter || search.trim() || dueFilter || tagFilters.length || focusMode);

  // Board column renderer — caps cards per column so a 300+ task backlog
  // stays smooth. Display-only; List view + filters still reach everything.
  const BOARD_COL_CAP = 50;
  const renderBoardColumn = (
    col: { key: string; title: string; tasks: Task[] },
    colStyle: any
  ) => {
    const shown = col.tasks.slice(0, BOARD_COL_CAP);
    const hidden = col.tasks.length - shown.length;
    return (
      <View key={col.key} style={colStyle}>
        <View style={S.colHeader}>
          <Text style={S.colTitle} numberOfLines={1}>
            {col.title}
          </Text>
          <View style={S.count}>
            <Text style={{ color: t.muted, fontSize: 11, fontWeight: "700" }}>{col.tasks.length}</Text>
          </View>
        </View>
        {col.tasks.length === 0 ? (
          <View style={[S.card, { alignItems: "center", paddingVertical: 14 }]}>
            <Text style={{ color: t.muted, fontSize: 11 }}>Empty</Text>
          </View>
        ) : (
          shown.map((tk) => (
            <TaskCard key={tk.uuid} task={tk} onDone={onDone} onOpen={setSelected} doing={doingUuid === tk.uuid} compact={cardDensity === "compact"} showPill={showDuePill} theme={theme} />
          ))
        )}
        {hidden > 0 ? (
          <Text style={{ color: t.muted, fontSize: 11, textAlign: "center" }}>
            +{hidden} more — use List or filters
          </Text>
        ) : null}
      </View>
    );
  };
  // Scrollable column for the wide board: header fixed, cards in their own
  // bounded vertical scroller so each column scrolls independently.
  const renderBoardColumnScrollable = (col: { key: string; title: string; tasks: Task[] }) => {
    const shown = col.tasks.slice(0, BOARD_COL_CAP);
    const hidden = col.tasks.length - shown.length;
    return (
      <View key={col.key} style={S.boardColFull}>
        <View style={S.colHeader}>
          <Text style={S.colTitle} numberOfLines={1}>
            {col.title}
          </Text>
          <View style={S.count}>
            <Text style={{ color: t.muted, fontSize: 11, fontWeight: "700" }}>{col.tasks.length}</Text>
          </View>
        </View>
        <ScrollView
          style={S.colScroll}
          contentContainerStyle={S.colScrollContent}
          nestedScrollEnabled
          showsVerticalScrollIndicator
        >
          {col.tasks.length === 0 ? (
            <View style={[S.card, { alignItems: "center", paddingVertical: 14 }]}>
              <Text style={{ color: t.muted, fontSize: 11 }}>Empty</Text>
            </View>
          ) : (
            shown.map((tk) => (
              <TaskCard key={tk.uuid} task={tk} onDone={onDone} onOpen={setSelected} doing={doingUuid === tk.uuid} compact={cardDensity === "compact"} showPill={showDuePill} theme={theme} />
            ))
          )}
          {hidden > 0 ? (
            <Text style={{ color: t.muted, fontSize: 11, textAlign: "center" }}>
              +{hidden} more — use List or filters
            </Text>
          ) : null}
        </ScrollView>
      </View>
    );
  };

  // Add-task form (shared by wide + default layouts): description hero field,
  // project with autocomplete suggestions, 4-up priority grid, progressive
  // disclosure for due/tags, single full-width action. Tap toolbar Add toggles.
  const renderAddForm = () => {
    const ready = !!newDesc.trim();
    const q = newProject.trim().toLowerCase();
    const exactMatch = q ? projectCounts.some(([name]) => name.toLowerCase() === q) : false;
    const matches = q
      ? projectCounts
          .filter(([name]) => name.toLowerCase().includes(q))
          .sort((a, b) => {
            const an = a[0].toLowerCase(), bn = b[0].toLowerCase();
            const rank = (n: string) => (n === q ? 0 : n.startsWith(q) ? 1 : 2);
            return rank(an) - rank(bn) || b[1] - a[1];
          })
          .slice(0, 5)
      : [];
    const suggested = projectCounts.slice(0, 5);
    const showDropdown = projectFocused && (q ? true : suggested.length > 0);
    const microLabel = { color: t.muted, fontSize: 11, fontWeight: "700" as const, letterSpacing: 0.5 };
    const priOpts = [
      { k: "H", label: "High", color: SAYR.priH },
      { k: "M", label: "Med", color: SAYR.priM },
      { k: "L", label: "Low", color: SAYR.priL },
      { k: "", label: "None", color: t.border },
    ];
    const dueOpts: { k: null | "today" | "tomorrow" | "week"; label: string }[] = [
      { k: null, label: "None" },
      { k: "today", label: "Today" },
      { k: "tomorrow", label: "Tomorrow" },
      { k: "week", label: "Week" },
    ];
    const customValid = isValidDateStr(newDueCustom);
    const dueLabel = newDue === "today" ? "Today" : newDue === "tomorrow" ? "Tomorrow" : newDue === "week" ? "Week" : customValid ? newDueCustom.trim() : null;
    const advSummary = [dueLabel, ...newTags.map((tg) => `#${tg}`)].filter(Boolean).join(" · ");
    return (
      <View style={[S.card, { gap: 10 }]}>
        {/* Header: title + ready hint */}
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>New task</Text>
          <Text style={{ color: ready ? t.accent : t.muted, fontSize: 11 }}>{ready ? "✓ Ready" : "Type to start…"}</Text>
        </View>
        {/* Description hero field */}
        <TextInput
          ref={descRef}
          value={newDesc}
          onChangeText={setNewDesc}
          placeholder="What needs doing?…"
          placeholderTextColor={t.muted}
          accessibilityLabel="Task description"
          accessibilityHint="Type the task, then Enter for project"
          style={[S.input, { fontSize: 14, minHeight: 48, paddingVertical: 10, backgroundColor: t.surface2 }]}
          multiline
          returnKeyType="next"
          onSubmitEditing={() => projectRef.current?.focus()}
        />
        {/* Project with autocomplete */}
        <View style={{ gap: 2 }}>
          <Text style={microLabel}>PROJECT</Text>
          <View style={{ position: "relative", zIndex: 10 }}>
            <TextInput
              ref={projectRef}
              value={newProject}
              onChangeText={setNewProject}
              placeholder="Pick or type a project…"
              placeholderTextColor={t.muted}
              accessibilityLabel="Project"
              style={[S.input, { minHeight: 40, paddingRight: newProject ? 36 : 12 }]}
              returnKeyType="done"
              onFocus={() => {
                if (projectBlurTimer.current) clearTimeout(projectBlurTimer.current);
                setProjectFocused(true);
              }}
              onBlur={() => {
                projectBlurTimer.current = setTimeout(() => setProjectFocused(false), 120);
              }}
              onSubmitEditing={() => ready && onAdd()}
            />
            {newProject ? (
              <TouchableOpacity
                onPress={() => { setNewProject(""); projectRef.current?.focus(); }}
                hitSlop={8}
                accessibilityLabel="Clear project"
                style={{ position: "absolute", right: 2, top: 0, bottom: 0, justifyContent: "center", paddingHorizontal: 10 }}
              >
                <Icon name="X" size={14} color={t.muted} />
              </TouchableOpacity>
            ) : null}
            {showDropdown ? (
              <View style={{ position: "absolute", top: 44, left: 0, right: 0, backgroundColor: t.surface2, borderWidth: 1, borderColor: t.border, borderRadius: 10, overflow: "hidden", elevation: 4 }}>
                {!q ? (
                  <Text style={{ color: t.muted, fontSize: 11, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4 }}>SUGGESTED</Text>
                ) : null}
                {(q ? matches : suggested).map(([name, n]) => {
                  const isExact = q && name.toLowerCase() === q;
                  return (
                    <TouchableOpacity
                      key={name}
                      onPress={() => { setNewProject(name); projectRef.current?.blur(); }}
                      style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 40, paddingHorizontal: 12, backgroundColor: isExact ? t.accent + "18" : "transparent" }}
                    >
                      <Text style={{ color: t.text, fontSize: 13, flex: 1 }} numberOfLines={1}>{name}</Text>
                      <Text style={{ color: t.muted, fontSize: 11, fontVariant: ["tabular-nums"] }}>{n}</Text>
                    </TouchableOpacity>
                  );
                })}
                {q && !exactMatch ? (
                  <TouchableOpacity onPress={() => { projectRef.current?.blur(); }} style={{ minHeight: 40, justifyContent: "center", paddingHorizontal: 12 }}>
                    <Text style={{ color: t.accent, fontSize: 13 }} numberOfLines={1}>＋ Create “{newProject.trim().slice(0, 24)}{newProject.trim().length > 24 ? "…" : ""}”</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}
          </View>
          {!showDropdown && !q && suggested.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingRight: 6, paddingTop: 4 }}>
              {suggested.slice(0, 4).map(([name, n]) => (
                <TouchableOpacity key={name} onPress={() => setNewProject(name)} style={[S.chip(false), { minHeight: 36, justifyContent: "center" }]}>
                  <Text style={S.chipText(false)}>{name} · {n}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          ) : null}
        </View>
        {/* Priority grid */}
        <View style={{ gap: 2 }}>
          <Text style={microLabel}>PRIORITY</Text>
          <View style={{ flexDirection: "row", gap: 6 }} accessibilityRole="radiogroup">
            {priOpts.map((p) => {
              const active = newPriority === (p.k as any);
              return (
                <TouchableOpacity
                  key={p.k || "none"}
                  onPress={() => setNewPriority(active ? ("" as any) : (p.k as any))}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`Priority ${p.label}`}
                  style={{ flex: 1, minHeight: 44, borderRadius: 10, borderWidth: 1.5, borderColor: active ? p.color : t.border, backgroundColor: active ? t.surface2 : "transparent", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 2 }}
                >
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: p.color }} />
                  <Text style={{ color: t.text, fontSize: 12, fontWeight: "700" }}>{p.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
        {/* Disclosure */}
        <TouchableOpacity
          onPress={() => setShowAdvanced((v) => !v)}
          style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36 }}
        >
          <Icon name={showAdvanced ? "ChevronUp" : "ChevronDown"} size={14} color={t.muted} />
          <Text style={{ color: t.muted, fontSize: 12, fontWeight: "600" }}>
            {showAdvanced ? "Less options" : "More: due date & tags"}{advSummary ? ` · ${advSummary}` : ""}
          </Text>
        </TouchableOpacity>
        {showAdvanced ? (
          <View style={{ gap: 8 }}>
            <View style={{ gap: 2 }}>
              <Text style={microLabel}>DUE</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, alignItems: "center", paddingRight: 4 }}>
                {dueOpts.map((d) => (
                  <TouchableOpacity
                    key={d.label}
                    onPress={() => { setNewDue(newDue === d.k ? null : d.k); setNewDueCustom(""); setNewCalOpen(false); }}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: newDue === d.k }}
                    accessibilityLabel={`Due ${d.label}`}
                    style={[S.chip(newDue === d.k), { minHeight: 40, justifyContent: "center", flexShrink: 0 }]}
                  >
                    <Text style={S.chipText(newDue === d.k)}>{d.label}</Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity
                  onPress={() => {
                    if (!newCalOpen && customValid) {
                      const mm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(newDueCustom.trim());
                      if (mm) setNewCalMonth({ y: +mm[1], m: +mm[2] - 1 });
                    }
                    setNewCalOpen((v) => !v);
                  }}
                  accessibilityLabel="Pick due date from calendar"
                  accessibilityHint="Opens a calendar to choose the due date"
                  style={[S.chip(!!customValid), { minHeight: 40, justifyContent: "center", flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6 }]}
                >
                  <Text style={S.chipText(!!customValid)}>{customValid ? newDueCustom.trim() : "Date"}</Text>
                </TouchableOpacity>
              </ScrollView>
              {newCalOpen ? (
                <View style={{ backgroundColor: t.surface2, borderWidth: 1, borderColor: t.border, borderRadius: 10, padding: 8, marginTop: 6, gap: 6 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                    <TouchableOpacity
                      onPress={() => setNewCalMonth((p) => (p.m === 0 ? { y: p.y - 1, m: 11 } : { y: p.y, m: p.m - 1 }))}
                      accessibilityLabel="Previous month"
                      style={{ minHeight: 36, minWidth: 36, alignItems: "center", justifyContent: "center", borderRadius: 8 }}
                    >
                      <Text style={{ color: t.text, fontSize: 16, fontWeight: "700" }}>‹</Text>
                    </TouchableOpacity>
                    <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>
                      {["January","February","March","April","May","June","July","August","September","October","November","December"][newCalMonth.m]} {newCalMonth.y}
                    </Text>
                    <TouchableOpacity
                      onPress={() => setNewCalMonth((p) => (p.m === 11 ? { y: p.y + 1, m: 0 } : { y: p.y, m: p.m + 1 }))}
                      accessibilityLabel="Next month"
                      style={{ minHeight: 36, minWidth: 36, alignItems: "center", justifyContent: "center", borderRadius: 8 }}
                    >
                      <Text style={{ color: t.text, fontSize: 16, fontWeight: "700" }}>›</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={{ flexDirection: "row" }}>
                    {["Su","Mo","Tu","We","Th","Fr","Sa"].map((w) => (
                      <Text key={w} style={{ flex: 1, textAlign: "center", color: t.muted, fontSize: 10, fontWeight: "700" }}>{w}</Text>
                    ))}
                  </View>
                  <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                    {(() => {
                      const first = new Date(newCalMonth.y, newCalMonth.m, 1).getDay();
                      const days = new Date(newCalMonth.y, newCalMonth.m + 1, 0).getDate();
                      const today = new Date();
                      const tY = today.getFullYear(), tM = today.getMonth(), tD = today.getDate();
                      const cells: React.ReactNode[] = [];
                      for (let i = 0; i < first; i++) cells.push(<View key={`b${i}`} style={{ width: "14.28%", minHeight: 34 }} />);
                      for (let d = 1; d <= days; d++) {
                        const iso = `${newCalMonth.y}-${String(newCalMonth.m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
                        const isSel = customValid && newDueCustom.trim() === iso;
                        const isToday = newCalMonth.y === tY && newCalMonth.m === tM && d === tD;
                        cells.push(
                          <View key={d} style={{ width: "14.28%", minHeight: 34, alignItems: "center", justifyContent: "center", paddingVertical: 1 }}>
                            <TouchableOpacity
                              onPress={() => {
                                if (isSel) { setNewDueCustom(""); }
                                else { setNewDueCustom(iso); setNewDue(null); }
                                setNewCalOpen(false);
                              }}
                              accessibilityLabel={`Select ${iso}`}
                              style={{
                                width: 30, height: 30, borderRadius: 15,
                                alignItems: "center", justifyContent: "center",
                                backgroundColor: isSel ? t.accent : "transparent",
                                borderWidth: isToday && !isSel ? 1.5 : 0,
                                borderColor: isToday && !isSel ? t.accent : "transparent",
                              }}
                            >
                              <Text style={{ color: isSel ? "#FFFFFF" : t.text, fontSize: 12, fontWeight: isSel || isToday ? "700" : "500" }}>{d}</Text>
                            </TouchableOpacity>
                          </View>
                        );
                      }
                      return cells;
                    })()}
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <TextInput
                      value={newDueCustom}
                      onChangeText={(v) => { setNewDueCustom(v); if (v.trim()) setNewDue(null); }}
                      placeholder="YYYY-MM-DD"
                      placeholderTextColor={t.muted}
                      accessibilityLabel="Type due date manually"
                      style={[S.input, { flex: 1, minHeight: 36, borderColor: newDueCustom.trim() && !customValid ? t.error : t.border }]}
                      maxLength={10}
                      returnKeyType="done"
                      onSubmitEditing={() => { if (customValid) setNewCalOpen(false); else if (ready) onAdd(); }}
                    />
                    {newDueCustom.trim() ? (
                      <TouchableOpacity
                        onPress={() => { setNewDueCustom(""); }}
                        accessibilityLabel="Clear custom date"
                        style={{ minHeight: 36, justifyContent: "center", paddingHorizontal: 8 }}
                      >
                        <Text style={{ color: t.muted, fontSize: 12, fontWeight: "600" }}>Clear</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>
              ) : null}
            </View>
            {topTags.length ? (
              <View style={{ gap: 2 }}>
                <Text style={microLabel}>TAGS (OPTIONAL)</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingRight: 6 }}>
                  {topTags.slice(0, 6).map(([tag]) => {
                    const active = newTags.includes(tag);
                    return (
                      <TouchableOpacity
                        key={tag}
                        onPress={() => setNewTags((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]))}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: active }}
                        style={[S.chip(active), { minHeight: 36, justifyContent: "center" }]}
                      >
                        <Text style={S.chipText(active)}>#{tag}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}
          </View>
        ) : null}
        {/* Single primary action */}
        <TouchableOpacity
          onPress={onAdd}
          disabled={!ready}
          style={{ minHeight: 46, borderRadius: 10, backgroundColor: ready ? t.accent : t.surface2, alignItems: "center", justifyContent: "center" }}
        >
          <Text style={{ color: ready ? "#FFFFFF" : t.muted, fontSize: 14, fontWeight: "700" }}>Add task ↵</Text>
        </TouchableOpacity>
      </View>
    );
  };

  // Focus header/footer/celebration — shared by wide + compact layouts.
  const renderFocusHeader = () => {
    if (!focusMode || loading || focusPick?.isClear) return null;
    return (
      <View style={[S.card, { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8 }]}>
        <Text style={{ color: t.text, fontSize: 13, fontWeight: "700" }}>Focus — next {focusPick ? focusPick.top.length : 3}</Text>
      </View>
    );
  };
  const renderFocusFooter = () => {
    if (!focusMode || loading || !focusPick || focusPick.isClear || focusPick.remainingWeek <= 0) return null;
    return (
      <TouchableOpacity
        onPress={() => { setFocusMode(false); setDueFilter("week"); setViewMode("list"); }}
        style={{ alignItems: "center", paddingVertical: 6 }}
      >
        <Text style={{ color: t.muted, fontSize: 11 }}>{focusPick.remainingWeek} more due this week → List</Text>
      </TouchableOpacity>
    );
  };
  const renderFocusClear = () => {
    if (!focusMode || !focusPick?.isClear) return null;
    return (
      <View style={[S.card, { alignItems: "center", paddingVertical: 20, gap: 4 }]}>
        <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>✓ All clear — nothing due.</Text>
        {focusPick.nextUp ? (
          <Text style={{ color: t.muted, fontSize: 12 }} numberOfLines={2}>
            Next up: {focusPick.nextUp.description.slice(0, 40)}{focusPick.nextUp.due ? ` (${fmtDate(focusPick.nextUp.due)})` : ""}
          </Text>
        ) : (
          <Text style={{ color: t.muted, fontSize: 12 }}>No open tasks. Enjoy the calm.</Text>
        )}
      </View>
    );
  };

  // Wide board gets its own top-level layout (NOT nested inside the page
  // vertical ScrollView): fixed header controls on top, horizontal board
  // scroller with flex:1 below. Tabs bar is shared with the default layout.
  const wideBoard: boolean = viewMode === "board" && !compact;  if (wideBoard) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        {/* Fixed header controls (not scrolling with the board) */}
        <View style={{ flexGrow: 0, flexShrink: 0, padding: 14, paddingBottom: 8, gap: 12, backgroundColor: t.bg }}>
          <View style={[S.card, { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingVertical: 10 }]}>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ color: t.text, fontSize: 12, fontWeight: "600" }} numberOfLines={1}>
                {stats ? `${stats.pending} open · ${stats.overdue} overdue` : `${total} tasks`}
              </Text>
            </View>
            <TouchableOpacity
              onPress={onRefresh}
              disabled={refreshing}
              activeOpacity={0.8}
              style={{
                borderWidth: 1,
                borderColor: t.border,
                backgroundColor: t.surface,
                paddingHorizontal: 12,
                minHeight: 32,
                borderRadius: 8,
                justifyContent: "center",
                alignItems: "center",
                flexDirection: "row",
                gap: 6,
                opacity: refreshing ? 0.6 : 1,
              }}
            >
              <Icon name={refreshing ? "LoaderCircle" : "RefreshCw"} size={13} color={t.muted} />
              <Text style={{ color: t.text, fontSize: 12, fontWeight: "600" }}>{refreshing ? "…" : "Refresh"}</Text>
            </TouchableOpacity>
          </View>

          {err ? (
            <View style={[S.card, { backgroundColor: t.error + "10", borderColor: t.error + "30" }]}>
              <Text style={{ color: t.error, fontSize: 12 }}>{err}</Text>
            </View>
          ) : null}

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            {health ? (
              <HealthBlock health={health} muted={t.muted} />
            ) : (
              <Text style={{ color: t.muted, fontSize: 9 }}>Loading...</Text>
            )}
            <View style={S.segRow}>
              <TouchableOpacity onPress={() => setViewMode("board")} style={S.segBtn(viewMode === "board")}>
                <Text style={S.segText(viewMode === "board")}>Board</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setViewMode("list")} style={S.segBtn(viewMode === "list")}>
                <Text style={S.segText(viewMode === "list")}>List</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setViewMode("graph")} style={S.segBtn(viewMode === "graph")}>
                <Text style={S.segText(viewMode === "graph")}>Graph</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setViewMode("measure")} style={S.segBtn(viewMode === "measure")}>
                <Text style={S.segText(viewMode === "measure")}>Measure</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setViewMode("inbox")} style={S.segBtn(viewMode === "inbox")}>
                <Text style={S.segText(viewMode === "inbox")}>Inbox</Text>
              </TouchableOpacity>
            </View>
          </View>

          {(stats?.overdue ?? 0) > 0 ? (
            <View style={[S.card, { backgroundColor: t.error + "10", borderColor: t.error + "30", paddingVertical: 8 }]}>
              <Text style={{ color: t.error, fontSize: 12, fontWeight: "700" }}>{stats.overdue} overdue — tap Overdue to focus</Text>
            </View>
          ) : null}

          <View style={{ flexDirection: "row", gap: 8 }}>
            <View
              style={{
                flex: 1,
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: t.surface,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: t.border,
                paddingHorizontal: 10,
                minHeight: 38,
                gap: 8,
              }}
            >
              <Icon name="Search" size={14} color={t.muted} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Search description, project, tag…"
                placeholderTextColor={t.muted}
                style={{ flex: 1, color: t.text, fontSize: 13, paddingVertical: 8 }}
              />
              {search ? (
                <TouchableOpacity onPress={() => setSearch("")} hitSlop={8}>
                  <Icon name="X" size={14} color={t.muted} />
                </TouchableOpacity>
              ) : null}
            </View>
            <TouchableOpacity
              onPress={() => setShowAdd((v) => !v)}
              style={{
                backgroundColor: showAdd ? t.surface : t.text,
                borderWidth: 1,
                borderColor: showAdd ? t.border : t.text,
                paddingHorizontal: 14,
                minHeight: 38,
                borderRadius: 10,
                justifyContent: "center",
                alignItems: "center",
                flexDirection: "row",
                gap: 6,
              }}
            >
              <Icon name="Plus" size={14} color={showAdd ? t.muted : t.bg} />
              <Text style={{ color: showAdd ? t.muted : t.bg, fontSize: 13, fontWeight: "700" }}>Add</Text>
            </TouchableOpacity>
          </View>

          {showAdd ? renderAddForm() : null}

          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingRight: 6 }} style={{ flex: 1 }}>
                {chipOrder.map((key) => {
                  if (key === "all") {
                    const active = !projectFilter && !priorityFilter && !search && !dueFilter && !tagFilters.length && !focusMode;
                    return (
                      <TouchableOpacity key="all" onPress={() => { setProjectFilter(null); setPriorityFilter(null); setSearch(""); setDueFilter(null); setTagFilters([]); setFocusMode(false); }} style={S.chip(active)}>
                        <Text style={S.chipText(active)}>All</Text>
                      </TouchableOpacity>
                    );
                  }
                  if (key === "focus") {
                    return (
                      <TouchableOpacity key="focus" onPress={() => { setFocusMode((v) => !v); setDueFilter(null); }} style={S.chip(focusMode)}>
                        <Text style={S.chipText(focusMode)}>Focus</Text>
                      </TouchableOpacity>
                    );
                  }
                  if (key === "overdue" || key === "today" || key === "week") {
                    return (
                      <TouchableOpacity key={key} onPress={() => { setDueFilter((cur) => (cur === key ? null : key)); setFocusMode(false); }} style={S.chip(dueFilter === key)}>
                        <Text style={S.chipText(dueFilter === key)}>{key === "overdue" ? `Overdue (${stats?.overdue ?? 0})` : key === "today" ? `Today (${stats?.dueToday ?? 0})` : "Week"}</Text>
                      </TouchableOpacity>
                    );
                  }
                  return null;
                })}
                {projects.map((p) => (
                  <TouchableOpacity key={p} onPress={() => setProjectFilter((cur) => (cur === p ? null : p))} style={S.chip(projectFilter === p)}>
                    <Text style={S.chipText(projectFilter === p)}>{p}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
            {topTags.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingRight: 12 }}>
                {topTags.map(([tag, n]) => {
                  const active = tagFilters.includes(tag);
                  return (
                    <TouchableOpacity key={tag} onPress={() => setTagFilters((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]))} style={S.chip(active)}>
                      <Text style={S.chipText(active)}>#{tag} {n}</Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            ) : null}
            {dueFilter || tagFilters.length || focusMode ? (
              <Text style={{ color: t.muted, fontSize: 11 }}>· {visibleTasks.length} shown</Text>
            ) : null}
          </View>
        </View>

        {/* Board: horizontal scroll + independent per-column vertical scroll */}
        {viewMode === "inbox" ? (
          <View style={{ flex: 1, minHeight: 0 }}>
            <InboxSurface theme={theme} layout={layout} navigation={navigation} host={host} />
          </View>
        ) : viewMode === "graph" ? (
          <View style={[S.boardWrap, { paddingHorizontal: 14, paddingBottom: 14 }]}>
            <GraphView stats={stats} tasks={tasks} theme={theme} compact={compact} graphToggles={graphToggles} chartHeight={chartHeight} ports={ports} fetchPorts={fetchPorts} netStats={netStats} health={health} />
          </View>
        ) : viewMode === "measure" ? (
          <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 14, paddingBottom: 14 }}>
            <LanesSection theme={theme} />
            <AgentsView theme={theme} compact={compact} />
          </ScrollView>
        ) : (
          <View style={[S.boardWrap, { paddingHorizontal: 14, paddingBottom: 14 }]}>
            {renderFocusHeader()}
            {focusMode && focusPick?.isClear ? renderFocusClear() : loading ? (
              <View style={[S.card, { alignItems: "center", paddingVertical: 24 }]}>
                <Text style={{ color: t.muted, fontSize: 13 }}>Loading tasks…</Text>
              </View>
            ) : (
              <ScrollView
                horizontal
                style={{ flex: 1, minHeight: 0 }}
                contentContainerStyle={{ gap: 8, paddingRight: 4, alignItems: "stretch", flexGrow: 1 }}
                showsHorizontalScrollIndicator
                nestedScrollEnabled
              >
                {kanban.map((col) => renderBoardColumnScrollable(col))}
              </ScrollView>
            )}
            {renderFocusFooter()}
          </View>
        )}
      {selected ? <TaskDetail task={selected} onClose={() => setSelected(null)} onDone={onDone} onUpdate={onUpdate} doing={doingUuid === selected.uuid} updating={updatingUuid === selected.uuid} theme={theme} t={t} S={S} /> : null}
      {showChipSettings ? (
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "center", alignItems: "center", padding: 16, zIndex: 60 }}>
          <TouchableOpacity style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} onPress={() => setShowChipSettings(false)} activeOpacity={1} />
          <View style={{ backgroundColor: t.surface, borderRadius: 12, padding: 16, gap: 12, width: "100%", maxWidth: 340, borderWidth: 1, borderColor: t.border, maxHeight: "85%" }}>
            <ScrollView contentContainerStyle={{ gap: 12 }}>
              <View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>Chip Order</Text>
                <Text style={{ color: t.muted, fontSize: 11 }}>Tap arrows to reorder. Projects always at end.</Text>
                {chipOrder.map((key, i) => {
                  const label = key === "all" ? "All" : key === "focus" ? "Focus" : key === "overdue" ? "Overdue" : key === "today" ? "Today" : "Week";
                  return (
                    <View key={key} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 6, paddingHorizontal: 8, backgroundColor: t.surface2, borderRadius: 8, marginTop: 4 }}>
                      <Text style={{ color: t.text, fontSize: 13 }}>{label}</Text>
                      <View style={{ flexDirection: "row", gap: 8 }}>
                        <TouchableOpacity disabled={i === 0} onPress={() => { const next = [...chipOrder]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; setChipOrder(next); }} hitSlop={6} style={{ padding: 4, opacity: i === 0 ? 0.3 : 1 }}>
                          <Icon name="ChevronUp" size={16} color={t.muted} />
                        </TouchableOpacity>
                        <TouchableOpacity disabled={i === chipOrder.length - 1} onPress={() => { const next = [...chipOrder]; [next[i], next[i + 1]] = [next[i + 1], next[i]]; setChipOrder(next); }} hitSlop={6} style={{ padding: 4, opacity: i === chipOrder.length - 1 ? 0.3 : 1 }}>
                          <Icon name="ChevronDown" size={16} color={t.muted} />
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
                <TouchableOpacity onPress={() => setChipOrder(["all", "focus", "overdue", "today", "week"])} style={{ paddingVertical: 4 }}>
                  <Text style={{ color: t.accent, fontSize: 12, fontWeight: "600" }}>Reset chips</Text>
                </TouchableOpacity>
              </View>
              <View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>Chart Height</Text>
                <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
                  {(["small", "medium", "large"] as const).map((h) => (
                    <TouchableOpacity key={h} onPress={() => setChartHeight(h)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: chartHeight === h ? t.text : t.surface2, borderWidth: 1, borderColor: chartHeight === h ? t.text : t.border }}>
                      <Text style={{ color: chartHeight === h ? t.bg : t.muted, fontSize: 12, fontWeight: "600" }}>{h === "small" ? "S" : h === "medium" ? "M" : "L"}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>Card Density</Text>
                <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
                  {(["cozy", "compact"] as const).map((d) => (
                    <TouchableOpacity key={d} onPress={() => setCardDensity(d)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: cardDensity === d ? t.text : t.surface2, borderWidth: 1, borderColor: cardDensity === d ? t.text : t.border }}>
                      <Text style={{ color: cardDensity === d ? t.bg : t.muted, fontSize: 12, fontWeight: "600" }}>{d === "cozy" ? "Cozy" : "Compact"}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>Due Pill</Text>
                <Text style={{ color: t.muted, fontSize: 11 }}>When to show due date pill on cards.</Text>
                <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
                  {(["always", "week", "never"] as const).map((v) => (
                    <TouchableOpacity key={v} onPress={() => setShowDuePill(v)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: showDuePill === v ? t.text : t.surface2, borderWidth: 1, borderColor: showDuePill === v ? t.text : t.border }}>
                      <Text style={{ color: showDuePill === v ? t.bg : t.muted, fontSize: 12, fontWeight: "600" }}>{v === "always" ? "Always" : v === "week" ? "This Week" : "Never"}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>Auto-refresh</Text>
                <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
                  {([8, 12, 30, 60] as const).map((s) => (
                    <TouchableOpacity key={s} onPress={() => setRefreshInterval(s)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: refreshInterval === s ? t.text : t.surface2, borderWidth: 1, borderColor: refreshInterval === s ? t.text : t.border }}>
                      <Text style={{ color: refreshInterval === s ? t.bg : t.muted, fontSize: 12, fontWeight: "600" }}>{s}s</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>Default Tab</Text>
                <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
                  {(["board", "list", "graph", "measure", "inbox"] as const).map((v) => (
                    <TouchableOpacity key={v} onPress={() => setDefaultTab(v)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: defaultTab === v ? t.text : t.surface2, borderWidth: 1, borderColor: defaultTab === v ? t.text : t.border }}>
                      <Text style={{ color: defaultTab === v ? t.bg : t.muted, fontSize: 12, fontWeight: "600" }}>{v === "board" ? "Board" : v === "list" ? "List" : v === "graph" ? "Graph" : v === "measure" ? "Measure" : "Inbox"}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>Graph Sections</Text>
                <Text style={{ color: t.muted, fontSize: 11 }}>Show/hide graphs in Graph tab.</Text>
                {([
                  { key: "createdCompleted" as const, label: "Created vs Completed" },
                  { key: "overdueAccum" as const, label: "Overdue Accumulation" },
                  { key: "agingTasks" as const, label: "Aging Tasks" },
                  { key: "overdueByPri" as const, label: "Overdue by Priority" },
                  { key: "projectBurndown" as const, label: "Project Burndown" },
                  { key: "projectDepts" as const, label: "Total vs Completed by Project" },
                  { key: "dueDistribution" as const, label: "Due Distribution" },
                    { key: "tagCloud" as const, label: "Tag Cloud" },
                    { key: "taskCalendar" as const, label: "Task Calendar" },
                ]).map(({ key, label }) => (
                  <TouchableOpacity key={key} onPress={() => setGraphToggles((prev) => ({ ...prev, [key]: !prev[key] }))} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 6, paddingHorizontal: 8, backgroundColor: t.surface2, borderRadius: 8, marginTop: 4 }}>
                    <Text style={{ color: t.text, fontSize: 13 }}>{label}</Text>
                    <View style={{ width: 36, height: 20, borderRadius: 10, backgroundColor: graphToggles[key] ? t.accent : t.border, justifyContent: "center", paddingHorizontal: 2 }}>
                      <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: "#FFFFFF", alignSelf: graphToggles[key] ? "flex-end" : "flex-start" }} />
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          </View>
        </View>
      ) : null}
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={S.screen}
        nestedScrollEnabled
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.accent} />}
      >
        {err ? (
          <View style={[S.card, { backgroundColor: t.error + "10", borderColor: t.error + "30" }]}>
            <Text style={{ color: t.error, fontSize: 12 }}>{err}</Text>
          </View>
        ) : null}

          <>
            {/* Header: health + board/list/graph toggle */}
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              {health ? (
                <HealthBlock health={health} muted={t.muted} />
              ) : (
                <Text style={{ color: t.muted, fontSize: 9 }}>Loading...</Text>
              )}
              <View style={S.segRow}>
                <TouchableOpacity onPress={() => setViewMode("board")} style={S.segBtn(viewMode === "board")}>
                  <Text style={S.segText(viewMode === "board")}>Board</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setViewMode("list")} style={S.segBtn(viewMode === "list")}>
                  <Text style={S.segText(viewMode === "list")}>List</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setViewMode("graph")} style={S.segBtn(viewMode === "graph")}>
                  <Text style={S.segText(viewMode === "graph")}>Graph</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setViewMode("measure")} style={S.segBtn(viewMode === "measure")}>
                  <Text style={S.segText(viewMode === "measure")}>Measure</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setViewMode("inbox")} style={S.segBtn(viewMode === "inbox")}>
                  <Text style={S.segText(viewMode === "inbox")}>Inbox</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Search + add */}
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View
                style={{
                  flex: 1,
                  flexDirection: "row",
                  alignItems: "center",
                  backgroundColor: t.surface,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: t.border,
                  paddingHorizontal: 10,
                  minHeight: 38,
                  gap: 8,
                }}
              >
                <Icon name="Search" size={14} color={t.muted} />
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Search description, project, tag…"
                  placeholderTextColor={t.muted}
                  style={{ flex: 1, color: t.text, fontSize: 13, paddingVertical: 8 }}
                />
                {search ? (
                  <TouchableOpacity onPress={() => setSearch("")} hitSlop={8}>
                    <Icon name="X" size={14} color={t.muted} />
                  </TouchableOpacity>
                ) : null}
              </View>
              <TouchableOpacity
                onPress={() => setShowAdd((v) => !v)}
                style={{
                  backgroundColor: showAdd ? t.surface : t.text,
                  borderWidth: 1,
                  borderColor: showAdd ? t.border : t.text,
                  paddingHorizontal: 14,
                  minHeight: 38,
                  borderRadius: 10,
                  justifyContent: "center",
                  alignItems: "center",
                  flexDirection: "row",
                  gap: 6,
                }}
              >
                <Icon name="Plus" size={14} color={showAdd ? t.muted : t.bg} />
                <Text style={{ color: showAdd ? t.muted : t.bg, fontSize: 13, fontWeight: "700" }}>Add</Text>
              </TouchableOpacity>
            </View>

            {showAdd ? renderAddForm() : null}

            {/* Filters: presets + due + projects + tags */}
            <View style={{ gap: 6 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingRight: 6 }} style={{ flex: 1 }}>
                  {chipOrder.map((key) => {
                    if (key === "all") {
                      const active = !projectFilter && !priorityFilter && !search && !dueFilter && !tagFilters.length && !focusMode;
                      return (
                        <TouchableOpacity key="all" onPress={() => { setProjectFilter(null); setPriorityFilter(null); setSearch(""); setDueFilter(null); setTagFilters([]); setFocusMode(false); }} style={S.chip(active)}>
                          <Text style={S.chipText(active)}>All</Text>
                        </TouchableOpacity>
                      );
                    }
                    if (key === "focus") {
                      return (
                        <TouchableOpacity key="focus" onPress={() => { setFocusMode((v) => !v); setDueFilter(null); }} style={S.chip(focusMode)}>
                          <Text style={S.chipText(focusMode)}>Focus</Text>
                        </TouchableOpacity>
                      );
                    }
                    if (key === "overdue" || key === "today" || key === "week") {
                      return (
                        <TouchableOpacity key={key} onPress={() => { setDueFilter((cur) => (cur === key ? null : key)); setFocusMode(false); }} style={S.chip(dueFilter === key)}>
                          <Text style={S.chipText(dueFilter === key)}>{key === "overdue" ? `Overdue (${stats?.overdue ?? 0})` : key === "today" ? `Today (${stats?.dueToday ?? 0})` : "Week"}</Text>
                        </TouchableOpacity>
                      );
                    }
                    return null;
                  })}
                  {projects.map((p) => (
                    <TouchableOpacity key={p} onPress={() => setProjectFilter((cur) => (cur === p ? null : p))} style={S.chip(projectFilter === p)}>
                      <Text style={S.chipText(projectFilter === p)}>{p}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
              {topTags.length ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingRight: 12 }}>
                  {topTags.map(([tag, n]) => {
                    const active = tagFilters.includes(tag);
                    return (
                      <TouchableOpacity key={tag} onPress={() => setTagFilters((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]))} style={S.chip(active)}>
                        <Text style={S.chipText(active)}>#{tag} {n}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              ) : null}
              <View style={{ flexDirection: "row", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <Text style={{ color: t.muted, fontSize: 11 }}>Priority:</Text>
                {(
                  [
                    { k: "H", color: SAYR.priH, label: "High" },
                    { k: "M", color: SAYR.priM, label: "Med" },
                    { k: "L", color: SAYR.priL, label: "Low" },
                  ] as const
                ).map((pr) => {
                  const active = priorityFilter === pr.k;


                  return (
                    <TouchableOpacity
                      key={pr.k}
                      onPress={() => setPriorityFilter((cur) => (cur === pr.k ? null : pr.k))}
                      style={[
                        S.chip(active),
                        { flexDirection: "row", alignItems: "center", gap: 6 },
                      ]}
                    >
                      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: pr.color }} />
                      <Text style={S.chipText(active)}>{pr.label}</Text>
                    </TouchableOpacity>
                  );
                })}
                {hasFilter ? (
                  <Text style={{ color: t.muted, fontSize: 11 }}>· {visibleTasks.length} shown</Text>
                ) : null}
                <TouchableOpacity onPress={() => setShowChipSettings(true)} hitSlop={6} style={{ padding: 4, marginLeft: "auto" }}>
                  <Icon name="Settings" size={14} color={t.muted} />
                </TouchableOpacity>
              </View>
            </View>

            {/* Board or List */}
            {renderFocusHeader()}
            {focusMode && focusPick?.isClear ? renderFocusClear() : loading ? (
              <View style={[S.card, { alignItems: "center", paddingVertical: 24 }]}>
                <Text style={{ color: t.muted, fontSize: 13 }}>Loading tasks…</Text>
              </View>
            ) : viewMode === "inbox" ? (
              <View style={{ flex: 1, minHeight: 0 }}>
                <InboxSurface theme={theme} layout={layout} navigation={navigation} host={host} />
              </View>
            ) : viewMode === "board" ? (
              compact ? (
                // Narrow: columns stack vertically, page scrolls vertically.
                <View style={{ flexDirection: "column", gap: 8, alignItems: "stretch" }}>
                  {kanban.map((col) => renderBoardColumn(col, S.colWrap))}
                </View>
              ) : (
                // Wide: fixed-width columns in a horizontal scroller, page
                // still scrolls vertically for tall columns.
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator
                  nestedScrollEnabled
                  contentContainerStyle={{ gap: 8, paddingRight: 4, alignItems: "flex-start" }}
                >
                  {kanban.map((col) => renderBoardColumn(col, S.boardCol))}
                </ScrollView>
              )
            ) : viewMode === "graph" ? (
              <GraphView stats={stats} tasks={tasks} theme={theme} compact={compact} graphToggles={graphToggles} chartHeight={chartHeight} ports={ports} fetchPorts={fetchPorts} netStats={netStats} health={health} />
            ) : viewMode === "measure" ? (
              <View style={{ gap: 8 }}>
                <LanesSection theme={theme} />
                <AgentsView theme={theme} compact={compact} />
              </View>
            ) : (
              <View style={{ gap: 8 }}>
                {visibleTasks.length === 0 ? (
                  <View style={[S.card, { alignItems: "center", paddingVertical: 20 }]}>
                    <Icon name="SearchX" size={24} color={t.muted} />
                    <Text style={{ color: t.muted, fontSize: 13, marginTop: 8 }}>No tasks found</Text>
                  </View>
                ) : (
                  visibleTasks.map((tk) => (
                    <TaskCard key={tk.uuid} task={tk} onDone={onDone} onOpen={setSelected} doing={doingUuid === tk.uuid} compact={cardDensity === "compact"} showPill={showDuePill} theme={theme} />
                  ))
                )}
                {visibleTasks.length >= 200 ? (
                  <Text style={{ color: t.muted, fontSize: 11, textAlign: "center", marginTop: 4 }}>
                    Showing first 200 — use search/project filter to narrow
                  </Text>
                ) : null}
              </View>
            )}
            {renderFocusFooter()}
          </>
      </ScrollView>
      {selected ? <TaskDetail task={selected} onClose={() => setSelected(null)} onDone={onDone} onUpdate={onUpdate} doing={doingUuid === selected.uuid} updating={updatingUuid === selected.uuid} theme={theme} t={t} S={S} /> : null}
      {showChipSettings ? (
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "center", alignItems: "center", padding: 16, zIndex: 60 }}>
          <TouchableOpacity style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} onPress={() => setShowChipSettings(false)} activeOpacity={1} />
          <View style={{ backgroundColor: t.surface, borderRadius: 12, padding: 16, gap: 12, width: "100%", maxWidth: 340, borderWidth: 1, borderColor: t.border, maxHeight: "85%" }}>
            <ScrollView contentContainerStyle={{ gap: 12 }}>
              <View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>Chip Order</Text>
                <Text style={{ color: t.muted, fontSize: 11 }}>Tap arrows to reorder. Projects always at end.</Text>
                {chipOrder.map((key, i) => {
                  const label = key === "all" ? "All" : key === "focus" ? "Focus" : key === "overdue" ? "Overdue" : key === "today" ? "Today" : "Week";
                  return (
                    <View key={key} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 6, paddingHorizontal: 8, backgroundColor: t.surface2, borderRadius: 8, marginTop: 4 }}>
                      <Text style={{ color: t.text, fontSize: 13 }}>{label}</Text>
                      <View style={{ flexDirection: "row", gap: 8 }}>
                        <TouchableOpacity disabled={i === 0} onPress={() => { const next = [...chipOrder]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; setChipOrder(next); }} hitSlop={6} style={{ padding: 4, opacity: i === 0 ? 0.3 : 1 }}>
                          <Icon name="ChevronUp" size={16} color={t.muted} />
                        </TouchableOpacity>
                        <TouchableOpacity disabled={i === chipOrder.length - 1} onPress={() => { const next = [...chipOrder]; [next[i], next[i + 1]] = [next[i + 1], next[i]]; setChipOrder(next); }} hitSlop={6} style={{ padding: 4, opacity: i === chipOrder.length - 1 ? 0.3 : 1 }}>
                          <Icon name="ChevronDown" size={16} color={t.muted} />
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
                <TouchableOpacity onPress={() => setChipOrder(["all", "focus", "overdue", "today", "week"])} style={{ paddingVertical: 4 }}>
                  <Text style={{ color: t.accent, fontSize: 12, fontWeight: "600" }}>Reset chips</Text>
                </TouchableOpacity>
              </View>
              <View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>Chart Height</Text>
                <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
                  {(["small", "medium", "large"] as const).map((h) => (
                    <TouchableOpacity key={h} onPress={() => setChartHeight(h)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: chartHeight === h ? t.text : t.surface2, borderWidth: 1, borderColor: chartHeight === h ? t.text : t.border }}>
                      <Text style={{ color: chartHeight === h ? t.bg : t.muted, fontSize: 12, fontWeight: "600" }}>{h === "small" ? "S" : h === "medium" ? "M" : "L"}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>Card Density</Text>
                <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
                  {(["cozy", "compact"] as const).map((d) => (
                    <TouchableOpacity key={d} onPress={() => setCardDensity(d)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: cardDensity === d ? t.text : t.surface2, borderWidth: 1, borderColor: cardDensity === d ? t.text : t.border }}>
                      <Text style={{ color: cardDensity === d ? t.bg : t.muted, fontSize: 12, fontWeight: "600" }}>{d === "cozy" ? "Cozy" : "Compact"}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>Due Pill</Text>
                <Text style={{ color: t.muted, fontSize: 11 }}>When to show due date pill on cards.</Text>
                <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
                  {(["always", "week", "never"] as const).map((v) => (
                    <TouchableOpacity key={v} onPress={() => setShowDuePill(v)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: showDuePill === v ? t.text : t.surface2, borderWidth: 1, borderColor: showDuePill === v ? t.text : t.border }}>
                      <Text style={{ color: showDuePill === v ? t.bg : t.muted, fontSize: 12, fontWeight: "600" }}>{v === "always" ? "Always" : v === "week" ? "This Week" : "Never"}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>Auto-refresh</Text>
                <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
                  {([8, 12, 30, 60] as const).map((s) => (
                    <TouchableOpacity key={s} onPress={() => setRefreshInterval(s)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: refreshInterval === s ? t.text : t.surface2, borderWidth: 1, borderColor: refreshInterval === s ? t.text : t.border }}>
                      <Text style={{ color: refreshInterval === s ? t.bg : t.muted, fontSize: 12, fontWeight: "600" }}>{s}s</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>Default Tab</Text>
                <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
                  {(["board", "list", "graph", "measure", "inbox"] as const).map((v) => (
                    <TouchableOpacity key={v} onPress={() => setDefaultTab(v)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: defaultTab === v ? t.text : t.surface2, borderWidth: 1, borderColor: defaultTab === v ? t.text : t.border }}>
                      <Text style={{ color: defaultTab === v ? t.bg : t.muted, fontSize: 12, fontWeight: "600" }}>{v === "board" ? "Board" : v === "list" ? "List" : v === "graph" ? "Graph" : v === "measure" ? "Measure" : "Inbox"}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View>
                <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>Graph Sections</Text>
                <Text style={{ color: t.muted, fontSize: 11 }}>Show/hide graphs in Graph tab.</Text>
                {([
                  { key: "createdCompleted" as const, label: "Created vs Completed" },
                  { key: "overdueAccum" as const, label: "Overdue Accumulation" },
                  { key: "agingTasks" as const, label: "Aging Tasks" },
                  { key: "overdueByPri" as const, label: "Overdue by Priority" },
                  { key: "projectBurndown" as const, label: "Project Burndown" },
                  { key: "projectDepts" as const, label: "Total vs Completed by Project" },
                  { key: "dueDistribution" as const, label: "Due Distribution" },
                    { key: "tagCloud" as const, label: "Tag Cloud" },
                    { key: "taskCalendar" as const, label: "Task Calendar" },
                ]).map(({ key, label }) => (
                  <TouchableOpacity key={key} onPress={() => setGraphToggles((prev) => ({ ...prev, [key]: !prev[key] }))} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 6, paddingHorizontal: 8, backgroundColor: t.surface2, borderRadius: 8, marginTop: 4 }}>
                    <Text style={{ color: t.text, fontSize: 13 }}>{label}</Text>
                    <View style={{ width: 36, height: 20, borderRadius: 10, backgroundColor: graphToggles[key] ? t.accent : t.border, justifyContent: "center", paddingHorizontal: 2 }}>
                      <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: "#FFFFFF", alignSelf: graphToggles[key] ? "flex-end" : "flex-start" }} />
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function WorkspacePanel({ theme, layout, workspaceId }: PluginWorkspacePanelProps) {
  return (
    <View style={{ flex: 1 }}>
      <View
        style={{
          backgroundColor: (theme as any).colors?.surface2 || SAYR.surface2,
          paddingVertical: 6,
          paddingHorizontal: 12,
          borderBottomWidth: 1,
          borderBottomColor: (theme as any).colors?.border || SAYR.border,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Icon name="FolderKanban" size={14} color={(theme as any).colors?.foregroundMuted || SAYR.muted} />
        <Text style={{ color: (theme as any).colors?.foregroundMuted || SAYR.muted, fontSize: 11 }} numberOfLines={1}>
          Workspace tasks • {workspaceId.slice(0, 8)}
        </Text>
      </View>
      <DashboardSurface theme={theme} layout={layout} host={{ id: "ws", label: "workspace" } as any} />
    </View>
  );
}
