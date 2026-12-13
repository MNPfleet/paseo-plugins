import { useRpc } from "@getpaseo/plugin/client";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { copyText, useToast } from "@getpaseo/plugin/client/react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import {
  paperclipAgentsMeRpc,
  paperclipAttachmentsListRpc,
  paperclipBoardRpc,
  paperclipChildrenListRpc,
  paperclipCommentAddRpc,
  paperclipCommentsListRpc,
  paperclipConfigGetRpc,
  paperclipConfigSetRpc,
  paperclipDocumentsListRpc,
  paperclipGoalsListRpc,
  paperclipHealthRpc,
  paperclipHeartbeatContextRpc,
  paperclipInboxRpc,
  paperclipIssueCheckoutRpc,
  paperclipIssueCreateRpc,
  paperclipIssueGetRpc,
  paperclipIssueReleaseRpc,
  paperclipIssueUpdateRpc,
  paperclipProjectsListRpc,
  paperclipWorkProductsListRpc,
} from "../shared/paperclip";
import { openExternal } from "./web";

type Issue = Record<string, unknown> & {
  id?: string;
  identifier?: string;
  title?: string;
  status?: string;
  priority?: string;
  description?: string;
  projectId?: string;
  parentId?: string;
};

type Tab = "board" | "mine" | "search" | "browser" | "settings";
type DetailTab = "overview" | "comments" | "files";

const STATUS_ORDER = ["todo", "in_progress", "in_review", "blocked", "done", "backlog", "cancelled"] as const;
const STATUS_LABEL: Record<string, string> = {
  todo: "To do",
  in_progress: "In progress",
  in_review: "In review",
  blocked: "Blocked",
  done: "Done",
  backlog: "Backlog",
  cancelled: "Cancelled",
};

function str(v: unknown, fallback = ""): string {
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  return fallback;
}

function priorityColor(p: string | undefined, theme: PluginSurfaceProps["theme"]): string {
  const c = theme.colors as unknown as Record<string, string>;
  switch (p) {
    case "critical": return c.statusDanger ?? "#ef4444";
    case "high": return "#f59e0b";
    case "medium": return theme.colors.accent;
    default: return theme.colors.foregroundMuted;
  }
}

function IssueCard({ issue, theme, onOpen }: { issue: Issue; theme: PluginSurfaceProps["theme"]; onOpen: (id: string) => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${str(issue.identifier ?? issue.id)}`}
      onPress={() => onOpen(str(issue.id))}
      style={{ backgroundColor: theme.colors.surface1, borderRadius: 10, padding: 12, gap: 6, borderWidth: 1, borderColor: theme.colors.border }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: priorityColor(str(issue.priority), theme) }} />
        <Text style={{ color: theme.colors.foreground, fontWeight: "600", flex: 1, fontSize: 14 }} numberOfLines={1}>
          {str(issue.identifier)} {str(issue.title, "(no title)")}
        </Text>
      </View>
      {str(issue.description) ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={2}>
          {str(issue.description).slice(0, 180)}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
        <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: theme.colors.surface2, borderWidth: 1, borderColor: theme.colors.border }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{STATUS_LABEL[str(issue.status)] ?? str(issue.status)}</Text>
        </View>
        {str(issue.priority) ? (
          <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: theme.colors.surface2, borderWidth: 1, borderColor: theme.colors.border }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{str(issue.priority)}</Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

export function PaperclipSurface({ theme, layout }: PluginSurfaceProps) {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("board");
  const [detailTab, setDetailTab] = useState<DetailTab>("overview");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [boardQuery, setBoardQuery] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ done: true, backlog: true, cancelled: true });
  const [newComment, setNewComment] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [cfgUrl, setCfgUrl] = useState("https://192.168.1.157:3443");
  const [cfgKey, setCfgKey] = useState("");
  const [cfgCompany, setCfgCompany] = useState("");

  const configGet = useRpc(paperclipConfigGetRpc);
  const configSet = useRpc(paperclipConfigSetRpc);
  const healthRpc = useRpc(paperclipHealthRpc);
  const meRpc = useRpc(paperclipAgentsMeRpc);
  const boardRpc = useRpc(paperclipBoardRpc);
  const inboxRpc = useRpc(paperclipInboxRpc);
  const issueGetRpc = useRpc(paperclipIssueGetRpc);
  const heartbeatRpc = useRpc(paperclipHeartbeatContextRpc);
  const commentsListRpc = useRpc(paperclipCommentsListRpc);
  const commentAddRpc = useRpc(paperclipCommentAddRpc);
  const checkoutRpc = useRpc(paperclipIssueCheckoutRpc);
  const releaseRpc = useRpc(paperclipIssueReleaseRpc);
  const updateRpc = useRpc(paperclipIssueUpdateRpc);
  const createRpc = useRpc(paperclipIssueCreateRpc);
  const projectsRpc = useRpc(paperclipProjectsListRpc);
  const goalsRpc = useRpc(paperclipGoalsListRpc);
  const documentsRpc = useRpc(paperclipDocumentsListRpc);
  const workProductsRpc = useRpc(paperclipWorkProductsListRpc);
  const childrenRpc = useRpc(paperclipChildrenListRpc);
  const attachmentsRpc = useRpc(paperclipAttachmentsListRpc);

  const configQ = useQuery({ queryKey: ["paperclip-config"], queryFn: () => configGet({}) });
  const hasKey = !!configQ.data?.hasKey;
  const healthQ = useQuery({ queryKey: ["paperclip-health"], queryFn: () => healthRpc({}), enabled: hasKey });
  const meQ = useQuery({ queryKey: ["paperclip-me"], queryFn: () => meRpc({}), enabled: hasKey });
  const boardQ = useQuery({ queryKey: ["paperclip-board"], queryFn: () => boardRpc({ limit: 200 }), enabled: hasKey, refetchInterval: 30000 });
  const projectsQ = useQuery({ queryKey: ["paperclip-projects"], queryFn: () => projectsRpc({}), enabled: hasKey });
  const goalsQ = useQuery({ queryKey: ["paperclip-goals"], queryFn: () => goalsRpc({}), enabled: hasKey });
  const inboxQ = useQuery({ queryKey: ["paperclip-inbox"], queryFn: () => inboxRpc({ limit: 40 }), enabled: hasKey, refetchInterval: 30000 });

  const issueQ = useQuery({ queryKey: ["paperclip-issue", selectedId], queryFn: () => issueGetRpc({ issueId: selectedId! }), enabled: !!selectedId && hasKey });
  const heartbeatQ = useQuery({ queryKey: ["paperclip-heartbeat", selectedId], queryFn: () => heartbeatRpc({ issueId: selectedId! }), enabled: !!selectedId && hasKey && detailTab === "overview" });
  const commentsQ = useQuery({ queryKey: ["paperclip-comments", selectedId], queryFn: () => commentsListRpc({ issueId: selectedId! }), enabled: !!selectedId && hasKey });
  const documentsQ = useQuery({ queryKey: ["paperclip-docs", selectedId], queryFn: () => documentsRpc({ issueId: selectedId! }), enabled: !!selectedId && hasKey && detailTab === "files" });
  const workProductsQ = useQuery({ queryKey: ["paperclip-workproducts", selectedId], queryFn: () => workProductsRpc({ issueId: selectedId! }), enabled: !!selectedId && hasKey && detailTab === "files" });
  const childrenQ = useQuery({ queryKey: ["paperclip-children", selectedId], queryFn: () => childrenRpc({ issueId: selectedId! }), enabled: !!selectedId && hasKey && detailTab === "overview" });
  const attachmentsQ = useQuery({ queryKey: ["paperclip-attachments", selectedId], queryFn: () => attachmentsRpc({ issueId: selectedId! }), enabled: !!selectedId && hasKey && detailTab === "files" });

  const configSetMut = useMutation({
    mutationFn: configSet,
    onSuccess: (res) => {
      if (res.ok) {
        setCfgKey("");
        qc.invalidateQueries({ queryKey: ["paperclip-config"] });
        qc.invalidateQueries({ queryKey: ["paperclip-health"] });
        qc.invalidateQueries({ queryKey: ["paperclip-board"] });
        qc.invalidateQueries({ queryKey: ["paperclip-inbox"] });
        toast.show("Connected — relay path active", { variant: "success" });
      } else {
        toast.error(res.message);
      }
    },
    onError: (e) => toast.error(String((e as Error).message ?? e)),
  });
  const commentMut = useMutation({ mutationFn: commentAddRpc, onSuccess: () => { setNewComment(""); qc.invalidateQueries({ queryKey: ["paperclip-comments", selectedId] }); } });
  const updateMut = useMutation({ mutationFn: updateRpc, onSuccess: () => { qc.invalidateQueries({ queryKey: ["paperclip-board"] }); qc.invalidateQueries({ queryKey: ["paperclip-inbox"] }); qc.invalidateQueries({ queryKey: ["paperclip-issue", selectedId] }); } });
  const checkoutMut = useMutation({ mutationFn: checkoutRpc, onSuccess: () => { qc.invalidateQueries({ queryKey: ["paperclip-board"] }); qc.invalidateQueries({ queryKey: ["paperclip-issue", selectedId] }); } });
  const releaseMut = useMutation({ mutationFn: releaseRpc, onSuccess: () => { qc.invalidateQueries({ queryKey: ["paperclip-board"] }); qc.invalidateQueries({ queryKey: ["paperclip-issue", selectedId] }); } });
  const createMut = useMutation({ mutationFn: createRpc, onSuccess: () => { setNewTitle(""); setNewDesc(""); setShowCreate(false); qc.invalidateQueries({ queryKey: ["paperclip-board"] }); qc.invalidateQueries({ queryKey: ["paperclip-inbox"] }); } });

  const s = useMemo(
    () => ({
      screen: { flex: 1, backgroundColor: theme.colors.surface0, padding: layout.compact ? 12 : 16, gap: 10 },
      title: { color: theme.colors.foreground, fontSize: layout.compact ? 18 : 22, fontWeight: "700" as const },
      subtitle: { color: theme.colors.foregroundMuted, fontSize: 12 },
      card: { backgroundColor: theme.colors.surface1, borderRadius: 10, padding: 12, gap: 8, borderWidth: 1, borderColor: theme.colors.border },
      row: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, flexWrap: "wrap" as const },
      tabBar: { flexDirection: "row" as const, gap: 4, backgroundColor: theme.colors.surface1, borderRadius: 10, padding: 4, borderWidth: 1, borderColor: theme.colors.border },
      tabActive: { flex: 1, paddingVertical: 9, borderRadius: 7, backgroundColor: theme.colors.accent, alignItems: "center" as const },
      tabInactive: { flex: 1, paddingVertical: 9, borderRadius: 7, alignItems: "center" as const },
      tabActiveText: { color: theme.colors.accentForeground, fontWeight: "600" as const, fontSize: 12 },
      tabInactiveText: { color: theme.colors.foregroundMuted, fontSize: 12 },
      chipActive: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: theme.colors.accent },
      chipInactive: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: theme.colors.surface1, borderWidth: 1, borderColor: theme.colors.border },
      chipActiveText: { color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" as const },
      chipInactiveText: { color: theme.colors.foregroundMuted, fontSize: 12 },
      sectionTitle: { color: theme.colors.foreground, fontWeight: "700" as const, fontSize: 14 },
      count: { color: theme.colors.foregroundMuted, fontSize: 12 },
      button: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 8, backgroundColor: theme.colors.accent, alignItems: "center" as const },
      buttonText: { color: theme.colors.accentForeground, fontWeight: "600" as const, fontSize: 13 },
      ghostButton: { paddingVertical: 9, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1, alignItems: "center" as const },
      ghostText: { color: theme.colors.foreground, fontSize: 13 },
      input: { backgroundColor: theme.colors.surface1, color: theme.colors.foreground, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
      muted: { color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 },
      error: { color: theme.colors.statusDanger, fontSize: 12 },
      divider: { height: 1, backgroundColor: theme.colors.border },
      dot: (c: string) => ({ width: 8, height: 8, borderRadius: 4, backgroundColor: c }),
      lock: { color: theme.colors.statusSuccess, fontSize: 12, fontWeight: "600" as const },
    }),
    [theme, layout.compact],
  );

  const allIssues: Issue[] = useMemo(() => {
    const raw = (boardQ.data?.issues as Issue[]) ?? [];
    let list = raw;
    if (projectFilter) list = list.filter((x) => str(x.projectId) === projectFilter);
    if (boardQuery.trim()) {
      const q = boardQuery.trim().toLowerCase();
      list = list.filter((x) => `${str(x.identifier)} ${str(x.title)} ${str(x.description)}`.toLowerCase().includes(q));
    }
    return list;
  }, [boardQ.data, projectFilter, boardQuery]);

  const searchResults: Issue[] = useMemo(() => {
    const raw = (boardQ.data?.issues as Issue[]) ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return raw.filter((x) => `${str(x.identifier)} ${str(x.title)} ${str(x.description)} ${str(x.status)}`.toLowerCase().includes(q)).slice(0, 50);
  }, [boardQ.data, searchQuery]);

  const inboxIssues: Issue[] = (inboxQ.data?.issues as Issue[]) ?? [];
  const projects = (projectsQ.data?.projects as Record<string, unknown>[]) ?? [];
  const goals = (goalsQ.data?.goals as Record<string, unknown>[]) ?? [];
  const selectedIssue = (issueQ.data?.issue as Issue | null) ?? (allIssues.find((x) => str(x.id) === selectedId) as Issue | undefined);
  const comments = (commentsQ.data?.comments as Record<string, unknown>[]) ?? [];
  const documents = (documentsQ.data?.documents as Record<string, unknown>[]) ?? [];
  const workProducts = (workProductsQ.data?.workProducts as Record<string, unknown>[]) ?? [];
  const children = (childrenQ.data?.children as Record<string, unknown>[]) ?? [];
  const attachments = (attachmentsQ.data?.attachments as Record<string, unknown>[]) ?? [];
  const relayOk = hasKey && !boardQ.data?.error;
  const connDot = !hasKey ? "#6b7280" : boardQ.data?.error ? "#ef4444" : "#22c55e";
  const browserUrl = configQ.data?.apiUrl ?? "https://192.168.1.157:3443";

  function openIssue(id: string) {
    setSelectedId(id);
    setDetailTab("overview");
  }

  async function openInBrowser() {
    try {
      await openExternal(browserUrl);
    } catch {
      toast.error("Could not open. Copy the URL and paste it in your browser.");
    }
  }

  // ---------- detail ----------
  if (selectedId) {
    return (
      <View style={s.screen}>
        <View style={s.row}>
          <Pressable accessibilityRole="button" style={s.ghostButton} onPress={() => setSelectedId(null)}>
            <Text style={s.ghostText}>← Back</Text>
          </Pressable>
          <View style={{ flex: 1 }} />
          <Pressable accessibilityRole="button" style={s.ghostButton} onPress={() => issueQ.refetch()}>
            <Text style={s.ghostText}>Refresh</Text>
          </Pressable>
        </View>
        {issueQ.isLoading ? <Text style={s.muted}>Loading issue…</Text> : null}
        {issueQ.data?.error ? <Text style={s.error}>{str(issueQ.data.error)}</Text> : null}
        {selectedIssue ? (
          <View style={[s.card, { gap: 6 }]}>
            <Text style={[s.title, { fontSize: layout.compact ? 16 : 18 }]}>{str(selectedIssue.title ?? selectedIssue.identifier)}</Text>
            <Text style={s.muted}>{str(selectedIssue.identifier)} • {STATUS_LABEL[str(selectedIssue.status)] ?? str(selectedIssue.status)} • {str(selectedIssue.priority) || "no priority"}</Text>
            {str(selectedIssue.description) ? (
              <Text style={{ color: theme.colors.foreground, lineHeight: 18, fontSize: 13 }}>{str(selectedIssue.description)}</Text>
            ) : (
              <Text style={s.muted}>No description</Text>
            )}
          </View>
        ) : null}
        <View style={s.tabBar}>
          {(["overview", "comments", "files"] as DetailTab[]).map((t) => (
            <Pressable key={t} style={detailTab === t ? s.tabActive : s.tabInactive} onPress={() => setDetailTab(t)}>
              <Text style={detailTab === t ? s.tabActiveText : s.tabInactiveText}>
                {t === "overview" ? "Overview" : t === "comments" ? `Comments (${comments.length})` : "Docs & files"}
              </Text>
            </Pressable>
          ))}
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 10, paddingBottom: 24 }}>
          {detailTab === "overview" ? (
            <View style={{ gap: 10 }}>
              <View style={[s.card, { gap: 8 }]}>
                <Text style={s.sectionTitle}>Actions 🔒 relay</Text>
                <View style={s.row}>
                  <Pressable style={s.button} onPress={() => checkoutMut.mutate({ issueId: selectedId })}>
                    <Text style={s.buttonText}>Checkout</Text>
                  </Pressable>
                  <Pressable style={s.ghostButton} onPress={() => releaseMut.mutate({ issueId: selectedId })}>
                    <Text style={s.ghostText}>Release</Text>
                  </Pressable>
                </View>
                <View style={s.row}>
                  {(["todo", "in_progress", "in_review", "blocked", "done"] as const).map((st) => (
                    <Pressable key={st} style={s.ghostButton} onPress={() => updateMut.mutate({ issueId: selectedId, status: st })}>
                      <Text style={s.ghostText}>{STATUS_LABEL[st]}</Text>
                    </Pressable>
                  ))}
                </View>
                <View style={s.row}>
                  {(["critical", "high", "medium", "low"] as const).map((p) => (
                    <Pressable key={p} style={s.ghostButton} onPress={() => updateMut.mutate({ issueId: selectedId, priority: p })}>
                      <Text style={s.ghostText}>{p}</Text>
                    </Pressable>
                  ))}
                </View>
                {checkoutMut.data?.error ? <Text style={s.error}>checkout: {str(checkoutMut.data.error)}</Text> : null}
                {updateMut.data?.error ? <Text style={s.error}>update: {str(updateMut.data.error)}</Text> : null}
                {releaseMut.data?.error ? <Text style={s.error}>release: {str(releaseMut.data.error)}</Text> : null}
              </View>
              {heartbeatQ.data?.context ? (
                <View style={s.card}>
                  <Text style={s.sectionTitle}>Context</Text>
                  <Text style={s.muted} numberOfLines={12}>{JSON.stringify(heartbeatQ.data.context, null, 2).slice(0, 1500)}</Text>
                </View>
              ) : null}
              <View style={s.card}>
                <Text style={s.sectionTitle}>Sub-tasks ({children.length})</Text>
                {children.map((c, i) => (
                  <Pressable key={str((c as { id?: unknown }).id, String(i))} style={{ paddingVertical: 6 }} onPress={() => openIssue(str((c as { id?: unknown }).id))}>
                    <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>
                      {str((c as { identifier?: unknown }).identifier)} {str((c as { title?: unknown }).title)}
                    </Text>
                  </Pressable>
                ))}
                {children.length === 0 ? <Text style={s.muted}>No children.</Text> : null}
              </View>
            </View>
          ) : null}
          {detailTab === "comments" ? (
            <View style={[s.card, { gap: 8 }]}>
              <Text style={s.sectionTitle}>Comments ({comments.length})</Text>
              {comments.map((c, idx) => (
                <View key={str((c as { id?: unknown }).id, String(idx))} style={{ backgroundColor: theme.colors.surface2, borderRadius: 8, padding: 10, gap: 4 }}>
                  <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 17 }}>
                    {str((c as { body?: unknown }).body ?? (c as { text?: unknown }).text, JSON.stringify(c).slice(0, 600))}
                  </Text>
                  <Text style={s.muted} numberOfLines={1}>{str((c as { createdAt?: unknown }).createdAt ?? (c as { created_at?: unknown }).created_at)}</Text>
                </View>
              ))}
              {comments.length === 0 ? <Text style={s.muted}>No comments yet.</Text> : null}
              <TextInput
                style={[s.input, { minHeight: 70, textAlignVertical: "top" }]}
                placeholder="Add comment (markdown)…"
                placeholderTextColor={theme.colors.foregroundMuted}
                value={newComment}
                onChangeText={setNewComment}
                multiline
              />
              <Pressable
                style={[s.button, !newComment.trim() || commentMut.isPending ? { opacity: 0.5 } : null]}
                disabled={!newComment.trim() || commentMut.isPending}
                onPress={() => commentMut.mutate({ issueId: selectedId, body: newComment.trim() })}
              >
                <Text style={s.buttonText}>{commentMut.isPending ? "Sending…" : "Post comment"}</Text>
              </Pressable>
            </View>
          ) : null}
          {detailTab === "files" ? (
            <View style={{ gap: 10 }}>
              <View style={s.card}>
                <Text style={s.sectionTitle}>Documents ({documents.length})</Text>
                {documents.map((d, i) => (
                  <Text key={i} style={{ color: theme.colors.foreground, fontSize: 13 }}>{str((d as { title?: unknown }).title ?? (d as { key?: unknown }).key, `doc ${i + 1}`)}</Text>
                ))}
                {documents.length === 0 ? <Text style={s.muted}>No documents.</Text> : null}
              </View>
              <View style={s.card}>
                <Text style={s.sectionTitle}>Work products ({workProducts.length})</Text>
                {workProducts.map((w, i) => (
                  <Text key={i} style={{ color: theme.colors.foreground, fontSize: 13 }} numberOfLines={2}>
                    {str((w as { kind?: unknown }).kind)} — {str((w as { title?: unknown }).title ?? (w as { url?: unknown }).url, `item ${i + 1}`)}
                  </Text>
                ))}
                {workProducts.length === 0 ? <Text style={s.muted}>None.</Text> : null}
              </View>
              <View style={s.card}>
                <Text style={s.sectionTitle}>Attachments ({attachments.length})</Text>
                {attachments.map((a, i) => (
                  <Text key={i} style={{ color: theme.colors.foreground, fontSize: 13 }} numberOfLines={1}>
                    {str((a as { filename?: unknown }).filename ?? (a as { name?: unknown }).name, `file ${i + 1}`)}
                  </Text>
                ))}
                {attachments.length === 0 ? <Text style={s.muted}>None.</Text> : null}
              </View>
            </View>
          ) : null}
        </ScrollView>
      </View>
    );
  }

  // ---------- main ----------
  return (
    <View style={s.screen}>
      <View style={s.row}>
        <View style={s.dot(connDot)} />
        <Text style={s.title}>Paperclip</Text>
        <View style={{ flex: 1 }} />
        <Pressable accessibilityRole="button" style={s.ghostButton} onPress={() => { boardQ.refetch(); inboxQ.refetch(); }}>
          <Text style={s.ghostText}>Refresh</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={s.button} onPress={() => setShowCreate((v) => !v)}>
          <Text style={s.buttonText}>{showCreate ? "Cancel" : "+ New"}</Text>
        </Pressable>
      </View>
      <View style={s.row}>
        <Text style={s.lock}>🔒 relay-encrypted</Text>
        <Text style={s.subtitle}>
          {meQ.data?.agent ? `${str((meQ.data.agent as { displayName?: unknown }).displayName ?? (meQ.data.agent as { shortName?: unknown }).shortName)} • ` : ""}
          {boardQ.data ? `${boardQ.data.total ?? allIssues.length} issues` : str(configQ.data?.status ?? "loading…")}
        </Text>
      </View>
      {boardQ.data?.error ? <Text style={s.error}>{str(boardQ.data.error).slice(0, 160)}</Text> : null}

      <View style={s.tabBar}>
        {(["board", "mine", "search", "browser", "settings"] as Tab[]).map((t) => (
          <Pressable key={t} accessibilityRole="tab" style={tab === t ? s.tabActive : s.tabInactive} onPress={() => setTab(t)}>
            <Text style={tab === t ? s.tabActiveText : s.tabInactiveText}>
              {t === "board" ? "Board" : t === "mine" ? `Mine (${inboxIssues.length})` : t === "search" ? "Search" : t === "browser" ? "Browser" : "Settings"}
            </Text>
          </Pressable>
        ))}
      </View>

      {showCreate && tab !== "settings" && tab !== "browser" ? (
        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.sectionTitle}>New issue 🔒</Text>
          <TextInput style={s.input} placeholder="Title" placeholderTextColor={theme.colors.foregroundMuted} value={newTitle} onChangeText={setNewTitle} />
          <TextInput style={[s.input, { minHeight: 56, textAlignVertical: "top" }]} placeholder="Description (optional)" placeholderTextColor={theme.colors.foregroundMuted} value={newDesc} onChangeText={setNewDesc} multiline />
          <View style={s.row}>
            <Pressable style={[s.button, !newTitle.trim() || createMut.isPending ? { opacity: 0.5 } : null]} disabled={!newTitle.trim() || createMut.isPending} onPress={() => createMut.mutate({ title: newTitle.trim(), description: newDesc.trim() || undefined })}>
              <Text style={s.buttonText}>Create</Text>
            </Pressable>
            <Pressable style={s.ghostButton} onPress={() => setShowCreate(false)}>
              <Text style={s.ghostText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 10, paddingBottom: 24 }}>
        {!hasKey ? (
          <View style={s.card}>
            <Text style={s.sectionTitle}>Not connected</Text>
            <Text style={s.muted}>Board, Mine and Search run daemon-side over the Paseo relay (E2E) — the phone never touches Paperclip directly. Save the connection once in Settings.</Text>
            <Pressable style={s.button} onPress={() => setTab("settings")}>
              <Text style={s.buttonText}>Open Settings →</Text>
            </Pressable>
          </View>
        ) : null}

        {tab === "board" && hasKey ? (
          <View style={{ gap: 10 }}>
            <TextInput style={s.input} placeholder="Filter board…" placeholderTextColor={theme.colors.foregroundMuted} value={boardQuery} onChangeText={setBoardQuery} autoCapitalize="none" autoCorrect={false} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              <Pressable style={projectFilter === null ? s.chipActive : s.chipInactive} onPress={() => setProjectFilter(null)}>
                <Text style={projectFilter === null ? s.chipActiveText : s.chipInactiveText}>All</Text>
              </Pressable>
              {projects.map((p, i) => {
                const id = str((p as { id?: unknown }).id);
                const name = str((p as { name?: unknown }).name ?? (p as { title?: unknown }).title, id.slice(0, 8));
                return (
                  <Pressable key={id || i} style={projectFilter === id ? s.chipActive : s.chipInactive} onPress={() => setProjectFilter(id)}>
                    <Text style={projectFilter === id ? s.chipActiveText : s.chipInactiveText}>{name}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            {goals.length > 0 ? <Text style={s.muted}>{goals.length} goals in workspace</Text> : null}
            {boardQ.isLoading ? <Text style={s.muted}>Loading board over relay…</Text> : null}
            {STATUS_ORDER.map((st) => {
              const items = allIssues.filter((x) => str(x.status) === st);
              if (st !== "todo" && st !== "in_progress" && st !== "in_review" && items.length === 0) return null;
              const isCollapsed = !!collapsed[st];
              return (
                <View key={st} style={{ gap: 6 }}>
                  <Pressable style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 }} onPress={() => setCollapsed((c) => ({ ...c, [st]: !c[st] }))}>
                    <Text style={s.sectionTitle}>{isCollapsed ? "▸" : "▾"} {STATUS_LABEL[st]}</Text>
                    <Text style={s.count}>{items.length}</Text>
                  </Pressable>
                  {!isCollapsed ? (
                    <View style={{ gap: 8 }}>
                      {items.length === 0 ? <Text style={s.muted}>Empty</Text> : null}
                      {items.map((iss) => (
                        <IssueCard key={str(iss.id)} issue={iss} theme={theme} onOpen={openIssue} />
                      ))}
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : null}

        {tab === "mine" && hasKey ? (
          <View style={{ gap: 8 }}>
            <Text style={s.sectionTitle}>My work ({inboxIssues.length}) 🔒</Text>
            {inboxQ.isLoading ? <Text style={s.muted}>Loading…</Text> : null}
            {inboxQ.data?.error ? <Text style={s.error}>{str(inboxQ.data.error)}</Text> : null}
            {inboxIssues.map((iss) => (
              <IssueCard key={str(iss.id ?? iss.identifier)} issue={iss} theme={theme} onOpen={openIssue} />
            ))}
            {inboxIssues.length === 0 && !inboxQ.isLoading ? <Text style={s.muted}>Nothing assigned.</Text> : null}
          </View>
        ) : null}

        {tab === "search" && hasKey ? (
          <View style={{ gap: 8 }}>
            <TextInput style={s.input} placeholder="Search title, id, description…" placeholderTextColor={theme.colors.foregroundMuted} value={searchQuery} onChangeText={setSearchQuery} autoCapitalize="none" autoCorrect={false} />
            <Text style={s.muted}>{searchQuery.trim() ? `${searchResults.length} results` : "Type to search the board"}</Text>
            {searchResults.map((iss) => (
              <IssueCard key={str(iss.id)} issue={iss} theme={theme} onOpen={openIssue} />
            ))}
          </View>
        ) : null}

        {tab === "browser" ? (
          <View style={[s.card, { gap: 8 }]}>
            <Text style={s.sectionTitle}>Phone browser (HTTPS LAN) 🔒</Text>
            <Text style={s.muted}>Encrypted page via the daemon TLS proxy (:3443 → Paperclip). First visit: accept the cert warning once, or install the LAN CA (see Settings). Board/Mine/Search above stay on the Paseo relay path.</Text>
            <Text style={{ color: theme.colors.accent, fontSize: 14 }} selectable>{browserUrl}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Open Paperclip in phone browser" style={s.button} onPress={openInBrowser}>
              <Text style={s.buttonText}>Open Paperclip ↗</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              style={s.ghostButton}
              onPress={async () => {
                try {
                  await copyText(browserUrl);
                  toast.show("URL copied", { variant: "success" });
                } catch {
                  toast.error("Could not copy. Long-press the URL.");
                }
              }}
            >
              <Text style={s.ghostText}>Copy URL</Text>
            </Pressable>
            <Text style={s.muted}>Phone must be on the same Wi-Fi as this machine.</Text>
          </View>
        ) : null}

        {tab === "settings" ? (
          <View style={[s.card, { gap: 8 }]}>
            <Text style={s.sectionTitle}>Connection 🔒 relay path</Text>
            <Text style={s.muted}>Phone → Paseo relay (E2E) → daemon → Paperclip loopback. Key stored 600 on daemon, never leaves it except preview.</Text>
            <TextInput style={s.input} placeholder="API URL (https://192.168.1.157:3443)" placeholderTextColor={theme.colors.foregroundMuted} value={cfgUrl} onChangeText={setCfgUrl} autoCapitalize="none" autoCorrect={false} />
            <TextInput style={s.input} placeholder="API key (Board or Agent Bearer)" placeholderTextColor={theme.colors.foregroundMuted} value={cfgKey} onChangeText={setCfgKey} autoCapitalize="none" autoCorrect={false} secureTextEntry />
            <TextInput style={s.input} placeholder="Company ID (uuid)" placeholderTextColor={theme.colors.foregroundMuted} value={cfgCompany} onChangeText={setCfgCompany} autoCapitalize="none" autoCorrect={false} />
            <Pressable style={s.button} onPress={() => configSetMut.mutate({ apiUrl: cfgUrl.trim(), apiKey: cfgKey.trim(), companyId: cfgCompany.trim() })}>
              <Text style={s.buttonText}>{configSetMut.isPending ? "Saving…" : "Save"}</Text>
            </Pressable>
            <View style={s.divider} />
            <Text style={s.muted}>api: {str(configQ.data?.apiUrl)} • {str(configQ.data?.keyPreview ?? "no key")} • {str(configQ.data?.companyId)}</Text>
            <Text style={s.muted}>health: {healthQ.data ? (healthQ.data.ok ? `ok` : str(healthQ.data.error)) : "…"}</Text>
            <Text style={s.muted}>key: Paperclip web → Settings → API keys, or `npx paperclipai token board create --name paseo-mobile --never-expires -C &lt;company&gt;`</Text>
          </View>
        ) : null}
      </ScrollView>
      {relayOk && tab !== "browser" && tab !== "settings" ? <Text style={s.lock}>🔒 relay-encrypted path active</Text> : null}
    </View>
  );
}
