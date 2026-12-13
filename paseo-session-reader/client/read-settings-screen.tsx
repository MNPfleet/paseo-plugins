// Plugin settings screen: Auto-read, Speed, Tap behavior.
//
// Hosted by the app's Settings (addSettingsScreen). React Native only, theme
// tokens only — no hardcoded colors, so the screen follows light/dark theme.
// `useSettings` exposes loading/ready/invalid/error; defaults are never shown
// as saved while loading, and save() returns false on conflict (no throw).
import React from "react";
import { Pressable, Text, View } from "react-native";
import { useSettings } from "@getpaseo/plugin/client";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SPEED_KEYS, VOICE_KEYS, readSettings, type SpeedKey, type VoiceKey } from "../shared/read-settings";

type Values = { autoRead: boolean; speed: SpeedKey; tapMode: "toggle" | "reread"; voice: VoiceKey };

function Row({
  title,
  description,
  children,
  muted,
  gap,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
  muted: string | undefined;
  gap: number;
}) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ fontSize: 13, fontWeight: "700" }}>{title}</Text>
      <Text style={{ color: muted, fontSize: 11 }}>{description}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap }}>{children}</View>
    </View>
  );
}

function Chip({
  label,
  active,
  onPress,
  colors,
  border,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  colors: { text: string | undefined; bg: string | undefined; muted: string | undefined };
  border: string | undefined;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: border,
        backgroundColor: active ? colors.text : colors.bg,
      }}
    >
      <Text
        style={{
          fontSize: 12,
          fontWeight: active ? "700" : "500",
          color: active ? colors.bg : colors.muted,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function ReadSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const state = useSettings(readSettings);
  const c: any = (theme as any)?.colors ?? {};
  const colors = {
    text: c.foreground,
    bg: c.surface ?? c.surface1,
    muted: c.foregroundMuted,
    surface2: c.surface2,
  };
  const border = c.border;
  const gap = layout?.compact ? 6 : 8;

  if (state.status === "loading") {
    return (
      <View style={{ gap }}>
        <Text style={{ color: colors.muted, fontSize: 12 }}>Loading reader settings…</Text>
      </View>
    );
  }
  if (state.status === "error" || state.status === "invalid") {
    return (
      <View style={{ gap }}>
        <Text style={{ fontSize: 13, fontWeight: "700" }}>Reader settings unavailable</Text>
        <Text style={{ color: colors.muted, fontSize: 11 }}>
          {state.status === "error" ? state.error : `Saved data invalid: ${state.error}`}
        </Text>
      </View>
    );
  }

  const values = state.values as Values;
  const save = (next: Values) => {
    void state.save(next, state.revision);
  };

  return (
    <View style={{ gap: gap + 4 }}>
      <Row
        title="Auto-read"
        description="Read each completed agent reply aloud automatically. Applies to every client on this host."
        muted={colors.muted}
        gap={gap}
      >
        <Chip
          label="On"
          active={values.autoRead}
          onPress={() => save({ ...values, autoRead: true })}
          colors={colors}
          border={border}
        />
        <Chip
          label="Off"
          active={!values.autoRead}
          onPress={() => save({ ...values, autoRead: false })}
          colors={colors}
          border={border}
        />
      </Row>
      <Row
        title="Speed"
        description="Playback speed for pill and slash reads."
        muted={colors.muted}
        gap={gap}
      >
        {SPEED_KEYS.map((key) => (
          <Chip
            key={key}
            label={`${key}x`}
            active={values.speed === key}
            onPress={() => save({ ...values, speed: key })}
            colors={colors}
            border={border}
          />
        ))}
      </Row>
      <Row
        title="Voice"
        description="Narration voice. Switching drops the warm worker; the next read reloads it."
        muted={colors.muted}
        gap={gap}
      >
        {VOICE_KEYS.map((key) => (
          <Chip
            key={key}
            label={key === "norman" ? "Male" : "Female"}
            active={values.voice === key}
            onPress={() => save({ ...values, voice: key })}
            colors={colors}
            border={border}
          />
        ))}
      </Row>
      <Row
        title="Tap behavior"
        description="Toggle stops playback while reading. Re-read restarts the last message instead (stop via slash)."
        muted={colors.muted}
        gap={gap}
      >
        <Chip
          label="Toggle"
          active={values.tapMode === "toggle"}
          onPress={() => save({ ...values, tapMode: "toggle" })}
          colors={colors}
          border={border}
        />
        <Chip
          label="Re-read"
          active={values.tapMode === "reread"}
          onPress={() => save({ ...values, tapMode: "reread" })}
          colors={colors}
          border={border}
        />
      </Row>
      {state.saving ? (
        <Text style={{ color: colors.muted, fontSize: 11 }}>Saving…</Text>
      ) : null}
      {state.saveError ? (
        <Text style={{ fontSize: 11 }}>{state.saveError}</Text>
      ) : null}
    </View>
  );
}
