// Agent Manager workspace panel.
// Shows agents as a tree grouped by protocol department → group → other.
// Auto-refreshes every 12s (paused when panel hidden).

import { useMemo, useCallback } from "react";
import { Text, View, ActivityIndicator, TouchableOpacity } from "react-native";
import { FlatList } from "@getpaseo/plugin/client/react-native";
import {
  type PluginWorkspacePanelProps,
  useWorkspace,
} from "@getpaseo/plugin/client";
import { useAgentManagerList } from "./use-agent-manager";
import { PROTOCOL_ORDER, PROTOCOL_OTHER, isDepartment, protocolSortKey } from "../shared/agent-protocol";

interface AgentRow {
  id: string;
  title: string;
  department: string;
  group: string;
  status: string;
}

export function AgentManagerPanel({ workspaceId }: PluginWorkspacePanelProps) {
  const workspace = useWorkspace(workspaceId, ({ name }) => ({ name }));
  const { data, error, loading, refetch } = useAgentManagerList({
    view: "protocol",
    workspaceId,
  });

  const manualRefresh = useCallback(() => refetch(), [refetch]);

  const agents: AgentRow[] = useMemo(() => {
    if (!data?.agents) return [];
    return data.agents.map((a: any) => ({
      id: a.id,
      title: a.title,
      department: a.department,
      group: protocolSortKey(a.department) < PROTOCOL_ORDER.length ? a.department : PROTOCOL_OTHER,
      status: a.status,
    }));
  }, [data]);

  // Group agents by department, then by group
  const grouped = useMemo(() => {
    const map = new Map<string, AgentRow[]>();
    for (const a of agents) {
      const key = isDepartment(a.department) ? a.department : PROTOCOL_OTHER;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(a);
    }
    // Sort departments by protocol order
    return [...map.entries()].sort(
      ([a], [b]) => protocolSortKey(a as string) - protocolSortKey(b as string),
    );
  }, [agents]);

  if (loading) {
    return (
      <View style={styles.container}>
        <ActivityIndicator size="small" />
        <Text style={styles.muted}>Loading agents…</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.container}>
        <Text style={styles.error}>Error: {error}</Text>
        <TouchableOpacity style={styles.refreshButton} onPress={refetch}>
          <Text style={styles.buttonText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const total = agents.length;
  const workspaceName = workspace?.name || "Unknown workspace";

  const deptSectionKeyExtractor = useCallback(
    (item: [string, AgentRow[]]) => item[0],
    [],
  );

  const renderDeptSection = useCallback(
    ({ item }: { item: [string, AgentRow[]] }) => {
      const [dept, rows] = item;
      return (
        <View style={styles.deptSection}>
          <Text style={styles.deptLabel}>{dept}</Text>
          <FlatList
            data={rows}
            keyExtractor={(item: AgentRow) => item.id}
            renderItem={({ item }: { item: AgentRow }) => (
              <TouchableOpacity style={styles.agentRow}>
                <View style={styles.agentInfo}>
                  <Text style={styles.agentTitle}>{item.title}</Text>
                  <Text style={styles.agentMeta}>
                    {item.department} • {item.status}
                  </Text>
                </View>
                <View style={styles.statusDotContainer}>
                  <View
                    style={[
                      styles.statusDot,
                      item.status === "running"
                        ? styles.dotRunning
                        : styles.dotIdle,
                    ]}
                  />
                </View>
              </TouchableOpacity>
            )}
          />
        </View>
      );
    },
    [],
  );

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Agent Manager</Text>
        <Text style={styles.subtitle}>
          {workspaceName} • {total} agent{total !== 1 ? "s" : ""}
        </Text>
        <TouchableOpacity style={styles.refreshButton} onPress={manualRefresh}>
          <Text style={styles.buttonText}>Refresh</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={grouped}
        keyExtractor={deptSectionKeyExtractor}
        renderItem={renderDeptSection}
      />

      {grouped.length === 0 && (
        <Text style={styles.empty}>No agents found in this workspace.</Text>
      )}
    </View>
  );
}

const styles: any = {
  container: { flex: 1, padding: 12, backgroundColor: "#f5f5f5" },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  title: { fontSize: 18, fontWeight: "600", color: "#111" },
  subtitle: { fontSize: 13, color: "#666" },
  refreshButton: { paddingHorizontal: 8, paddingVertical: 4, borderWidth: 1, borderColor: "#ccc", borderRadius: 4 },
  buttonText: { fontSize: 12, color: "#111" },
  deptSection: { marginBottom: 10 },
  deptLabel: { fontSize: 14, fontWeight: "700", color: "#333", marginBottom: 6, textTransform: "uppercase" },
  agentRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 6, paddingHorizontal: 8, backgroundColor: "#fff", borderRadius: 6, marginBottom: 4, borderWidth: 1, borderColor: "#e5e5e5" },
  agentInfo: { flex: 1 },
  agentTitle: { fontSize: 13, fontWeight: "600", color: "#111" },
  agentMeta: { fontSize: 11, color: "#666" },
  statusDotContainer: { paddingLeft: 8 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  dotRunning: { backgroundColor: "#22c55e" },
  dotIdle: { backgroundColor: "#9ca3af" },
  empty: { fontSize: 13, color: "#999", textAlign: "center", marginTop: 20 },
  muted: { fontSize: 13, color: "#999", textAlign: "center", marginTop: 20 },
  error: { fontSize: 13, color: "#dc2626", textAlign: "center", marginBottom: 8 },
};
