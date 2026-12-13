import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { swarmCreateRpc, swarmEventsSubscription, swarmListRpc, swarmStatusRpc, swarmStopRpc } from "../shared/contracts";
import type { Metrics, SeatRecord } from "../shared/protocol";

type Status = {
  swarmId: string;
  leader: { seat: string; term: number; fencingToken: number; expiresAt: string } | null;
  seats: SeatRecord[];
  backlog: number;
  tasks: Array<{ id: string; title: string; status: string; claimedBySeat: string | null }>;
  proposals: Array<{ id: string; kind: string; status: string; term: number }>;
  metrics: Metrics;
  recoveredAt: string | null;
};

/** Live swarm dashboard: seats, leader, backlog, tasks, proposals, metrics and a stop control. */
export function SwarmScreen({ theme, layout }: PluginScreenProps) {
  const list = useRpc(swarmListRpc);
  const status = useRpc(swarmStatusRpc);
  const create = useRpc(swarmCreateRpc);
  const stop = useRpc(swarmStopRpc);
  const [swarms, setSwarms] = useState<Array<{ id: string; name: string; seats: number; backlog: number }>>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<Status | null>(null);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const result = await list({});
    setSwarms(result.swarms);
    setSelected((previous) => previous ?? result.swarms[0]?.id ?? null);
  }, [list]);

  const loadStatus = useCallback(
    async (swarmId: string) => {
      const result = await status({ swarmId });
      setSnapshot(result as Status);
    },
    [status],
  );

  useEffect(() => {
    refresh().catch((cause) => setError(String(cause)));
  }, [refresh]);

  useEffect(() => {
    if (!selected) return;
    loadStatus(selected).catch((cause) => setError(String(cause)));
  }, [selected, loadStatus]);

  useSubscription(swarmEventsSubscription, selected ? { swarmId: selected } : {}, (event) => {
    if (event.type === "metrics") setMetrics(event.metrics);
    if (event.type === "leader") setSnapshot((previous) => (previous ? { ...previous, leader: event.leader } : previous));
    if (event.type === "seat") {
      setSnapshot((previous) => {
        if (!previous) return previous;
        const seats = previous.seats.filter((seat) => seat.seat !== event.seat.seat).concat(event.seat);
        seats.sort((a, b) => a.seat.localeCompare(b.seat));
        return { ...previous, seats };
      });
    }
  });

  const styles = useMemo(
    () => ({
      screen: { flex: 1, backgroundColor: theme.colors.surface0 },
      content: { padding: layout.compact ? 12 : 20, gap: 12 },
      card: { borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, padding: 12, gap: 6, backgroundColor: theme.colors.surface1 },
      title: { color: theme.colors.foreground, fontSize: 16, fontWeight: "600" as const },
      heading: { color: theme.colors.foreground, fontSize: 14, fontWeight: "600" as const },
      text: { color: theme.colors.foreground, fontSize: 13 },
      muted: { color: theme.colors.foregroundMuted, fontSize: 12 },
      row: { flexDirection: "row" as const, justifyContent: "space-between" as const, alignItems: "center" as const, gap: 8 },
      pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: theme.colors.surface2 },
      swarmRow: { paddingVertical: 8, paddingHorizontal: 10, borderRadius: 6 },
      activeRow: { backgroundColor: theme.colors.surface2 },
      danger: { color: theme.colors.statusDanger },
    }),
    [theme, layout.compact],
  );

  if (error) {
    return (
      <View style={[styles.screen, styles.content]}>
        <Text style={styles.title}>Swarm</Text>
        <Text style={styles.danger}>{error}</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.row}>
        <Text style={styles.title}>Autonomous Workspace Swarm</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Create a swarm"
          style={styles.pill}
          onPress={() => {
            setBusy(true);
            create({ name: "default swarm" })
              .then(refresh)
              .catch((cause) => setError(String(cause)))
              .finally(() => setBusy(false));
          }}
        >
          <Text style={styles.text}>{busy ? "Creating…" : "+ New swarm"}</Text>
        </Pressable>
      </View>

      {swarms.length === 0 ? <Text style={styles.muted}>No swarm yet. Create one, then agents can join seats with the swarm tools.</Text> : null}

      {swarms.map((swarm) => (
        <Pressable key={swarm.id} style={[styles.swarmRow, selected === swarm.id ? styles.activeRow : null]} onPress={() => setSelected(swarm.id)}>
          <View style={styles.row}>
            <Text style={styles.text}>{swarm.name}</Text>
            <Text style={styles.muted}>
              {swarm.seats} seats · {swarm.backlog} unread
            </Text>
          </View>
          <Text style={styles.muted}>{swarm.id.slice(0, 8)}</Text>
        </Pressable>
      ))}

      {selected && !snapshot ? <Loading /> : null}

      {snapshot ? (
        <>
          <View style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.heading}>Leader</Text>
              <Text style={styles.muted}>{snapshot.leader ? `${snapshot.leader.seat} · term ${snapshot.leader.term} · fence ${snapshot.leader.fencingToken}` : "no leader yet"}</Text>
            </View>
            <Text style={styles.muted}>{snapshot.recoveredAt ? `Recovered from disk at ${snapshot.recoveredAt}` : "Fresh state"}</Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.heading}>Seats</Text>
            {snapshot.seats.length === 0 ? <Text style={styles.muted}>No seats. Agents join with swarm_join.</Text> : null}
            {snapshot.seats.map((seat) => (
              <View key={seat.seat} style={styles.row}>
                <Text style={styles.text}>
                  {seat.seat} <Text style={styles.muted}>gen {seat.generation}</Text>
                </Text>
                <Text style={styles.muted}>
                  {seat.status} · {seat.agentTitle ?? seat.agentId?.slice(0, 8) ?? "unassigned"}
                </Text>
              </View>
            ))}
          </View>

          <View style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.heading}>Tasks</Text>
              <Text style={styles.muted}>{snapshot.tasks.filter((task) => task.status === "queued").length} queued</Text>
            </View>
            {snapshot.tasks.slice(0, 10).map((task) => (
              <View key={task.id} style={styles.row}>
                <Text style={styles.text}>{task.title}</Text>
                <Text style={styles.muted}>
                  {task.status}
                  {task.claimedBySeat ? ` · ${task.claimedBySeat}` : ""}
                </Text>
              </View>
            ))}
          </View>

          <View style={styles.card}>
            <Text style={styles.heading}>Proposals</Text>
            {snapshot.proposals.length === 0 ? <Text style={styles.muted}>No proposals.</Text> : null}
            {snapshot.proposals.slice(0, 8).map((proposal) => (
              <View key={proposal.id} style={styles.row}>
                <Text style={styles.text}>{proposal.kind}</Text>
                <Text style={styles.muted}>
                  {proposal.status} · term {proposal.term}
                </Text>
              </View>
            ))}
          </View>

          <View style={styles.card}>
            <Text style={styles.heading}>Metrics</Text>
            <Text style={styles.muted}>
              mail {(metrics ?? snapshot.metrics).mailSent} sent · tasks {(metrics ?? snapshot.metrics).tasksCompleted} done · leases{" "}
              {(metrics ?? snapshot.metrics).leaseAcquisitions} · stops {(metrics ?? snapshot.metrics).stopRequests} (fallback{" "}
              {(metrics ?? snapshot.metrics).stopFallbacks})
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.heading}>Emergency stop</Text>
            <Text style={styles.muted}>Aborts background work, cancels claimed tasks and releases this installation's seats. Never archives another agent's seat.</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={confirmStop ? "Confirm stopping the swarm" : "Stop the swarm"}
              style={[styles.pill, confirmStop ? { backgroundColor: theme.colors.statusDanger } : null]}
              onPress={() => {
                if (!confirmStop) {
                  setConfirmStop(true);
                  return;
                }
                setConfirmStop(false);
                stop({ swarmId: snapshot.swarmId, reason: "dashboard stop" })
                  .then(() => loadStatus(snapshot.swarmId))
                  .catch((cause) => setError(String(cause)));
              }}
            >
              <Text style={styles.text}>{confirmStop ? "Confirm stop" : "Stop swarm"}</Text>
            </Pressable>
          </View>
        </>
      ) : null}
    </ScrollView>
  );
}
