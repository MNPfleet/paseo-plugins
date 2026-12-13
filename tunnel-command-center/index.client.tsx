// index.client.tsx — Client contribution for tunnel-command-center.
// Sidebar item, dashboard surface, and Command Center shortcuts.
// All UI is read-only: rotation buttons call the dead-code RPC (safe by
// design — no mutation unless the single-owner marker and Paul's RPC
// go-ahead both exist).
import type {
  PluginClientContext,
  PluginGlobalCommandContext,
} from "@getpaseo/plugin/client";
import { ScrollView, View, Text, Pressable } from "react-native";
import { useState, useEffect, useCallback } from "react";
import {
  healthStatusRpc,
  rotateDryRunRpc,
  rotateConfirmRpc,
  rotateStatusRpc,
  rollbackRpc,
} from "./shared/rpc.js";
import { useRpc } from "@getpaseo/plugin/client";

// ===== Shared styles =====

function cardStyles(theme: any, compact: boolean) {
  return {
    card: {
      padding: compact ? 12 : 16,
      gap: 8,
      backgroundColor: theme.colors.surface0,
      borderRadius: 8,
    },
    section: {
      color: theme.colors.foreground,
      fontSize: compact ? 14 : 16,
      marginTop: compact ? 6 : 8,
      marginBottom: 4,
    },
    row: {
      flexDirection: "row" as const,
      gap: 8,
      alignItems: "center" as const,
    },
    label: {
      color: theme.colors.foregroundMuted,
      fontSize: compact ? 11 : 12,
    },
    value: {
      color: theme.colors.foreground,
      fontSize: compact ? 12 : 13,
    },
    button: {
      padding: compact ? 8 : 10,
      borderRadius: 6,
      backgroundColor: theme.colors.control,
      alignItems: "center" as const,
      marginBottom: 6,
    },
    buttonText: {
      color: theme.colors.foreground,
      fontSize: compact ? 11 : 12,
    },
    result: {
      padding: 10,
      borderRadius: 6,
      backgroundColor: theme.colors.raised,
      fontSize: compact ? 10 : 11,
      color: theme.colors.foreground,
    },
    error: { color: "#f87171", fontSize: compact ? 10 : 11, marginTop: 4 },
    muted: { color: theme.colors.foregroundMuted, fontSize: compact ? 10 : 11 },
  };
}

// ===== Health card =====

function HealthCard({ theme, layout }: { theme: any; layout: any }) {
  const styles = cardStyles(theme, layout.compact);
  const getStatus = useRpc(healthStatusRpc);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const fetch = useCallback(async () => {
    try {
      const res = await getStatus({});
      setData(res);
      setError(null);
    } catch (e: any) {
      setError(String(e?.message || e));
    }
  }, [getStatus]);

  useEffect(() => {
    fetch();
    const id = setInterval(fetch, 15000);
    return () => clearInterval(id);
  }, [fetch]);

  const cb = data?.circuitBreaker ?? {};
  return (
    <View style={styles.card}>
      <Text style={styles.section}>Tunnel Health</Text>
      <View style={styles.row}>
        <Text style={styles.label}>Active tunnel:</Text>
        <Text style={styles.value}>{data?.activeTunnel ?? "none"}</Text>
      </View>
      <View style={styles.row}>
        <Text style={styles.label}>Exit IP:</Text>
        <Text style={styles.value}>{data?.exitIp ?? "—"}</Text>
      </View>
      <View style={styles.row}>
        <Text style={styles.label}>Status:</Text>
        <Text style={styles.value}>{data?.lastCheckStatus ?? "—"}</Text>
      </View>
      <View style={styles.row}>
        <Text style={styles.label}>Cooldown remaining:</Text>
        <Text style={styles.value}>
          {data?.cooldownRemainingS != null && data.cooldownRemainingS > 0
            ? `${data.cooldownRemainingS}s`
            : "0"}
        </Text>
      </View>
      <View style={styles.row}>
        <Text style={styles.label}>Circuit breaker:</Text>
        <Text style={styles.value}>{cb.tripped ? "TRIPPED" : "armed"}</Text>
        <Text style={styles.muted}>
          {cb.consecutiveFailures}/{cb.threshold} failures
        </Text>
      </View>
      {error && <Text style={styles.error}>Error: {error}</Text>}
    </View>
  );
}

// ===== Rotation card (dead code by default) =====

function RotationCard({ theme, layout }: { theme: any; layout: any }) {
  const styles = cardStyles(theme, layout.compact);
  const dryRun = useRpc(rotateDryRunRpc);
  const confirm = useRpc(rotateConfirmRpc);
  const rollback = useRpc(rollbackRpc);
  const status = useRpc(rotateStatusRpc);
  const [result, setResult] = useState<string | null>(null);
  const [resultType, setResultType] = useState<"info" | "success" | "error">("info");
  const [loading, setLoading] = useState(false);

  const call = async (fn: (i: any) => Promise<any>, input: any, label: string) => {
    setLoading(true);
    setResult(null);
    try {
      const res = await fn(input);
      setResult(`${label}: ${res.output || res.message || JSON.stringify(res)}`);
      setResultType(res.ok ? "success" : "error");
    } catch (e: any) {
      setResult(`${label} failed: ${String(e?.message || e)}`);
      setResultType("error");
    } finally {
      setLoading(false);
    }
  };

  const colorFor = (t: string) =>
    t === "success" ? "#4ade80" : t === "error" ? "#f87171" : theme.colors.foregroundMuted;

  return (
    <View style={styles.card}>
      <Text style={styles.section}>Rotation Coordinator</Text>
      <Pressable
        accessibilityLabel="Rotation dry-run"
        onPress={() => call(dryRun, {}, "Dry-run")}
        style={styles.button}
        disabled={loading}
      >
        <Text style={styles.buttonText}>{loading ? "…" : "Rotation Dry-run"}</Text>
      </Pressable>
      <Pressable
        accessibilityLabel="Rotation confirm"
        onPress={() => call(confirm, { confirm: true }, "Confirm")}
        style={styles.button}
        disabled={loading}
      >
        <Text style={styles.buttonText}>{loading ? "…" : "Rotation Confirm (dead code)"}</Text>
      </Pressable>
      <Pressable
        accessibilityLabel="Rollback"
        onPress={() => call(rollback, {}, "Rollback")}
        style={styles.button}
        disabled={loading}
      >
        <Text style={styles.buttonText}>{loading ? "…" : "Rollback"}</Text>
      </Pressable>
      <Pressable
        accessibilityLabel="Rotation status"
        onPress={() => call(status, {}, "Status")}
        style={styles.button}
        disabled={loading}
      >
        <Text style={styles.buttonText}>{loading ? "…" : "Rotation Status"}</Text>
      </Pressable>
      {result && (
        <Text style={[styles.result, { color: colorFor(resultType) }]}>{result}</Text>
      )}
      <Text style={styles.muted}>
        Rotation is dead code until the single-owner marker exists and Paul
        approves paseo-wg RPC calls. See README.
      </Text>
    </View>
  );
}

// ===== Dashboard surface =====

export function DashboardSurface({ theme, layout }: { theme: any; layout: any }) {
  return (
    <ScrollView contentContainerStyle={{ padding: layout.compact ? 16 : 24 }}>
      <HealthCard theme={theme} layout={layout} />
      <RotationCard theme={theme} layout={layout} />
    </ScrollView>
  );
}

// ===== Command Center shortcuts =====

// Command Center: open dashboard
export function openDashboard(ctx: PluginGlobalCommandContext) {
  ctx.openSurface("tunnel-dashboard");
}

// Command Center: rotation dry-run
export async function rotationDryRun(ctx: PluginGlobalCommandContext) {
  void ctx.rpc(rotateDryRunRpc, {}).catch(() => {});
}

// Command Center: rotation status
export async function rotationStatus(ctx: PluginGlobalCommandContext) {
  void ctx.rpc(rotateStatusRpc, {}).catch(() => {});
}

export default function contribute(client: PluginClientContext) {
  // Surface
  client.addSurface("tunnel-dashboard", DashboardSurface as any);

  // Sidebar item (global)
  client.addSidebarItem({
    id: "tunnel-dashboard",
    title: "Tunnel Command Center",
    icon: "Shield",
    surface: "tunnel-dashboard",
  });

  // Command Center shortcuts
  client.addCommandCenterItem({
    id: "open-tunnel-dashboard",
    title: "Tunnel Dashboard",
    icon: "Shield",
    keywords: ["tunnel", "wireguard", "wg", "health", "dashboard"],
    context: "global",
    onSelect: openDashboard,
  });

  client.addCommandCenterItem({
    id: "tunnel-rotate-dry-run",
    title: "Tunnel Rotation Dry-run",
    icon: "RotateCcw",
    keywords: ["rotate", "dry-run", "wireguard", "vpn"],
    context: "global",
    onSelect: rotationDryRun,
  });

  client.addCommandCenterItem({
    id: "tunnel-rotate-status",
    title: "Tunnel Rotation Status",
    icon: "Shield",
    keywords: ["rotation", "status", "cooldown", "wireguard"],
    context: "global",
    onSelect: rotationStatus,
  });

  return () => {};
}
