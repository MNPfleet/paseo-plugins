import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Linking, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import {
  paperclipStatus,
  paperclipDashboard,
  paperclipIssues,
  paperclipIssueDetail,
  paperclipUpdateIssue,
  paperclipAddComment,
  paperclipCreateIssue,
  paperclipAgents,
  paperclipAgentAction,
  paperclipApprovals,
  paperclipResolveApproval,
} from "../shared/paperclip";

type Tab = "board" | "tasks" | "agents" | "approvals";

// Full Paperclip web UI, reachable from the phone's browser on the same LAN.
// NOTE: 127.0.0.1 would point at the phone itself — the daemon's LAN IP is required.
// Update this if the daemon host's LAN IP changes (must also be in Paperclip's allowedHostnames).
const PAPERCLIP_FULL_UI_URL = "http://192.168.1.157:3100/";

const NEXT_STATUS: Record<string, string> = {
  todo: "in_progress",
  in_progress: "in_review",
  in_review: "done",
  blocked: "todo",
  backlog: "todo",
};

export function PaperclipSurface({ theme, layout }: PluginSurfaceProps) {
  const statusRpc = useRpc(paperclipStatus);
  const dashboardRpc = useRpc(paperclipDashboard);
  const issuesRpc = useRpc(paperclipIssues);
  const detailRpc = useRpc(paperclipIssueDetail);
  const updateRpc = useRpc(paperclipUpdateIssue);
  const commentRpc = useRpc(paperclipAddComment);
  const createRpc = useRpc(paperclipCreateIssue);
  const agentsRpc = useRpc(paperclipAgents);
  const agentActionRpc = useRpc(paperclipAgentAction);
  const approvalsRpc = useRpc(paperclipApprovals);
  const resolveApprovalRpc = useRpc(paperclipResolveApproval);

  const [tab, setTab] = useState<Tab>("board");
  const [status, setStatus] = useState<any>(null);
  const [dashboard, setDashboard] = useState<any>(null);
  const [issues, setIssues] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [approvals, setApprovals] = useState<any[]>([]);
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [wakeReason, setWakeReason] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [comments, setComments] = useState<any[]>([]);
  const [commentDraft, setCommentDraft] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const compact = layout.compact;

  const s = useMemo(
    () => ({
      screen: { flex: 1, padding: compact ? 16 : 24, gap: 12, backgroundColor: theme.colors.surface0 },
      title: { color: theme.colors.foreground, fontSize: compact ? 20 : 24, fontWeight: "700" as const },
      muted: { color: theme.colors.foregroundMuted, fontSize: 13 },
      card: {
        backgroundColor: theme.colors.surface1 ?? theme.colors.surface0,
        borderRadius: 10,
        padding: 12,
        gap: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
      row: { flexDirection: "row" as const, gap: 8, alignItems: "center" as const },
      tabBar: { flexDirection: "row" as const, gap: 8 },
      tabActive: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 8, backgroundColor: theme.colors.accent },
      tabInactive: {
        paddingVertical: 8,
        paddingHorizontal: 14,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1 ?? theme.colors.surface0,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
      tabTextActive: { color: theme.colors.accentForeground, fontWeight: "600" as const },
      tabTextInactive: { color: theme.colors.foreground },
      itemTitle: { color: theme.colors.foreground, fontSize: 15, fontWeight: "600" as const },
      badge: { paddingVertical: 2, paddingHorizontal: 8, borderRadius: 6, backgroundColor: theme.colors.surface2 },
      badgeText: { color: theme.colors.foreground, fontSize: 11, fontWeight: "600" as const },
      button: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 8, backgroundColor: theme.colors.accent },
      buttonText: { color: theme.colors.accentForeground, textAlign: "center" as const, fontWeight: "600" as const },
      secondaryButton: {
        paddingVertical: 10,
        paddingHorizontal: 14,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1 ?? theme.colors.surface0,
      },
      secondaryText: { color: theme.colors.foreground, textAlign: "center" as const },
      input: {
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 8,
        padding: 10,
        color: theme.colors.foreground,
        backgroundColor: theme.colors.surface1 ?? theme.colors.surface0,
      },
      error: { color: theme.colors.statusDanger, fontSize: 13 },
    }),
    [theme, compact],
  );

  const load = useCallback(async () => {
    setError(null);
    try {
      const st: any = await statusRpc({});
      setStatus(st);
      if (!st.configured) {
        setError(st.error ?? "Paperclip is not reachable from the daemon.");
        return;
      }
      const [dash, list]: any[] = await Promise.all([
        dashboardRpc({}).catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) })),
        issuesRpc({}).catch(() => ({ issues: [] })),
      ]);
      if (dash?.company) setDashboard(dash);
      if (Array.isArray(list?.issues)) setIssues(list.issues);
      const [ag, ap]: any[] = await Promise.all([
        agentsRpc({}).catch(() => ({ agents: [] })),
        approvalsRpc({}).catch(() => ({ approvals: [] })),
      ]);
      if (Array.isArray(ag?.agents)) setAgents(ag.agents);
      if (Array.isArray(ap?.approvals)) setApprovals(ap.approvals);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [statusRpc, dashboardRpc, issuesRpc, agentsRpc, approvalsRpc]);

  useEffect(() => {
    void load();
  }, [load]);

  const openIssue = useCallback(
    async (id: string) => {
      setSelectedId(id);
      setDetail(null);
      setComments([]);
      setBusy(`open-${id}`);
      try {
        const d: any = await detailRpc({ issueId: id });
        setDetail(d.issue);
        setComments(Array.isArray(d.comments) ? d.comments : []);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(null);
      }
    },
    [detailRpc],
  );

  const advance = useCallback(
    async (id: string, current: string) => {
      const next = NEXT_STATUS[current] ?? "in_progress";
      setBusy(`adv-${id}`);
      try {
        await updateRpc({ issueId: id, status: next as any });
        await load();
        if (selectedId === id) await openIssue(id);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(null);
      }
    },
    [updateRpc, load, selectedId, openIssue],
  );

  const postComment = useCallback(async () => {
    if (!selectedId || !commentDraft.trim()) return;
    setBusy("comment");
    try {
      await commentRpc({ issueId: selectedId, body: commentDraft.trim() });
      setCommentDraft("");
      await openIssue(selectedId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }, [commentRpc, selectedId, commentDraft, openIssue]);

  const createTask = useCallback(async () => {
    if (!newTitle.trim()) return;
    setBusy("create");
    try {
      const r: any = await createRpc({
        title: newTitle.trim(),
        description: newDescription.trim() || undefined,
      });
      setNewTitle("");
      setNewDescription("");
      setError(r?.message ?? null);
      await load();
      setTab("tasks");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }, [createRpc, newTitle, newDescription, load]);

  const runAgentAction = useCallback(
    async (agentId: string, action: "pause" | "resume" | "wakeup") => {
      setBusy(`${action}-${agentId}`);
      try {
        const r: any = await agentActionRpc({
          agentId,
          action,
          reason: action === "wakeup" && wakeReason.trim() ? wakeReason.trim() : undefined,
        });
        setError(r?.message ?? null);
        await load();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(null);
      }
    },
    [agentActionRpc, wakeReason, load],
  );

  const [decisionNote, setDecisionNote] = useState("");

  const decideApproval = useCallback(
    async (approvalId: string, decision: "approve" | "reject") => {
      setBusy(`${decision}-${approvalId}`);
      try {
        const r: any = await resolveApprovalRpc({
          approvalId,
          decision,
          note: decisionNote.trim() ? decisionNote.trim() : undefined,
        });
        setDecisionNote("");
        setError(r?.message ?? null);
        await load();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(null);
      }
    },
    [resolveApprovalRpc, decisionNote, load],
  );

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <View style={s.screen}>
        <Text style={s.title}>Paperclip</Text>
        {status ? (
          <Text style={s.muted}>
            {status.configured
              ? `Connected · ${status.baseUrl}${status.companyCount != null ? ` · ${status.companyCount} companies` : ""}`
              : `Not connected · ${status.baseUrl}`}
          </Text>
        ) : (
          <Text style={s.muted}>Connecting to Paperclip…</Text>
        )}
        {error ? <Text style={s.error}>{error}</Text> : null}

        <View style={s.tabBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Show board tab"
            onPress={() => setTab("board")}
            style={tab === "board" ? s.tabActive : s.tabInactive}
          >
            <Text style={tab === "board" ? s.tabTextActive : s.tabTextInactive}>Board</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Show tasks tab"
            onPress={() => setTab("tasks")}
            style={tab === "tasks" ? s.tabActive : s.tabInactive}
          >
            <Text style={tab === "tasks" ? s.tabTextActive : s.tabTextInactive}>Tasks</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Show agents tab"
            onPress={() => setTab("agents")}
            style={tab === "agents" ? s.tabActive : s.tabInactive}
          >
            <Text style={tab === "agents" ? s.tabTextActive : s.tabTextInactive}>Agents</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Show approvals tab"
            onPress={() => setTab("approvals")}
            style={tab === "approvals" ? s.tabActive : s.tabInactive}
          >
            <Text style={tab === "approvals" ? s.tabTextActive : s.tabTextInactive}>
              Approvals{approvals.length > 0 ? ` (${approvals.length})` : ""}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh Paperclip data"
            onPress={() => void load()}
            style={s.secondaryButton}
          >
            <Text style={s.secondaryText}>Refresh</Text>
          </Pressable>
        </View>

        {tab === "board" ? (
          <View style={s.card}>
            <Text style={s.itemTitle}>{dashboard?.company?.name ?? "Board overview"}</Text>
            <View style={s.row}>
              <View style={s.badge}>
                <Text style={s.badgeText}>open {dashboard?.stats?.open ?? "–"}</Text>
              </View>
              <View style={s.badge}>
                <Text style={s.badgeText}>doing {dashboard?.stats?.inProgress ?? "–"}</Text>
              </View>
              <View style={s.badge}>
                <Text style={s.badgeText}>blocked {dashboard?.stats?.blocked ?? "–"}</Text>
              </View>
            </View>
            <Text style={s.muted}>
              Agents active {dashboard?.stats?.agentsActive ?? "–"} · Approvals{" "}
              {dashboard?.stats?.pendingApprovals ?? "–"}
            </Text>
            {status && !status.configured ? (
              <Text style={s.muted}>
                Daemon env needed: PAPERCLIP_API_URL and PAPERCLIP_API_KEY (this Paperclip server runs in
                authenticated mode).
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open full Paperclip UI in browser"
              onPress={() => void Linking.openURL(PAPERCLIP_FULL_UI_URL)}
              style={s.button}
            >
              <Text style={s.buttonText}>Open full Paperclip UI ↗</Text>
            </Pressable>
            <Text style={s.muted}>
              Opens {PAPERCLIP_FULL_UI_URL} in your phone browser — same Wi-Fi/LAN required, log in with your
              board account.
            </Text>
          </View>
        ) : null}

        {tab === "tasks" && !selectedId ? (
          <View style={s.card}>
            <Text style={s.itemTitle}>New task</Text>
            <TextInput
              value={newTitle}
              onChangeText={setNewTitle}
              placeholder="Task title…"
              placeholderTextColor={theme.colors.foregroundMuted}
              style={s.input}
            />
            <TextInput
              value={newDescription}
              onChangeText={setNewDescription}
              placeholder="Description (optional)…"
              placeholderTextColor={theme.colors.foregroundMuted}
              multiline
              style={s.input}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Create task"
              disabled={busy === "create" || !newTitle.trim()}
              onPress={() => void createTask()}
              style={s.button}
            >
              <Text style={s.buttonText}>{busy === "create" ? "Creating…" : "Create task"}</Text>
            </Pressable>
          </View>
        ) : null}

        {tab === "agents" ? (
          <View style={{ gap: 8 }}>
            <TextInput
              value={wakeReason}
              onChangeText={setWakeReason}
              placeholder="Wake reason (optional, sent with wakeups)…"
              placeholderTextColor={theme.colors.foregroundMuted}
              style={s.input}
            />
            {agents.map((agent) => (
              <View key={agent.id} style={s.card}>
                <Text style={s.itemTitle}>{agent.name}</Text>
                <View style={s.row}>
                  <View style={s.badge}>
                    <Text style={s.badgeText}>{agent.status}</Text>
                  </View>
                </View>
                <View style={s.row}>
                  {agent.paused ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Resume agent ${agent.name}`}
                      disabled={busy === `resume-${agent.id}`}
                      onPress={() => void runAgentAction(agent.id, "resume")}
                      style={s.button}
                    >
                      <Text style={s.buttonText}>
                        {busy === `resume-${agent.id}` ? "Working…" : "Resume"}
                      </Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Pause agent ${agent.name}`}
                      disabled={busy === `pause-${agent.id}`}
                      onPress={() => void runAgentAction(agent.id, "pause")}
                      style={s.secondaryButton}
                    >
                      <Text style={s.secondaryText}>
                        {busy === `pause-${agent.id}` ? "Working…" : "Pause"}
                      </Text>
                    </Pressable>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Wake agent ${agent.name}`}
                    disabled={busy === `wakeup-${agent.id}`}
                    onPress={() => void runAgentAction(agent.id, "wakeup")}
                    style={s.secondaryButton}
                  >
                    <Text style={s.secondaryText}>
                      {busy === `wakeup-${agent.id}` ? "Working…" : "Wake"}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ))}
            {agents.length === 0 ? <Text style={s.muted}>No agents found.</Text> : null}
          </View>
        ) : null}

        {tab === "approvals" ? (
          <View style={{ gap: 8 }}>
            <TextInput
              value={decisionNote}
              onChangeText={setDecisionNote}
              placeholder="Decision note (optional, sent with approve/reject)…"
              placeholderTextColor={theme.colors.foregroundMuted}
              style={s.input}
            />
            {approvals.map((ap) => {
              const pending = !["approved", "rejected"].includes(String(ap.status).toLowerCase());
              return (
                <View key={ap.id} style={s.card}>
                  <Text style={s.itemTitle}>{ap.title}</Text>
                  <View style={s.row}>
                    <View style={s.badge}>
                      <Text style={s.badgeText}>{ap.type}</Text>
                    </View>
                    <View style={s.badge}>
                      <Text style={s.badgeText}>{ap.status}</Text>
                    </View>
                  </View>
                  {ap.description ? (
                    <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>{ap.description}</Text>
                  ) : null}
                  {Array.isArray(ap.meta) && ap.meta.length > 0 ? (
                    <Text style={s.muted}>{ap.meta.join(" · ")}</Text>
                  ) : null}
                  {ap.requestedBy || ap.createdAt ? (
                    <Text style={s.muted}>
                      {[ap.requestedBy ? `requested by ${ap.requestedBy}` : null, ap.createdAt ? ap.createdAt.slice(0, 16).replace("T", " ") : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  ) : null}
                  {Array.isArray(ap.linkedIssues) && ap.linkedIssues.length > 0 ? (
                    <View style={{ gap: 2 }}>
                      {ap.linkedIssues.map((li: any) => (
                        <Text key={li.id} style={s.muted}>
                          {li.identifier ? `${li.identifier} · ` : ""}
                          {li.title} ({li.status})
                        </Text>
                      ))}
                    </View>
                  ) : null}
                  {Array.isArray(ap.comments) && ap.comments.length > 0 ? (
                    <View style={{ gap: 2 }}>
                      {ap.comments.map((c: any, i: number) => (
                        <Text key={i} style={s.muted}>
                          {c.author ? `${c.author}: ` : ""}
                          {c.body}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                  {ap.decisionNote ? <Text style={s.muted}>Decision: {ap.decisionNote}</Text> : null}
                  {ap.decidedAt ? (
                    <Text style={s.muted}>
                      Decided {ap.decidedAt.slice(0, 16).replace("T", " ")}
                      {ap.decidedBy ? ` by ${ap.decidedBy}` : ""}
                    </Text>
                  ) : null}
                  {pending ? (
                    <View style={s.row}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Approve ${ap.title}`}
                        disabled={busy === `approve-${ap.id}`}
                        onPress={() => void decideApproval(ap.id, "approve")}
                        style={s.button}
                      >
                        <Text style={s.buttonText}>
                          {busy === `approve-${ap.id}` ? "Working…" : "Approve"}
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Reject ${ap.title}`}
                        disabled={busy === `reject-${ap.id}`}
                        onPress={() => void decideApproval(ap.id, "reject")}
                        style={s.secondaryButton}
                      >
                        <Text style={s.secondaryText}>
                          {busy === `reject-${ap.id}` ? "Working…" : "Reject"}
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              );
            })}
            {approvals.length === 0 ? <Text style={s.muted}>No approvals found.</Text> : null}
          </View>
        ) : null}

        {tab === "tasks" || selectedId ? (
          <View style={{ gap: 8 }}>
            {issues.map((issue) => (
              <Pressable
                key={issue.id}
                accessibilityRole="button"
                accessibilityLabel={`Open task ${issue.title}`}
                onPress={() => void openIssue(issue.id)}
                style={s.card}
              >
                <Text style={s.itemTitle}>
                  {issue.identifier ? `${issue.identifier} · ` : ""}
                  {issue.title}
                </Text>
                <View style={s.row}>
                  <View style={s.badge}>
                    <Text style={s.badgeText}>{issue.status}</Text>
                  </View>
                  {issue.priority ? (
                    <View style={s.badge}>
                      <Text style={s.badgeText}>{issue.priority}</Text>
                    </View>
                  ) : null}
                  {issue.assignee ? <Text style={s.muted}>@{issue.assignee}</Text> : null}
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Advance task ${issue.title}`}
                  disabled={busy === `adv-${issue.id}`}
                  onPress={() => void advance(issue.id, issue.status)}
                  style={s.secondaryButton}
                >
                  <Text style={s.secondaryText}>
                    {busy === `adv-${issue.id}` ? "Working…" : `Advance → ${NEXT_STATUS[issue.status] ?? "in_progress"}`}
                  </Text>
                </Pressable>
              </Pressable>
            ))}
            {issues.length === 0 ? <Text style={s.muted}>No open tasks found.</Text> : null}
          </View>
        ) : null}

        {selectedId && detail ? (
          <View style={s.card}>
            <Text style={s.itemTitle}>{detail.title ?? detail.identifier ?? selectedId}</Text>
            <Text style={s.muted}>Status: {detail.status ?? "unknown"}</Text>
            {detail.description ? (
              <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>
                {String(detail.description).slice(0, 800)}
              </Text>
            ) : null}
            <Text style={s.itemTitle}>Comments ({comments.length})</Text>
            {comments.slice(-5).map((c: any, i: number) => (
              <Text key={c.id ?? i} style={s.muted}>
                {String(c.body ?? c.text ?? JSON.stringify(c)).slice(0, 300)}
              </Text>
            ))}
            <TextInput
              value={commentDraft}
              onChangeText={setCommentDraft}
              placeholder="Add a comment…"
              placeholderTextColor={theme.colors.foregroundMuted}
              multiline
              style={s.input}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Post comment"
              disabled={busy === "comment" || !commentDraft.trim()}
              onPress={() => void postComment()}
              style={s.button}
            >
              <Text style={s.buttonText}>{busy === "comment" ? "Posting…" : "Post comment"}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close task detail"
              onPress={() => {
                setSelectedId(null);
                setDetail(null);
                setComments([]);
              }}
              style={s.secondaryButton}
            >
              <Text style={s.secondaryText}>Close detail</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}
