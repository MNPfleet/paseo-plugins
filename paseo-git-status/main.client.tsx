import type { PluginSurfaceProps } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import {
  getGitStatus,
  getRecentCommits,
  stageFiles,
  unstageFiles,
  type FileChange,
  type Commit,
} from "./contracts.shared";

const C = {
  bg: "#1E1F2E",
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
  blue: "#7CAED4",
};

type Tab = "status" | "commits";

function statusIcon(s: FileChange["status"]): string {
  switch (s) {
    case "added": return "+";
    case "modified": return "~";
    case "deleted": return "-";
    case "renamed": return "→";
    case "untracked": return "?";
    default: return "•";
  }
}

function statusColor(s: FileChange["status"]): string {
  switch (s) {
    case "added": return C.green;
    case "modified": return C.yellow;
    case "deleted": return C.coral;
    case "renamed": return C.blue;
    case "untracked": return C.textTer;
    default: return C.textSec;
  }
}

function FileRow({ file, onStage, onUnstage, compact }: { file: FileChange; onStage: () => void; onUnstage: () => void; compact: boolean }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: C.s1,
        borderRadius: 10,
        padding: compact ? 10 : 12,
        gap: 8,
      }}
    >
      <Text style={{ color: statusColor(file.status), fontSize: 14, fontWeight: "700", width: 18 }}>
        {statusIcon(file.status)}
      </Text>
      <Text
        style={{ color: C.text, fontSize: compact ? 13 : 12, flex: 1 }}
        numberOfLines={1}
      >
        {file.path}
      </Text>
      <TouchableOpacity
        onPress={file.staged ? onUnstage : onStage}
        accessibilityRole="button"
        accessibilityLabel={file.staged ? `Unstage ${file.path}` : `Stage ${file.path}`}
        activeOpacity={0.7}
        hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
        style={{
          backgroundColor: file.staged ? C.s3 : C.accent,
          paddingHorizontal: compact ? 12 : 10,
          minHeight: 32,
          borderRadius: 8,
          justifyContent: "center",
        }}
      >
        <Text style={{ color: file.staged ? C.textSec : C.bg, fontSize: 11, fontWeight: "600" }}>
          {file.staged ? "unstage" : "stage"}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

function CommitRow({ commit, compact }: { commit: Commit; compact: boolean }) {
  const shortHash = commit.hash.slice(0, 7);
  const dateStr = commit.date.slice(0, 10);
  return (
    <View
      style={{
        backgroundColor: C.s1,
        borderRadius: 10,
        padding: compact ? 10 : 12,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        <Text style={{ color: C.blue, fontSize: 12, fontWeight: "600", fontFamily: "monospace" }}>
          {shortHash}
        </Text>
        <Text style={{ color: C.text, fontSize: compact ? 13 : 12, flex: 1 }} numberOfLines={2}>
          {commit.subject}
        </Text>
      </View>
      <Text style={{ color: C.textTer, fontSize: 11 }}>
        {commit.author} • {dateStr}
      </Text>
    </View>
  );
}

export function MainSurface({ layout }: PluginSurfaceProps) {
  const [tab, setTab] = useState<Tab>("status");
  const [branch, setBranch] = useState<string>("");
  const [ahead, setAhead] = useState(0);
  const [behind, setBehind] = useState(0);
  const [staged, setStaged] = useState<FileChange[]>([]);
  const [unstaged, setUnstaged] = useState<FileChange[]>([]);
  const [untracked, setUntracked] = useState<FileChange[]>([]);
  const [clean, setClean] = useState(true);
  const [commits, setCommits] = useState<Commit[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const callStatus = useRpc(getGitStatus);
  const callCommits = useRpc(getRecentCommits);
  const callStage = useRpc(stageFiles);
  const callUnstage = useRpc(unstageFiles);

  const compact = layout.compact;

  const fetchAll = useCallback(async () => {
    setErr(null);
    setLoading(true);
    try {
      const [statusRes, commitsRes] = await Promise.all([
        callStatus({}),
        callCommits({ maxItems: 20 }),
      ]);
      setBranch((statusRes as any).branch || "");
      setAhead((statusRes as any).ahead || 0);
      setBehind((statusRes as any).behind || 0);
      setStaged((statusRes as any).staged || []);
      setUnstaged((statusRes as any).unstaged || []);
      setUntracked((statusRes as any).untracked || []);
      setClean((statusRes as any).clean ?? true);
      setCommits((commitsRes as any).commits || []);
    } catch (e: any) {
      setErr(String(e?.message || e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [callStatus, callCommits]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchAll();
  }, [fetchAll]);

  const onStage = useCallback(async (paths: string[]) => {
    try { await callStage({ paths }); await fetchAll(); } catch { /* ignore */ }
  }, [callStage, fetchAll]);

  const onUnstage = useCallback(async (paths: string[]) => {
    try { await callUnstage({ paths }); await fetchAll(); } catch { /* ignore */ }
  }, [callUnstage, fetchAll]);

  const styles = useMemo(() => ({
    screen: {
      flex: 1,
      backgroundColor: C.bg,
      padding: compact ? 12 : 20,
      paddingBottom: compact ? 16 : 20,
      gap: compact ? 12 : 12,
    },
    title: { color: C.text, fontSize: compact ? 22 : 24, fontWeight: "700" as const },
    subtitle: { color: C.textSec, fontSize: compact ? 13 : 12, marginTop: 4 },
    tabRow: { flexDirection: "row" as const, backgroundColor: C.s1, borderRadius: 14, padding: 4, gap: 4 },
    tabBtn: (active: boolean) => ({
      flex: 1, minHeight: 44, paddingVertical: 10, borderRadius: 10,
      backgroundColor: active ? C.accent : "transparent",
      alignItems: "center" as const, justifyContent: "center" as const,
    }),
    tabText: (active: boolean) => ({
      color: active ? C.bg : C.textSec, fontSize: compact ? 14 : 13,
      fontWeight: active ? ("700" as const) : ("500" as const),
    }),
    list: { gap: compact ? 10 : 8, paddingBottom: 24, flexGrow: 1 as const },
    section: { color: C.textSec, fontSize: 12, fontWeight: "600" as const, marginTop: 8, marginBottom: 4, textTransform: "uppercase" as const, letterSpacing: 0.5 },
    emptyBox: {
      backgroundColor: C.s1, borderRadius: 16, padding: 20,
      alignItems: "center" as const, gap: 8, minHeight: 100, justifyContent: "center" as const,
    },
    refreshBtn: {
      backgroundColor: C.s2, paddingHorizontal: compact ? 16 : 14,
      minHeight: 44, borderRadius: 12,
      justifyContent: "center" as const, alignItems: "center" as const,
    },
    branchBadge: {
      backgroundColor: C.s2, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20,
    },
  }), [compact]);

  const totalChanges = staged.length + unstaged.length + untracked.length;

  return (
    <View style={styles.screen}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Git Status</Text>
          <Text style={styles.subtitle}>
            {branch ? `branch: ${branch}` : "not a git repo"}
            {ahead > 0 ? ` • ${ahead} ahead` : ""}
            {behind > 0 ? ` • ${behind} behind` : ""}
            {clean ? " • clean" : ` • ${totalChanges} changes`}
          </Text>
        </View>
        <TouchableOpacity onPress={onRefresh} style={styles.refreshBtn} activeOpacity={0.7}>
          <Text style={{ color: C.text, fontSize: 14, fontWeight: "600" }}>{refreshing ? "…" : "↻"}</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.tabRow}>
        <TouchableOpacity style={styles.tabBtn(tab === "status")} onPress={() => setTab("status")} activeOpacity={0.7}>
          <Text style={styles.tabText(tab === "status")}>Changes ({totalChanges})</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.tabBtn(tab === "commits")} onPress={() => setTab("commits")} activeOpacity={0.7}>
          <Text style={styles.tabText(tab === "commits")}>Commits ({commits.length})</Text>
        </TouchableOpacity>
      </View>

      {err ? (
        <View style={{ backgroundColor: C.s1, borderRadius: 12, padding: 14 }}>
          <Text style={{ color: C.coral, fontSize: 13 }}>{err}</Text>
        </View>
      ) : null}

      {loading && !refreshing ? (
        <View style={styles.emptyBox}>
          <Text style={{ color: C.textSec, fontSize: 14 }}>Loading git status…</Text>
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.accent} colors={[C.accent]} />}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {tab === "status" ? (
          <>
            {staged.length > 0 && (
              <>
                <Text style={styles.section}>Staged</Text>
                {staged.map((f) => (
                  <FileRow key={`s-${f.path}`} file={f} compact={compact} onStage={() => {}} onUnstage={() => onUnstage([f.path])} />
                ))}
              </>
            )}
            {unstaged.length > 0 && (
              <>
                <Text style={styles.section}>Modified</Text>
                {unstaged.map((f) => (
                  <FileRow key={`u-${f.path}`} file={f} compact={compact} onStage={() => onStage([f.path])} onUnstage={() => {}} />
                ))}
              </>
            )}
            {untracked.length > 0 && (
              <>
                <Text style={styles.section}>Untracked</Text>
                {untracked.map((f) => (
                  <FileRow key={`t-${f.path}`} file={f} compact={compact} onStage={() => onStage([f.path])} onUnstage={() => {}} />
                ))}
              </>
            )}
            {totalChanges === 0 && !loading && (
              <View style={styles.emptyBox}>
                <Text style={{ color: C.text, fontSize: 15, fontWeight: "700" }}>Working tree clean</Text>
                <Text style={{ color: C.textSec, fontSize: 13, textAlign: "center" }}>No staged, unstaged, or untracked files.</Text>
              </View>
            )}
          </>
        ) : (
          <>
            {commits.length === 0 && !loading ? (
              <View style={styles.emptyBox}>
                <Text style={{ color: C.text, fontSize: 15, fontWeight: "700" }}>No commits</Text>
                <Text style={{ color: C.textSec, fontSize: 13 }}>This repository has no commits yet.</Text>
              </View>
            ) : (
              commits.map((c) => <CommitRow key={c.hash} commit={c} compact={compact} />)
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}
