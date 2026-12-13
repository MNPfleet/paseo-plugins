import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { useMutation } from "@tanstack/react-query";
import {
  type PluginScreenProps,
  useComposers,
  useRpc,
} from "@getpaseo/plugin/client";
import {
  AgentChat,
  HtmlFrame,
  type HtmlFrameErrorEvent,
  type HtmlFrameHandle,
} from "@getpaseo/plugin/client/ui";
import {
  RPC_TIMEOUT_MS,
  displayText,
  withTimeout,
} from "../shared/bridge-core";
import type { NormalizedOutput, TelemetryOutput } from "../shared/bridge";
import { normalizeRpc, statsRpc } from "../shared/bridge";
import { FRAME_CSP } from "./csp";
import { FRAME_HTML } from "./frame-html";
import {
  createFrameBridge,
  dedupeFor,
  type BridgeStatus,
  type FrameBridge,
  type NormalizeInput,
} from "./bridge-client";

const SCREEN_TITLE = "Agent chat + structured input";

export function ChatScreen({ theme, layout, params, navigation }: PluginScreenProps) {
  const [agentId, setAgentId] = useState(typeof params.agentId === "string" ? params.agentId : "");
  const [active, setActive] = useState(true);
  const [status, setStatus] = useState<BridgeStatus>({
    kind: "idle",
    code: "INIT",
    message: "Waiting for the frame handshake",
    at: 0,
  });
  const [frameError, setFrameError] = useState<string | null>(null);
  const [clientStats, setClientStats] = useState(() => ({
    received: 0,
    accepted: 0,
    rejected: 0,
    duplicates: 0,
    rateLimited: 0,
  }));
  const [serverStats, setServerStats] = useState<TelemetryOutput | null>(null);

  const frameRef = useRef<HtmlFrameHandle>(null);
  const [composer] = useComposers({ agentId });
  const normalizeRpcFn = useRpc(normalizeRpc);
  const statsRpcFn = useRpc(statsRpc);

  const normalizeAsync = useCallback(
    (input: NormalizeInput): Promise<NormalizedOutput> =>
      withTimeout(normalizeRpcFn(input), RPC_TIMEOUT_MS),
    [normalizeRpcFn],
  );

  const refreshStats = useMutation({
    mutationFn: () => withTimeout(statsRpcFn({}), RPC_TIMEOUT_MS),
    onSuccess: (data) => setServerStats(data),
  });

  // Refs keep a single bridge instance alive across renders; dedupe state is
  // shared per agent so a second mount cannot inject the same message twice.
  const latest = useRef({
    active,
    composer,
    normalizeAsync,
    setActive,
  });
  latest.current = { active, composer, normalizeAsync, setActive };

  const bridgeRef = useRef<FrameBridge | null>(null);

  const bridge: FrameBridge = useMemo(
    () =>
      createFrameBridge({
        agentId,
        composers: () => (latest.current.composer ? [latest.current.composer] : []),
        normalize: (input) => latest.current.normalizeAsync(input),
        postToFrame: (message) => {
          if (!frameRef.current) {
            latest.current.setActive(false);
            return;
          }
          frameRef.current.postMessage(message);
        },
        onStatus: (next) => {
          setStatus(next);
          const snapshot = bridgeRef.current?.stats();
          if (snapshot) {
            setClientStats({
              received: snapshot.received,
              accepted: snapshot.accepted,
              rejected: snapshot.rejected,
              duplicates: snapshot.duplicates,
              rateLimited: snapshot.rateLimited,
            });
          }
        },
        isActive: () => latest.current.active,
        onCancel: () => latest.current.setActive(false),
        dedupe: dedupeFor(agentId),
      }),
    [agentId],
  );

  bridgeRef.current = bridge;

  const palette = theme.colors;
  const compact = layout.compact;
  const hasAgentChat = typeof AgentChat === "function";
  const hasHtmlFrame = typeof HtmlFrame === "function";
  const canOpenAgent = typeof navigation?.openAgent === "function";
  const hasAgentId = agentId.trim().length > 0;

  const styles = useMemo(
    () => ({
      root: {
        flex: 1,
        padding: compact ? 12 : 20,
        backgroundColor: palette.surface0,
      },
      title: {
        color: palette.foreground,
        fontSize: compact ? 17 : 21,
        fontWeight: "600" as const,
        marginBottom: 4,
      },
      muted: { color: palette.foregroundMuted, fontSize: 12 },
      normal: { color: palette.foreground, fontSize: 13 },
      input: {
        color: palette.foreground,
        borderColor: palette.foregroundMuted,
        borderWidth: 1,
        borderRadius: 6,
        paddingHorizontal: 8,
        paddingVertical: 5,
        flex: 1,
      },
      button: {
        borderColor: palette.foregroundMuted,
        borderWidth: 1,
        borderRadius: 6,
        paddingHorizontal: 10,
        paddingVertical: 6,
        marginRight: 6,
      },
      frameBox: {
        borderColor: palette.foregroundMuted,
        borderWidth: 1,
        borderRadius: 6,
        overflow: "hidden" as const,
      },
      chatBox: { flex: 1, minHeight: compact ? 160 : 220 },
    }),
    [compact, palette.foreground, palette.foregroundMuted, palette.surface0],
  );

  const handleFrameError = (event: HtmlFrameErrorEvent) => {
    const text = `${event.type}: ${displayText(event.message)}`;
    setFrameError(text.slice(0, 200));
  };

  const statsLine = `client in=${clientStats.received} ok=${clientStats.accepted} rejected=${clientStats.rejected} dup=${clientStats.duplicates} throttled=${clientStats.rateLimited}`;

  return (
    <View style={styles.root}>
      <Text style={styles.title}>{SCREEN_TITLE}</Text>
      <Text style={styles.muted}>
        Platform: {layout.platform} | frame reports its own value
      </Text>

      <View style={{ flexDirection: "row", alignItems: "center", marginTop: 10, marginBottom: 6 }}>
        <TextInput
          style={styles.input}
          value={agentId}
          onChangeText={setAgentId}
          placeholder="Agent id (configurable)"
          placeholderTextColor={palette.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          testID="agent-id-input"
        />
      </View>

      <Text style={styles.normal} testID="bridge-status">
        Bridge: [{status.code}] {status.message}
      </Text>
      <Text style={styles.muted} testID="client-stats">{statsLine}</Text>
      <Text style={styles.muted} testID="server-stats">
        Daemon: received={serverStats?.received ?? "-"} accepted={serverStats?.accepted ?? "-"} rejected={serverStats?.rejected ?? "-"}
      </Text>
      {frameError ? <Text style={styles.normal}>Frame error: {frameError}</Text> : null}

      {!hasAgentId ? (
        <View style={{ marginTop: 10 }}>
          <Text style={styles.normal}>Enter an agent id above to show the live conversation.</Text>
        </View>
      ) : hasAgentChat ? (
        <View style={[styles.chatBox, { marginTop: 10 }]}>
          <AgentChat
            agentId={agentId}
            composer={{ controls: "none", placeholder: "Structured input lands here - press Send yourself" }}
            testID="embedded-agent-chat"
          />
        </View>
      ) : (
        <View style={{ marginTop: 10 }}>
          <Text style={styles.normal}>
            This Paseo app predates embedded AgentChat. Open the agent tab instead.
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={!canOpenAgent || !hasAgentId}
            onPress={() => navigation?.openAgent({ agentId })}
            style={styles.button}
          >
            <Text style={styles.normal}>Open agent</Text>
          </Pressable>
        </View>
      )}

      {hasHtmlFrame ? (
        <View style={[styles.frameBox, { marginTop: 10 }]}>
          <HtmlFrame
            ref={frameRef}
            html={FRAME_HTML}
            csp={FRAME_CSP}
            autoHeight={{ min: 160, max: compact ? 320 : 520 }}
            active={active}
            onMessage={(message) => {
              void bridge.handleMessage(message).catch(() => undefined);
            }}
            onError={handleFrameError}
            onLoad={() => {
              setStatus((current) =>
                current.kind === "error"
                  ? current
                  : { kind: "idle", code: "LOADED", message: "Frame loaded", at: Date.now() },
              );
            }}
            testID="structured-input-frame"
          />
        </View>
      ) : (
        <Text style={styles.normal} testID="frame-unavailable">
          This Paseo app predates HtmlFrame. Update the app to use structured input.
        </Text>
      )}

      <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 10 }}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setActive((value) => !value)}
          style={styles.button}
          testID="toggle-frame"
        >
          <Text style={styles.normal}>{active ? "Close frame (unmount)" : "Reopen frame"}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            bridge.reset();
            setClientStats({ received: 0, accepted: 0, rejected: 0, duplicates: 0, rateLimited: 0 });
          }}
          style={styles.button}
          testID="reset-counters"
        >
          <Text style={styles.normal}>Reset counters</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => refreshStats.mutate()}
          style={styles.button}
          testID="refresh-stats"
        >
          <Text style={styles.normal}>Refresh daemon stats</Text>
        </Pressable>
      </View>
    </View>
  );
}
