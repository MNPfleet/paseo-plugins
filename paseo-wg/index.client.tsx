import type { PluginClientContext, PluginGlobalCommandContext, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Text, View, Pressable, ScrollView, TextInput } from "react-native";
import { useMemo, useState, useEffect, useCallback } from "react";

import {
  wgStatus,
  wgRotate,
  wgSwitch,
  wgProfiles,
  wgResumeAgents,
  wgAgentStatus,
  wgGenerateKeys,
  wgAddProfile,
  wgRemoveProfile,
  wgProfileConfig,
  wgDeployHost,
} from "./shared/wg-contracts";
import { useRpc } from "@getpaseo/plugin/client";

const PROFILES = [
  "wg0", "wg1", "wg2", "wg3", "wg4", "wg5",
  "wg6", "wg7", "wg8", "wg9", "wg10", "wg11",
] as const;

const VERDICT_COLOR: Record<string, string> = {
  stable: "#4ade80",
  unstable: "#f87171",
  unknown: "#fbbf24",
};

function statusColor(verdict: string) {
  return VERDICT_COLOR[verdict] ?? "#94a3b8";
}

// ===== Status Card =====

function WgStatusCard({ theme, layout }: { theme: any; layout: any }) {
  const getStatus = useRpc(wgStatus);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getStatus({});
      setData(res);
      setError(null);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setLoading(false);
    }
  }, [getStatus]);

  useEffect(() => {
    fetchStatus();
    const id = setInterval(fetchStatus, 15000);
    return () => clearInterval(id);
  }, [fetchStatus]);

  const styles = useMemo(() => ({
    card: {
      flex: 1,
      padding: layout.compact ? 16 : 24,
      gap: 12,
      backgroundColor: theme.colors.surface0,
    },
    row: {
      flexDirection: "row" as const,
      gap: 8,
      alignItems: "center" as const,
    },
    label: { color: theme.colors.foregroundMuted, fontSize: layout.compact ? 12 : 14 },
    value: { color: theme.colors.foreground, fontSize: layout.compact ? 14 : 16 },
    verdictDot: { width: 8, height: 8, borderRadius: 4 },
    sectionTitle: { color: theme.colors.foreground, fontSize: layout.compact ? 16 : 20, marginTop: 8 },
    profileRow: {
      flexDirection: "row" as const,
      gap: 8,
      alignItems: "center" as const,
      paddingVertical: 4,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.border,
    },
  }), [theme, layout.compact]);

  const active = data?.active ?? "none";
  const verdict = data?.verdict ?? "unknown";
  const color = statusColor(verdict);

  return (
    <View style={styles.card}>
      <Text style={[styles.sectionTitle, { color: theme.colors.foreground }]}>WireGuard Status</Text>

      <View style={styles.row}>
        <Text style={styles.label}>Active interface:</Text>
        <Text style={styles.value}>{active}</Text>
      </View>

      <View style={styles.row}>
        <Text style={styles.label}>Verdict:</Text>
        <View style={[styles.verdictDot, { backgroundColor: color }]} />
        <Text style={styles.value}>{verdict}</Text>
        {data?.detail && (
          <Text style={[styles.label, { fontSize: layout.compact ? 10 : 12 }]}>{data.detail}</Text>
        )}
      </View>

      {data?.publicIp && (
        <View style={styles.row}>
          <Text style={styles.label}>Public IP:</Text>
          <Text style={styles.value}>{data.publicIp}</Text>
        </View>
      )}

      {data?.lastRotated && (
        <View style={styles.row}>
          <Text style={styles.label}>Last rotated:</Text>
          <Text style={styles.value}>{data.lastRotated}</Text>
        </View>
      )}

      {data?.cooldownRemainingS != null && data.cooldownRemainingS > 0 && (
        <View style={styles.row}>
          <Text style={styles.label}>Cooldown remaining:</Text>
          <Text style={styles.value}>{data.cooldownRemainingS}s</Text>
        </View>
      )}

      {error && (
        <Text style={[styles.label, { color: "#f87171" }]}>Error: {error}</Text>
      )}

      <Text style={styles.sectionTitle}>Profiles</Text>
      <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: layout.compact ? 200 : 300 }}>
        {data?.profiles?.map((p: any) => (
          <View key={p.name} style={styles.profileRow}>
            <Text style={styles.value}>{p.name}</Text>
            <Text style={[styles.label, { flex: 1 }]}>
              {p.configured ? "configured" : "not configured"} · {p.installed ? "installed" : "not installed"}
            </Text>
          </View>
        ))}
      </ScrollView>

      {loading && <Text style={styles.label}>Refreshing…</Text>}
    </View>
  );
}

// ===== Controls =====

function WgControls({ theme, layout }: { theme: any; layout: any }) {
  const rotate = useRpc(wgRotate);
  const switchWg = useRpc(wgSwitch);
  const resumeAgents = useRpc(wgResumeAgents);
  const [result, setResult] = useState<string | null>(null);
  const [resultType, setResultType] = useState<"info" | "success" | "error">("info");
  const [loading, setLoading] = useState(false);

  const callRpc = async (fn: (input: any) => Promise<any>, input: any, label: string) => {
    setLoading(true);
    setResult(null);
    try {
      const res = await fn(input);
      setResult(`${label}: ${res.message || JSON.stringify(res)}`);
      setResultType(res.success !== false ? "success" : "error");
    } catch (e: any) {
      setResult(`${label} failed: ${String(e?.message || e)}`);
      setResultType("error");
    } finally {
      setLoading(false);
    }
  };

  const styles = useMemo(() => ({
    card: {
      padding: layout.compact ? 16 : 24,
      gap: 10,
      backgroundColor: theme.colors.surface0,
    },
    section: { color: theme.colors.foreground, fontSize: layout.compact ? 16 : 20, marginTop: 8 },
    button: {
      padding: 12,
      borderRadius: 8,
      backgroundColor: theme.colors.control,
      alignItems: "center" as const,
      marginBottom: 6,
    },
    buttonText: { color: theme.colors.foreground, fontSize: layout.compact ? 12 : 14 },
    result: {
      padding: 10,
      borderRadius: 6,
      backgroundColor: theme.colors.raised,
      fontSize: layout.compact ? 11 : 13,
      color: theme.colors.foreground,
    },
  }), [theme, layout.compact]);

  const colorFor = (t: string) =>
    t === "success" ? "#4ade80" : t === "error" ? "#f87171" : theme.colors.foregroundMuted;

  return (
    <View style={styles.card}>
      <Text style={styles.section}>Controls</Text>

      <Pressable
        accessibilityLabel="Refresh WireGuard status"
        onPress={() => {
          setResult("Status refresh triggered (auto-polls every 15s)");
          setResultType("info");
        }}
        style={styles.button}
      >
        <Text style={styles.buttonText}>Refresh Status</Text>
      </Pressable>

      <Pressable
        accessibilityLabel="Rotate to next WireGuard profile"
        onPress={() => callRpc(rotate, { confirm: true }, "Rotate")}
        style={styles.button}
        disabled={loading}
      >
        <Text style={styles.buttonText}>{loading ? "Rotating…" : "Rotate to Next Profile"}</Text>
      </Pressable>

      {PROFILES.map((profile) => (
        <Pressable
          key={profile}
          accessibilityLabel={`Switch to ${profile}`}
          onPress={() => callRpc(switchWg, { profile, confirm: true }, `Switch to ${profile}`)}
          style={[styles.button, { opacity: loading ? 0.5 : 1 }]}
          disabled={loading}
        >
          <Text style={styles.buttonText}>{loading ? "Switching…" : `Switch to ${profile}`}</Text>
        </Pressable>
      ))}

      <Pressable
        accessibilityLabel="Resume errored agents"
        onPress={() => callRpc(resumeAgents, { dryRun: false }, "Resume agents")}
        style={styles.button}
        disabled={loading}
      >
        <Text style={styles.buttonText}>{loading ? "Resuming…" : "Resume Errored Agents"}</Text>
      </Pressable>

      {result && (
        <Text style={[styles.result, { color: colorFor(resultType) }]}>{result}</Text>
      )}
    </View>
  );
}

// ===== Key Generation =====

function WgKeyGen({ theme, layout }: { theme: any; layout: any }) {
  const generateKeys = useRpc(wgGenerateKeys);
  const [keys, setKeys] = useState<{ privateKey: string; publicKey: string; presharedKey?: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const styles = useMemo(() => ({
    card: {
      padding: layout.compact ? 16 : 24,
      gap: 12,
      backgroundColor: theme.colors.surface0,
    },
    section: { color: theme.colors.foreground, fontSize: layout.compact ? 16 : 20, marginTop: 8 },
    button: {
      padding: 12,
      borderRadius: 8,
      backgroundColor: theme.colors.control,
      alignItems: "center" as const,
    },
    buttonText: { color: theme.colors.foreground, fontSize: layout.compact ? 12 : 14 },
    keyBox: {
      padding: 12,
      borderRadius: 6,
      backgroundColor: theme.colors.raised,
      fontSize: layout.compact ? 10 : 12,
      color: theme.colors.foregroundMuted,
      marginVertical: 4,
    },
    error: { color: "#f87171", fontSize: layout.compact ? 11 : 13, marginTop: 4 },
  }), [theme, layout.compact]);

  const generate = async () => {
    setLoading(true);
    setKeys(null);
    setError(null);
    try {
      const res = await generateKeys({});
      if (res.privateKey) {
        setKeys(res);
      } else {
        setError(res.message || "key generation failed");
      }
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.section}>WireGuard Key Generation</Text>
      <Pressable
        accessibilityLabel="Generate WireGuard keys"
        onPress={generate}
        style={styles.button}
        disabled={loading}
      >
        <Text style={styles.buttonText}>{loading ? "Generating…" : "Generate Key Pair"}</Text>
      </Pressable>
      {keys && (
        <>
          <Text style={[styles.keyBox, { color: theme.colors.foreground }]}>Private Key:</Text>
          <Text style={styles.keyBox}>{keys.privateKey}</Text>
          <Text style={[styles.keyBox, { color: theme.colors.foreground }]}>Public Key:</Text>
          <Text style={styles.keyBox}>{keys.publicKey}</Text>
          {keys.presharedKey && (
            <>
              <Text style={[styles.keyBox, { color: theme.colors.foreground }]}>Preshared Key:</Text>
              <Text style={styles.keyBox}>{keys.presharedKey}</Text>
            </>
          )}
        </>
      )}
      {error && <Text style={styles.error}>Error: {error}</Text>}
    </View>
  );
}

// ===== Profile Management =====

function WgProfilesPanel({ theme, layout }: { theme: any; layout: any }) {
  const listProfiles = useRpc(wgProfiles);
  const getConfig = useRpc(wgProfileConfig);
  const addProfile = useRpc(wgAddProfile);
  const removeProfile = useRpc(wgRemoveProfile);
  const [profiles, setProfiles] = useState<Array<{ name: string; configured: boolean; installed: boolean }>>([]);
  const [config, setConfig] = useState<{ name: string; config?: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newAddress, setNewAddress] = useState("");

  const styles = useMemo(() => ({
    card: {
      padding: layout.compact ? 16 : 24,
      gap: 12,
      backgroundColor: theme.colors.surface0,
    },
    section: { color: theme.colors.foreground, fontSize: layout.compact ? 16 : 20, marginTop: 8 },
    button: {
      padding: 12,
      borderRadius: 8,
      backgroundColor: theme.colors.control,
      alignItems: "center" as const,
      marginBottom: 6,
    },
    buttonText: { color: theme.colors.foreground, fontSize: layout.compact ? 12 : 14 },
    profileRow: {
      flexDirection: "row" as const,
      gap: 8,
      alignItems: "center" as const,
      paddingVertical: 4,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.border,
    },
    input: {
      borderWidth: 1,
      borderColor: theme.colors.border,
      borderRadius: 6,
      padding: 8,
      color: theme.colors.foreground,
      backgroundColor: theme.colors.surface0,
      fontSize: layout.compact ? 12 : 14,
      marginBottom: 8,
    },
    label: { color: theme.colors.foregroundMuted, fontSize: layout.compact ? 11 : 13 },
    value: { color: theme.colors.foreground, fontSize: layout.compact ? 11 : 13 },
    keyBox: {
      padding: 10,
      borderRadius: 6,
      backgroundColor: theme.colors.raised,
      fontSize: layout.compact ? 10 : 12,
      color: theme.colors.foreground,
    },
    error: { color: "#f87171", fontSize: layout.compact ? 11 : 13, marginTop: 4 },
    configBox: {
      padding: 10,
      borderRadius: 6,
      backgroundColor: theme.colors.raised,
      fontSize: layout.compact ? 10 : 12,
      color: theme.colors.foregroundMuted,
      maxHeight: layout.compact ? 150 : 200,
    },
  }), [theme, layout.compact]);

  const loadProfiles = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listProfiles({});
      setProfiles(res.profiles);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setLoading(false);
    }
  }, [listProfiles]);

  useEffect(() => {
    loadProfiles();
  }, [loadProfiles]);

  const viewConfig = async (name: string) => {
    setLoading(true);
    try {
      const res = await getConfig({ name });
      setConfig(res);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setLoading(false);
    }
  };

  const [resultText, setResultText] = useState<string | null>(null);
  const [resultType, setResultType] = useState<"info" | "success" | "error">("info");
  const setResultLocal = (text: string, type: "info" | "success" | "error") => {
    setResultText(text);
    setResultType(type);
  };

  const doAdd = async () => {
    if (!newName || !newAddress) {
      setError("name and address required");
      return;
    }
    setLoading(true);
    try {
      const res = await addProfile({
        name: newName,
        address: newAddress,
        privateKey: "",
        peerPublicKey: "",
        confirm: true,
      });
      setResultLocal(res.message || JSON.stringify(res), res.success !== false ? "success" : "error");
      if (res.success) loadProfiles();
    } catch (e: any) {
      setResultLocal(`Add failed: ${String(e?.message || e)}`, "error");
    } finally {
      setLoading(false);
    }
  };

  const doRemove = async (name: string) => {
    setLoading(true);
    try {
      const res = await removeProfile({ name, confirm: true });
      setResultLocal(res.message || JSON.stringify(res), res.success !== false ? "success" : "error");
      if (res.success) loadProfiles();
    } catch (e: any) {
      setResultLocal(`Remove failed: ${String(e?.message || e)}`, "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.section}>Profile Management</Text>

      <View style={{ flexDirection: "row" as const, gap: 8, marginBottom: 8 }}>
        <TextInput
          placeholder="Profile name (e.g. wg12)"
          value={newName}
          onChangeText={setNewName}
          style={[styles.input, { flex: 1 }]}
          autoCapitalize="none"
        />
        <TextInput
          placeholder="Address"
          value={newAddress}
          onChangeText={setNewAddress}
          style={[styles.input, { flex: 1 }]}
          autoCapitalize="none"
        />
      </View>
      <Pressable
        accessibilityLabel="Add profile"
        onPress={doAdd}
        style={styles.button}
        disabled={loading}
      >
        <Text style={styles.buttonText}>{loading ? "Adding…" : "Add Profile (dry keys)"}</Text>
      </Pressable>

      <Text style={[styles.section, { marginTop: 8 }]}>Configured Profiles</Text>
      {loading && <Text style={styles.label}>Loading…</Text>}
      {profiles.map((p) => (
        <View key={p.name} style={styles.profileRow}>
          <Text style={styles.value}>{p.name}</Text>
          <Text style={[styles.label, { flex: 1 }]}>
            {p.configured ? "configured" : "not configured"} · {p.installed ? "installed" : "not installed"}
          </Text>
          <Pressable
            accessibilityLabel={`View config ${p.name}`}
            onPress={() => viewConfig(p.name)}
            style={{ padding: 6 }}
          >
            <Text style={{ color: theme.colors.accent ?? "#60a5fa", fontSize: layout.compact ? 10 : 12 }}>config</Text>
          </Pressable>
          <Pressable
            accessibilityLabel={`Remove ${p.name}`}
            onPress={() => doRemove(p.name)}
            style={{ padding: 6 }}
          >
            <Text style={{ color: "#f87171", fontSize: layout.compact ? 10 : 12 }}>remove</Text>
          </Pressable>
        </View>
      ))}
      {config && (
        <>
          <Text style={[styles.section, { marginTop: 8 }]}>Config: {config.name}</Text>
          <Text style={styles.configBox}>{config.config || "(no config content)"}</Text>
        </>
      )}
      {error && <Text style={styles.error}>Error: {error}</Text>}
      {resultText && (
        <Text style={[styles.keyBox, { color: colorFor(resultType) }]}>{resultText}</Text>
      )}
    </View>
  );

  function colorFor(t: string) {
    return t === "success" ? "#4ade80" : t === "error" ? "#f87171" : theme.colors.foregroundMuted;
  }
}

// ===== Agent Status Lookup =====

function WgAgentLookup({ theme, layout }: { theme: any; layout: any }) {
  const agentStatus = useRpc(wgAgentStatus);
  const [agentId, setAgentId] = useState("");
  const [result, setResult] = useState<{ agentId: string; status: string; shortId?: string; title?: string; provider?: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const styles = useMemo(() => ({
    card: {
      padding: layout.compact ? 16 : 24,
      gap: 12,
      backgroundColor: theme.colors.surface0,
    },
    section: { color: theme.colors.foreground, fontSize: layout.compact ? 16 : 20, marginTop: 8 },
    input: {
      borderWidth: 1,
      borderColor: theme.colors.border,
      borderRadius: 6,
      padding: 8,
      color: theme.colors.foreground,
      backgroundColor: theme.colors.surface0,
      fontSize: layout.compact ? 12 : 14,
      marginBottom: 8,
    },
    button: {
      padding: 12,
      borderRadius: 8,
      backgroundColor: theme.colors.control,
      alignItems: "center" as const,
      marginBottom: 6,
    },
    buttonText: { color: theme.colors.foreground, fontSize: layout.compact ? 12 : 14 },
    resultBox: {
      padding: 10,
      borderRadius: 6,
      backgroundColor: theme.colors.raised,
      fontSize: layout.compact ? 11 : 13,
      color: theme.colors.foreground,
      marginTop: 4,
    },
    error: { color: "#f87171", fontSize: layout.compact ? 11 : 13, marginTop: 4 },
  }), [theme, layout.compact]);

  const lookup = async () => {
    if (!agentId) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await agentStatus({ agentId });
      setResult(res);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.section}>Agent Status Lookup</Text>
      <TextInput
        placeholder="Agent ID (e.g. 2a6e5254-ad95-4098-a915-bc188ab5990d)"
        value={agentId}
        onChangeText={setAgentId}
        style={[styles.input, { flex: 1 }]}
        autoCapitalize="none"
      />
      <Pressable
        accessibilityLabel="Lookup agent status"
        onPress={lookup}
        style={styles.button}
        disabled={loading}
      >
        <Text style={styles.buttonText}>{loading ? "Looking up…" : "Lookup Agent"}</Text>
      </Pressable>
      {result && (
        <Text style={styles.resultBox}>
          {result.agentId} · {result.status}{result.shortId ? ` (${result.shortId})` : ""}{result.provider ? ` · ${result.provider}` : ""}
        </Text>
      )}
      {error && <Text style={styles.error}>Error: {error}</Text>}
    </View>
  );
}

// ===== Deploy Host =====

function WgDeployHost({ theme, layout }: { theme: any; layout: any }) {
  const deployHost = useRpc(wgDeployHost);
  const [host, setHost] = useState("");
  const [user, setUser] = useState("root");
  const [port, setPort] = useState("22");
  const [result, setResult] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const styles = useMemo(() => ({
    card: {
      padding: layout.compact ? 16 : 24,
      gap: 12,
      backgroundColor: theme.colors.surface0,
    },
    section: { color: theme.colors.foreground, fontSize: layout.compact ? 16 : 20, marginTop: 8 },
    input: {
      borderWidth: 1,
      borderColor: theme.colors.border,
      borderRadius: 6,
      padding: 8,
      color: theme.colors.foreground,
      backgroundColor: theme.colors.surface0,
      fontSize: layout.compact ? 12 : 14,
      marginBottom: 8,
    },
    button: {
      padding: 12,
      borderRadius: 8,
      backgroundColor: theme.colors.control,
      alignItems: "center" as const,
      marginBottom: 6,
    },
    buttonText: { color: theme.colors.foreground, fontSize: layout.compact ? 12 : 14 },
    resultBox: {
      padding: 10,
      borderRadius: 6,
      backgroundColor: theme.colors.raised,
      fontSize: layout.compact ? 11 : 13,
      color: theme.colors.foreground,
      marginTop: 4,
    },
    error: { color: "#f87171", fontSize: layout.compact ? 11 : 13, marginTop: 4 },
    warning: { color: "#fbbf24", fontSize: layout.compact ? 11 : 13, marginTop: 4 },
  }), [theme, layout.compact]);

  const deploy = async () => {
    if (!host) { setError("host required"); return; }
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await deployHost({
        host,
        user,
        port: parseInt(port, 10) || 22,
        confirm: true,
      });
      setResult(res.message || JSON.stringify(res));
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.section}>Deploy WireGuard to Remote Host</Text>
      <Text style={[styles.warning, { fontSize: layout.compact ? 10 : 12 }]}>Warning: this runs SSH with sudo on the remote host.</Text>
      <TextInput
        placeholder="Host (hostname or IP)"
        value={host}
        onChangeText={setHost}
        style={[styles.input, { flex: 1 }]}
        autoCapitalize="none"
      />
      <TextInput
        placeholder="SSH user (default root)"
        value={user}
        onChangeText={setUser}
        style={[styles.input, { flex: 1 }]}
        autoCapitalize="none"
      />
      <TextInput
        placeholder="SSH port (default 22)"
        value={port}
        onChangeText={setPort}
        style={[styles.input, { flex: 1 }]}
        autoCapitalize="none"
      />
      <Pressable
        accessibilityLabel="Deploy WireGuard host"
        onPress={deploy}
        style={styles.button}
        disabled={loading}
      >
        <Text style={styles.buttonText}>{loading ? "Deploying…" : "Deploy to Host"}</Text>
      </Pressable>
      {result && <Text style={styles.resultBox}>{result}</Text>}
      {error && <Text style={styles.error}>Error: {error}</Text>}
    </View>
  );
}

// ===== Dashboard Surface =====

export function DashboardSurface({ theme, layout }: { theme: any; layout: any }) {
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <ScrollView contentContainerStyle={{ padding: layout.compact ? 16 : 24 }}>
        <WgStatusCard theme={theme} layout={layout} />
        <WgControls theme={theme} layout={layout} />
        <WgKeyGen theme={theme} layout={layout} />
        <WgProfilesPanel theme={theme} layout={layout} />
        <WgAgentLookup theme={theme} layout={layout} />
        <WgDeployHost theme={theme} layout={layout} />
      </ScrollView>
    </View>
  );
}

export function WorkspacePanel({ theme, layout, workspaceId }: PluginWorkspacePanelProps & { theme: any; layout: any }) {
  return (
    <View style={{ flex: 1, padding: layout.compact ? 16 : 24, backgroundColor: theme.colors.surface0 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: layout.compact ? 18 : 22, marginBottom: 12 }}>
        WireGuard
      </Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: layout.compact ? 12 : 14 }}>
        Workspace: {workspaceId}
      </Text>
      <Pressable
        accessibilityLabel="Open WireGuard dashboard"
        onPress={() => {}}
        style={{ padding: 12, borderRadius: 8, backgroundColor: theme.colors.control, marginTop: 12 }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: layout.compact ? 12 : 14 }}>Open Dashboard</Text>
      </Pressable>
    </View>
  );
}

export default function contribute(client: PluginClientContext) {
  // Surface
  client.addSurface("wg-dashboard", DashboardSurface as any);

  // Sidebar item (global)
  client.addSidebarItem({
    id: "wg-dashboard",
    title: "WireGuard",
    icon: "Shield",
    surface: "wg-dashboard",
  });

  // Workspace panel (per-workspace)
  client.addWorkspacePanel({
    id: "wg-dashboard-panel",
    title: "WireGuard",
    icon: "Shield",
    context: "workspace",
    Component: WorkspacePanel as any,
  });

  // Command Center: open dashboard
  client.addCommandCenterItem({
    id: "open-wg-dashboard",
    title: "WireGuard Dashboard",
    icon: "Shield",
    keywords: ["wireguard", "wg", "vpn", "tunnel", "rotate"],
    context: "global",
    onSelect(ctx: PluginGlobalCommandContext) {
      ctx.openSurface("wg-dashboard");
    },
  });

  // Command Center: rotate
  client.addCommandCenterItem({
    id: "wg-rotate",
    title: "Rotate WireGuard",
    icon: "RotateCcw",
    keywords: ["rotate", "wireguard", "vpn", "switch profile"],
    context: "global",
    onSelect(ctx: PluginGlobalCommandContext) {
      void ctx.rpc(wgRotate, { confirm: true }).then((_res: any) => {
        // Fire-and-forget; result shown in dashboard on next poll
      });
    },
  });

  return () => {};
}
