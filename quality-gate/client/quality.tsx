import type { PluginAgentPanelProps } from "@getpaseo/plugin/client";
import type { PluginTheme, PluginWorkspaceSnapshot, PluginAgentSnapshot } from "@getpaseo/plugin";
import { useAgent, useRpc, useWorkspace } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { QualityGateStatusRpc } from "../shared/quality.shared";

export function QualityGatePanel(props: PluginAgentPanelProps) {
  const { workspaceId, agentId, theme, layout } = props;
  const ws = useWorkspace(workspaceId, (w: PluginWorkspaceSnapshot) => ({
    id: w.id,
    directory: w.directory,
    projectRootPath: w.projectRootPath,
    projectId: w.projectId,
    name: w.name,
    title: w.title,
    projectDisplayName: w.projectDisplayName,
  }));
  const ag = useAgent(agentId, (a: PluginAgentSnapshot) => ({
    id: a.id,
    workspaceId: a.workspaceId,
    title: a.title,
    provider: a.provider,
    status: a.status,
  }));
  return <QualityGateContent workspaceId={workspaceId} agentId={agentId} workspace={ws} agent={ag} theme={theme} layout={layout} />;
}

type WorkspaceInfo = {
  id: string;
  directory: string;
  projectRootPath: string;
  projectId: string;
  name: string;
  title: string | null;
  projectDisplayName: string;
} | null;

type AgentInfo = {
  id: string;
  workspaceId: string;
  title: string | null;
  provider: string;
  status: string;
} | null;

function QualityGateContent({
  workspaceId,
  agentId,
  workspace,
  agent,
  theme,
  layout,
}: {
  workspaceId: string;
  agentId: string;
  workspace: WorkspaceInfo;
  agent: AgentInfo;
  theme: PluginTheme;
  layout: { compact: boolean; platform: string };
}) {
  const statusRpc = useRpc(QualityGateStatusRpc);
  const styles = useStyles(theme, layout.compact);
  const query = useQuery({
    queryKey: ["quality-gate.status", workspaceId, agentId],
    queryFn: () => statusRpc({ workspaceId, agentId }),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  const data = query.data;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Text style={styles.title}>Quality Gate</Text>
        <Text style={styles.muted}>Project Quality → Global Quality · hierarchy.yaml:104 mandatory</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Context</Text>
        <Field label="workspace" value={workspace ? `${workspace.name} · ${workspace.id}` : workspaceId} styles={styles} />
        <Field label="directory" value={workspace?.directory ?? "—"} styles={styles} mono />
        <Field label="projectRoot" value={workspace?.projectRootPath ?? "—"} styles={styles} mono />
        {agent ? <Field label="agent" value={`${agent.id} · ${agent.provider} · ${agent.status}`} styles={styles} /> : null}
        {agent?.title ? <Field label="agent title" value={agent.title} styles={styles} /> : null}
      </View>

      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>Stage 1 · Project Quality</Text>
          {data ? <Badge pass={data.stage1.pass} styles={styles} label={data.stage1.pass ? "PASS" : "BLOCKED"} /> : null}
        </View>
        <Text style={styles.mutedSmall}>aislop +85% + spec-match — must pass before Stage 2</Text>
        {query.isLoading ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={theme.colors.foregroundMuted} />
            <Text style={styles.muted}>Checking stage 1…</Text>
          </View>
        ) : query.isError ? (
          <Text style={styles.errorText}>{message(query.error)}</Text>
        ) : data ? (
          <>
            <View style={styles.row}>
              <View style={[styles.dot, { backgroundColor: data.stage1.aislop.pass ? theme.colors.statusSuccess : theme.colors.statusDanger }]} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.rowLabel}>aislop</Text>
                <Text style={styles.rowDetail}>{data.stage1.aislop.details}</Text>
                {data.stage1.aislop.issues !== null ? <Text style={styles.monoSmall}>issues: {String(data.stage1.aislop.issues)} · score: {String(data.stage1.aislop.score ?? "—")}</Text> : null}
              </View>
              <Badge pass={data.stage1.aislop.pass} styles={styles} label={data.stage1.aislop.pass ? "ok" : "fail"} small />
            </View>
            <View style={styles.row}>
              <View style={[styles.dot, { backgroundColor: data.stage1.coverage.pass ? theme.colors.statusSuccess : theme.colors.statusDanger }]} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.rowLabel}>coverage ≥ {data.stage1.coverage.threshold}%</Text>
                <Text style={styles.rowDetail}>{data.stage1.coverage.details}</Text>
                {data.stage1.coverage.percent !== null ? <Text style={styles.monoSmall}>{data.stage1.coverage.percent}% · threshold {data.stage1.coverage.threshold}%</Text> : null}
                {data.meta.coveragePath ? <Text style={styles.monoSmall} numberOfLines={1}>{data.meta.coveragePath}</Text> : null}
              </View>
              <Badge pass={data.stage1.coverage.pass} styles={styles} label={data.stage1.coverage.pass ? "ok" : "fail"} small />
            </View>
            <View style={styles.row}>
              <View style={[styles.dot, { backgroundColor: data.stage1.specMatch.pass ? theme.colors.statusSuccess : theme.colors.statusDanger }]} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.rowLabel}>spec-match</Text>
                <Text style={styles.rowDetail}>{data.stage1.specMatch.details}</Text>
              </View>
              <Badge pass={data.stage1.specMatch.pass} styles={styles} label={data.stage1.specMatch.pass ? "ok" : "fail"} small />
            </View>
          </>
        ) : (
          <Text style={styles.muted}>No data</Text>
        )}
      </View>

      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>Stage 2 · Global Quality</Text>
          {data ? <Badge pass={data.stage2.pass} styles={styles} label={data.stage2.pass ? "PASS" : "BLOCKED"} /> : null}
        </View>
        <Text style={styles.mutedSmall}>cross-project · hierarchy.yaml:104 MANDATORY before CEO reports</Text>
        {query.isLoading ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={theme.colors.foregroundMuted} />
            <Text style={styles.muted}>Checking stage 2…</Text>
          </View>
        ) : query.isError ? (
          <Text style={styles.errorText}>{message(query.error)}</Text>
        ) : data ? (
          <View style={styles.row}>
            <View style={[styles.dot, { backgroundColor: data.stage2.crossProject.pass ? theme.colors.statusSuccess : theme.colors.statusDanger }]} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.rowLabel}>cross-project</Text>
              <Text style={styles.rowDetail}>{data.stage2.crossProject.details}</Text>
            </View>
            <Badge pass={data.stage2.crossProject.pass} styles={styles} label={data.stage2.crossProject.pass ? "ok" : "fail"} small />
          </View>
        ) : (
          <Text style={styles.muted}>No data</Text>
        )}
      </View>

      {data?.blockedReason ? (
        <View style={styles.blockedCard}>
          <Text style={styles.blockedTitle}>Blocked</Text>
          <Text style={styles.blockedText}>{data.blockedReason}</Text>
          <Text style={styles.mutedSmall}>CEO MUST NOT report until Global Quality PASS (hierarchy.yaml:104)</Text>
        </View>
      ) : data ? (
        <View style={styles.passCard}>
          <Text style={styles.passTitle}>Gate clear</Text>
          <Text style={styles.passText}>Stage 1 PASS → Stage 2 PASS — CEO may report.</Text>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Evidence</Text>
        {query.isLoading ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={theme.colors.foregroundMuted} />
          </View>
        ) : data ? (
          <>
            <Field label="GATES path" value={data.meta.gatesPath ?? "—"} styles={styles} mono />
            <Field label="registry path" value={data.meta.registryPath ?? "—"} styles={styles} mono />
            <Field label="hierarchy path" value={data.meta.hierarchyPath ?? "—"} styles={styles} mono />
            {data.meta.gatesExcerpt ? (
              <View style={styles.codeBlock}>
                <Text style={styles.codeText}>{data.meta.gatesExcerpt.slice(0, 1600)}</Text>
              </View>
            ) : (
              <Text style={styles.muted}>No GATES.md excerpt</Text>
            )}
            {data.meta.hierarchyExcerpt ? (
              <View style={styles.codeBlock}>
                <Text style={styles.codeText}>{data.meta.hierarchyExcerpt.slice(0, 1200)}</Text>
              </View>
            ) : null}
            {data.meta.registryDept ? <Text style={styles.mutedSmall}>registry depts: {data.meta.registryDept}</Text> : null}
          </>
        ) : (
          <Text style={styles.muted}>No evidence</Text>
        )}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Refresh quality gate"
        onPress={() => void query.refetch()}
        style={styles.buttonGhost}
      >
        <Text style={styles.buttonGhostText}>{query.isFetching ? "Refreshing…" : "Refresh"}</Text>
      </Pressable>

      <Text style={styles.footnote}>Reads filesystem daemon-side via quality-gate.status; no secrets logged. aislop scan if available, coverage if present.</Text>
    </ScrollView>
  );
}

function Badge({ pass, label, styles, small }: { pass: boolean; label: string; styles: Styles; small?: boolean }) {
  return (
    <View style={[styles.badge, pass ? styles.badgePass : styles.badgeFail, small ? styles.badgeSmall : null]}>
      <Text style={[styles.badgeText, pass ? styles.badgeTextPass : styles.badgeTextFail, small ? { fontSize: 11 } : null]}>{label}</Text>
    </View>
  );
}

function Field({ label, value, styles, mono }: { label: string; value: string; styles: Styles; mono?: boolean }) {
  return (
    <View style={styles.fieldRow}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text style={mono ? styles.fieldValueMono : styles.fieldValue} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

type Styles = ReturnType<typeof useStyles>;
function useStyles(theme: PluginTheme, compact: boolean) {
  return useMemo(
    () =>
      StyleSheet.create({
        screen: { flex: 1, backgroundColor: theme.colors.surface0 },
        content: { padding: compact ? 16 : 24, gap: 14, paddingBottom: 24 },
        header: { gap: 4 },
        title: { color: theme.colors.foreground, fontSize: compact ? 20 : 24, fontWeight: "600" },
        muted: { color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 },
        mutedSmall: { color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 },
        monoSmall: { color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 14, fontFamily: "monospace" as const },
        card: {
          gap: 8,
          padding: compact ? 12 : 14,
          borderRadius: 12,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1 ?? theme.colors.surface0,
        },
        cardTitle: { color: theme.colors.foreground, fontSize: 13, fontWeight: "600" },
        cardHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
        fieldRow: { flexDirection: "row", justifyContent: "space-between", gap: 12, alignItems: "flex-start" },
        fieldLabel: { color: theme.colors.foregroundMuted, fontSize: 12, flexShrink: 0, width: 110 },
        fieldValue: { color: theme.colors.foreground, fontSize: 12, flex: 1, textAlign: "right" },
        fieldValueMono: { color: theme.colors.foreground, fontSize: 11, flex: 1, textAlign: "right", fontFamily: "monospace" as const },
        codeBlock: {
          padding: 10,
          borderRadius: 10,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface0,
        },
        codeText: { color: theme.colors.foreground, fontFamily: "monospace" as const, fontSize: 11, lineHeight: 16 },
        loadingRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
        errorText: { color: theme.colors.statusDanger, fontSize: 12, lineHeight: 16 },
        footnote: { color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 16 },
        row: { flexDirection: "row", gap: 10, alignItems: "center", paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.border },
        rowLabel: { color: theme.colors.foreground, fontSize: 12, fontWeight: "500" },
        rowDetail: { color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 },
        dot: { width: 8, height: 8, borderRadius: 4 },
        badge: {
          paddingHorizontal: 8,
          paddingVertical: 3,
          borderRadius: 8,
          backgroundColor: theme.colors.surface2,
          alignSelf: "flex-start" as const,
        },
        badgeSmall: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
        badgePass: { backgroundColor: theme.colors.statusSuccess + "1A" },
        badgeFail: { backgroundColor: theme.colors.statusDanger + "1A" },
        badgeText: { fontSize: 12, fontWeight: "600" as const },
        badgeTextPass: { color: theme.colors.statusSuccess },
        badgeTextFail: { color: theme.colors.statusDanger },
        blockedCard: {
          gap: 6,
          padding: compact ? 12 : 14,
          borderRadius: 12,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.statusDanger + "40",
          backgroundColor: theme.colors.statusDanger + "0D",
        },
        blockedTitle: { color: theme.colors.statusDanger, fontSize: 13, fontWeight: "600" },
        blockedText: { color: theme.colors.foreground, fontSize: 12, lineHeight: 16 },
        passCard: {
          gap: 6,
          padding: compact ? 12 : 14,
          borderRadius: 12,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.statusSuccess + "40",
          backgroundColor: theme.colors.statusSuccess + "0D",
        },
        passTitle: { color: theme.colors.statusSuccess, fontSize: 13, fontWeight: "600" },
        passText: { color: theme.colors.foreground, fontSize: 12, lineHeight: 16 },
        buttonGhost: {
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
          alignItems: "center",
        },
        buttonGhostText: { color: theme.colors.foreground, fontSize: 12, fontWeight: "500" },
      }),
    [theme, compact],
  );
}
