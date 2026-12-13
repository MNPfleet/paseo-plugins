import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { usePaseo } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

type ListedAgent = {
  id: string;
  title: string | null;
  status: string;
  updatedAt: string;
  workspaceId: string | null;
  cwd: string;
};

async function fetchRecentAgents(paseo: ReturnType<typeof usePaseo>): Promise<ListedAgent[]> {
  const res = (await paseo.agents.list()) as unknown as {
    entries?: Array<{ agent?: ListedAgent } | ListedAgent>;
  };
  const raw = res.entries ?? [];
  const agents = raw.map((entry) => {
    const inner = (entry as { agent?: ListedAgent }).agent ?? (entry as ListedAgent);
    return inner;
  });
  return agents
    .filter((a) => a && typeof a.id === "string")
    .sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")))
    .slice(0, 30);
}

export function RestoreSurface({ theme, layout, navigation }: PluginSurfaceProps) {
  const paseo = usePaseo();
  const styles = useMemo(
    () => ({
      screen: { flex: 1, backgroundColor: theme.colors.surface0 },
      content: { padding: layout.compact ? 16 : 24, gap: 12 },
      title: { color: theme.colors.foreground, fontSize: layout.compact ? 20 : 24, fontWeight: "600" as const },
      subtitle: { color: theme.colors.foregroundMuted, fontSize: 13 },
      card: {
        padding: 12,
        borderRadius: 10,
        gap: 4,
        backgroundColor: theme.colors.surface1,
      },
      cardTitle: { color: theme.colors.foreground, fontSize: 14, fontWeight: "600" as const },
      meta: { color: theme.colors.foregroundMuted, fontSize: 12 },
      button: { marginTop: 8, padding: 10, borderRadius: 8, backgroundColor: theme.colors.accent },
      buttonText: { color: theme.colors.accentForeground, textAlign: "center" as const, fontWeight: "600" as const },
      error: { color: theme.colors.statusDanger, fontSize: 13 },
    }),
    [theme, layout.compact],
  );

  const recent = useQuery({
    queryKey: ["session-restore-agents"],
    queryFn: () => fetchRecentAgents(paseo),
    refetchInterval: 5000,
  });

  function restore(agent: ListedAgent) {
    const nav = navigation as unknown as {
      openAgent?: (args: { agentId: string }) => void;
      openWorkspace?: (args: { workspaceId: string }) => void;
    } | undefined;
    if (agent.workspaceId && nav?.openWorkspace) {
      try {
        nav.openWorkspace({ workspaceId: agent.workspaceId });
      } catch {
        // ignore and try agent open below
      }
    }
    if (nav?.openAgent) {
      nav.openAgent({ agentId: agent.id });
    }
  }

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Restore sessions</Text>
        <Text style={styles.subtitle}>
          Closed tabs are not deleted. Pick a recent agent to re-open it on this host.
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh sessions"
          style={styles.button}
          onPress={() => void recent.refetch()}
        >
          <Text style={styles.buttonText}>Refresh</Text>
        </Pressable>
        {recent.isError ? (
          <Text style={styles.error}>Could not load agents. Try Refresh.</Text>
        ) : null}
        {(recent.data ?? []).map((agent) => (
          <View key={agent.id} style={styles.card}>
            <Text style={styles.cardTitle}>{agent.title ?? agent.id}</Text>
            <Text style={styles.meta}>
              {agent.status} · {agent.cwd}
            </Text>
            <Text style={styles.meta}>{agent.updatedAt}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Restore ${agent.title ?? agent.id}`}
              style={styles.button}
              onPress={() => restore(agent)}
            >
              <Text style={styles.buttonText}>Restore</Text>
            </Pressable>
          </View>
        ))}
        {recent.isSuccess && (recent.data ?? []).length === 0 ? (
          <Text style={styles.subtitle}>No recent agents found.</Text>
        ) : null}
      </ScrollView>
    </View>
  );
}
