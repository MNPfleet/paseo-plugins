import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useSettings } from "@getpaseo/plugin/client";
import { Text } from "react-native";
import { arfSettings } from "../shared/settings";
import { Banner, Card, Muted, ScreenShell, SectionTitle } from "./components";

export function FleetSettingsScreen({ theme }: PluginSurfaceProps) {
  const state = useSettings(arfSettings);

  return (
    <ScreenShell theme={theme} testID="arf-settings-screen">
      <SectionTitle
        theme={theme}
        title="Agent Relay Fleet settings"
        hint="Settings are host-scoped and edited in Paseo's plugin settings. This screen shows the values the server is using."
      />
      {state.status === "loading" ? <Muted theme={theme}>Loading settings…</Muted> : null}
      {state.status === "error" ? (
        <Banner theme={theme} tone="danger" title="Settings unavailable">
          {state.error}
        </Banner>
      ) : null}
      {state.status === "invalid" ? (
        <Banner theme={theme} tone="danger" title="Settings invalid">
          {state.error}
        </Banner>
      ) : null}
      {state.status === "ready" ? (
        <Card theme={theme}>
          <SettingLine theme={theme} label="Data directory" value={state.values.dataDir} />
          <SettingLine theme={theme} label="Paseo CLI" value={state.values.paseoCliPath} />
          <SettingLine
            theme={theme}
            label="Paseo home override"
            value={state.values.paseoHome ?? "not set"}
          />
          <SettingLine
            theme={theme}
            label="CLI timeout"
            value={`${state.values.cliTimeoutMs} ms`}
          />
          <SettingLine
            theme={theme}
            label="Acknowledgement window"
            value={`${state.values.ackTimeoutMs} ms`}
          />
          <SettingLine
            theme={theme}
            label="Rate limit"
            value={`${state.values.ratePerSecond} calls/s`}
          />
          <SettingLine
            theme={theme}
            label="Concurrency"
            value={`${state.values.maxConcurrent} active, ${state.values.maxQueue} queued`}
          />
          <SettingLine
            theme={theme}
            label="Receipt retention"
            value={`${Math.round(state.values.receiptTtlMs / 3_600_000)} h`}
          />
          <SettingLine
            theme={theme}
            label="Telemetry"
            value={state.values.telemetryEnabled ? "enabled (local JSONL)" : "disabled"}
          />
          <SettingLine
            theme={theme}
            label="Strict acknowledgement"
            value={state.values.strictAck ? "enabled" : "disabled"}
          />
        </Card>
      ) : null}
      <Card theme={theme}>
        <SectionTitle theme={theme} title="Data handling" />
        <Muted theme={theme}>
          The plugin stores the seat registry, host approvals, delivery receipts, and optional
          telemetry under the data directory. Registry, receipt, and host files are written
          atomically with 0600 permissions. Telemetry contains event names, statuses, seat ids, and
          hashed host references, never message text, prompts, stderr, labels, or endpoints.
        </Muted>
        <Muted theme={theme}>
          Removing the plugin does not delete the data directory. Purge it from the Health tab
          before uninstalling if you want the data gone.
        </Muted>
      </Card>
    </ScreenShell>
  );
}

function SettingLine({
  theme,
  label,
  value,
}: {
  theme: PluginSurfaceProps["theme"];
  label: string;
  value: string;
}) {
  return (
    <>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
        {label}
      </Text>
      <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>{value}</Text>
    </>
  );
}
