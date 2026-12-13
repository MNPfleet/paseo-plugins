import type { PluginSurfaceProps, PluginWorkspacePanelProps } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { listTasks, listInbox, doneTask, type Task } from "./contracts.shared";

// Palette — eye-friendly dark, passes on OLED
const C = {
  bg: "#1E1F2E",
  bgDeep: "#1A1B28",
  s1: "#252738",
  s2: "#2C2E42",
  s3: "#33354C",
  text: "#E8E6E3",
  textSec: "#9B9AAE",
  textTer: "#6B6A80",
  accent: "#5BBFB5",
  coral: "#D4897C",
  green: "#8BBF6A",
  yellow: "#D4B87C",
  lavender: "#9B8EC4",
};

function fmtDate(s?: string): string {
  if (!s) return "";
  if (s.length >= 8 && s.includes("T")) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return s.slice(0, 10);
}

function priorityColor(p?: string): string {
  if (p === "H") return C.coral;
  if (p === "M") return C.yellow;
  if (p === "L") return C.green;
  return C.textTer;
}

function urgencyLabel(u?: number): string {
  if (u === undefined) return "";
  return u.toFixed(1);
}

type Tab = "tasks" | "inbox";

function TaskCard({
  task,
  onDone,
  doing,
  compact,
}: {
  task: Task;
  onDone: (uuid: string) => void;
  doing: boolean;
  compact: boolean;
}) {
  const tags = task.tags || [];
  return (
    <View
      style={{
        backgroundColor: C.s1,
        borderRadius: 16,
        padding: compact ? 14 : 16,
        gap: compact ? 10 : 8,
      }}
    >
      <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
        <Text
          style={{
            color: C.text,
            fontSize: compact ? 15 : 14,
            flex: 1,
            lineHeight: compact ? 21 : 20,
          }}
          numberOfLines={4}
        >
          {task.description}
        </Text>
        {task.priority ? (
          <View
            style={{
              backgroundColor: C.s2,
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 8,
              minHeight: 28,
              justifyContent: "center",
            }}
          >
            <Text style={{ color: priorityColor(task.priority), fontSize: 12, fontWeight: "700" }}>
              {task.priority}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {task.project ? (
          <View style={{ backgroundColor: C.s2, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 20 }}>
            <Text style={{ color: C.lavender, fontSize: 12 }}>{task.project}</Text>
          </View>
        ) : null}
        {tags.map((t) => (
          <View
            key={t}
            style={{ backgroundColor: C.s2, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 20 }}
          >
            <Text style={{ color: C.textSec, fontSize: 12 }}>#{t}</Text>
          </View>
        ))}
        {task.due ? (
          <View style={{ backgroundColor: C.s2, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 20 }}>
            <Text style={{ color: C.yellow, fontSize: 12 }}>due {fmtDate(task.due)}</Text>
          </View>
        ) : null}
        {task.urgency !== undefined ? (
          <View style={{ backgroundColor: C.s2, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 20 }}>
            <Text style={{ color: C.textTer, fontSize: 12 }}>⧗ {urgencyLabel(task.urgency)}</Text>
          </View>
        ) : null}
      </View>

      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          marginTop: 2,
          gap: 12,
        }}
      >
        <Text style={{ color: C.textTer, fontSize: 11, flex: 1 }} numberOfLines={1}>
          #{task.id} • {fmtDate(task.entry)} • {task.uuid.slice(0, 8)}
        </Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={`Mark done: ${task.description}`}
          onPress={() => onDone(task.uuid)}
          disabled={doing}
          activeOpacity={0.7}
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          style={{
            backgroundColor: doing ? C.s3 : C.accent,
            paddingHorizontal: 18,
            minHeight: 44,
            minWidth: 72,
            borderRadius: 12,
            opacity: doing ? 0.6 : 1,
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <Text style={{ color: C.bgDeep, fontSize: 14, fontWeight: "700" }}>{doing ? "…" : "Done"}</Text>
        </TouchableOpacity>
      </View>

      {task.annotations && task.annotations.length > 0 ? (
        <View style={{ gap: 4, marginTop: 2 }}>
          {task.annotations.slice(0, 2).map((a, i) => (
            <Text key={`${a.entry}-${i}`} style={{ color: C.textSec, fontSize: 12, fontStyle: "italic", lineHeight: 16 }}>
              ↳ {a.description}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function MainSurface({ theme, layout }: PluginSurfaceProps) {
  const [tab, setTab] = useState<Tab>("tasks");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [inbox, setInbox] = useState<Task[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [doingUuid, setDoingUuid] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const callListTasks = useRpc(listTasks);
  const callListInbox = useRpc(listInbox);
  const callDone = useRpc(doneTask);

  const compact = layout.compact;
  const isMobile = compact || layout.platform === "ios" || layout.platform === "android";

  const fetchAll = useCallback(async () => {
    setErr(null);
    setLoading(true);
    try {
      const [rTasks, rInbox] = await Promise.all([
        callListTasks({ filter: "pending" }),
        callListInbox({}),
      ]);
      setTasks((rTasks as any).tasks || []);
      setInbox((rInbox as any).tasks || []);
    } catch (e: any) {
      setErr(String(e?.message || e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [callListTasks, callListInbox]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchAll();
  }, [fetchAll]);

  const onDone = useCallback(
    async (uuid: string) => {
      setDoingUuid(uuid);
      try {
        const res: any = await callDone({ uuid });
        if (res?.success) {
          setTasks((prev) => prev.filter((t) => t.uuid !== uuid));
          setInbox((prev) => prev.filter((t) => t.uuid !== uuid));
        } else {
          setErr(res?.message || "Done failed");
        }
      } catch (e: any) {
        setErr(String(e?.message || e));
      } finally {
        setDoingUuid(null);
      }
    },
    [callDone]
  );

  const styles = useMemo(
    () => ({
      screen: {
        flex: 1,
        backgroundColor: C.bg,
        padding: compact ? 12 : 20,
        paddingBottom: compact ? 16 : 20,
        gap: compact ? 12 : 12,
      },
      header: {
        flexDirection: (compact ? "column" : "row") as any,
        justifyContent: "space-between" as const,
        alignItems: (compact ? "stretch" : "center") as any,
        gap: compact ? 10 : 0,
      },
      headerTop: {
        flexDirection: "row" as const,
        justifyContent: "space-between" as const,
        alignItems: "center" as const,
        gap: 12,
      },
      title: {
        color: C.text,
        fontSize: compact ? 22 : 24,
        fontWeight: "700" as const,
        lineHeight: compact ? 26 : 28,
      },
      subtitle: { color: C.textSec, fontSize: compact ? 13 : 12, marginTop: 4, lineHeight: 16 },
      refreshBtn: {
        backgroundColor: C.s2,
        paddingHorizontal: compact ? 16 : 14,
        minHeight: 44,
        minWidth: 88,
        borderRadius: 12,
        justifyContent: "center" as const,
        alignItems: "center" as const,
      },
      tabRow: {
        flexDirection: "row" as const,
        backgroundColor: C.s1,
        borderRadius: 14,
        padding: 4,
        gap: 4,
      },
      tabBtn: (active: boolean) => ({
        flex: 1,
        minHeight: 44,
        paddingVertical: 10,
        borderRadius: 10,
        backgroundColor: active ? C.accent : "transparent",
        alignItems: "center" as const,
        justifyContent: "center" as const,
      }),
      tabText: (active: boolean) => ({
        color: active ? C.bgDeep : C.textSec,
        fontSize: compact ? 14 : 13,
        fontWeight: active ? ("700" as const) : ("500" as const),
      }),
      list: {
        gap: compact ? 12 : 10,
        paddingBottom: 24,
        flexGrow: 1 as const,
      },
      emptyBox: {
        backgroundColor: C.s1,
        borderRadius: 16,
        padding: compact ? 20 : 20,
        alignItems: "center" as const,
        gap: 8,
        minHeight: 120,
        justifyContent: "center" as const,
      },
      footer: {
        alignItems: "center" as const,
        paddingTop: 4,
      },
      themeBg: theme.colors.surface0,
    }),
    [compact, theme.colors.surface0]
  );

  const activeList = tab === "tasks" ? tasks : inbox;
  const isEmpty = !loading && activeList.length === 0 && !err;

  return (
    <View style={styles.screen}>
      <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
        <Text style={{ color: C.textTer, fontSize: 10 }}>{layout.platform} • {compact ? "compact" : "regular"} • {isMobile ? "mobile" : "web"} • v0.6.1</Text>
      </View>
      <View style={styles.header}>
        <View style={{ flex: compact ? undefined : 1 }}>
          <Text style={styles.title}>Task Inbox</Text>
          <Text style={styles.subtitle}>
            {tasks.length} pending • {inbox.length} inbox • Taskwarrior
          </Text>
        </View>
        <View style={compact ? { flexDirection: "row", justifyContent: "flex-end" } : undefined}>
          <TouchableOpacity
            onPress={onRefresh}
            accessibilityLabel="Refresh tasks"
            accessibilityRole="button"
            activeOpacity={0.7}
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            style={styles.refreshBtn}
          >
            <Text style={{ color: C.text, fontSize: 14, fontWeight: "600" }}>{refreshing ? "…" : "↻ Refresh"}</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.tabRow}>
        <TouchableOpacity
          style={styles.tabBtn(tab === "tasks")}
          onPress={() => setTab("tasks")}
          accessibilityRole="button"
          accessibilityState={{ selected: tab === "tasks" }}
          activeOpacity={0.7}
          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
        >
          <Text style={styles.tabText(tab === "tasks")}>Tasks ({tasks.length})</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.tabBtn(tab === "inbox")}
          onPress={() => setTab("inbox")}
          accessibilityRole="button"
          accessibilityState={{ selected: tab === "inbox" }}
          activeOpacity={0.7}
          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
        >
          <Text style={styles.tabText(tab === "inbox")}>Inbox ({inbox.length})</Text>
        </TouchableOpacity>
      </View>

      {err ? (
        <View style={{ backgroundColor: C.s1, borderRadius: 12, padding: 14 }}>
          <Text style={{ color: C.coral, fontSize: 13, lineHeight: 18 }}>{err}</Text>
        </View>
      ) : null}

      {loading && !refreshing ? (
        <View style={styles.emptyBox}>
          <Text style={{ color: C.textSec, fontSize: 14 }}>Loading Taskwarrior…</Text>
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.accent} colors={[C.accent]} />
        }
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {isEmpty ? (
          <View style={styles.emptyBox}>
            <Text style={{ color: C.text, fontSize: 15, fontWeight: "700", textAlign: "center" }}>
              {tab === "inbox" ? "Inbox empty" : "No pending tasks"}
            </Text>
            <Text style={{ color: C.textSec, fontSize: 13, textAlign: "center", lineHeight: 18 }}>
              {tab === "inbox"
                ? "Tag any task with +inbox or set project:company-inbox to see it here.\nTry: task add \"Check inbox\" +inbox"
                : "All clear. Pull down to refresh or add via:\ntask add \"New task\" project:infra"}
            </Text>
            <TouchableOpacity
              onPress={onRefresh}
              style={{ marginTop: 8, backgroundColor: C.s2, paddingHorizontal: 16, minHeight: 44, borderRadius: 10, justifyContent: "center" }}
              activeOpacity={0.7}
            >
              <Text style={{ color: C.text, fontSize: 13, fontWeight: "600" }}>Refresh</Text>
            </TouchableOpacity>
          </View>
        ) : (
          activeList.map((t) => <TaskCard key={t.uuid} task={t} onDone={onDone} doing={doingUuid === t.uuid} compact={compact} />)
        )}
      </ScrollView>

      <View style={styles.footer}>
        <Text style={{ color: C.textTer, fontSize: 10, textAlign: "center" }}>
          swipe down to refresh • Done = task {"<uuid>"} done • 44pt tap targets
        </Text>
      </View>
    </View>
  );
}

// Workspace panel wrapper — same UI, visible in workspace tabs on mobile (beside Agents/Terminals)
export function WorkspaceInboxPanel(props: PluginWorkspacePanelProps) {
  // Reuse MainSurface logic with identical theme/layout, adds workspaceId context display
  return <MainSurface {...props} />;
}
