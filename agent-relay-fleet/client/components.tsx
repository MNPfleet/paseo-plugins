import type { PluginTheme } from "@getpaseo/plugin";
import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { StyleProp, ViewStyle } from "react-native";

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

const TONE_COLORS: Record<Tone, keyof PluginTheme["colors"]> = {
  neutral: "foregroundMuted",
  info: "accent",
  success: "statusSuccess",
  warning: "statusWarning",
  danger: "statusDanger",
};

export function ScreenShell({
  theme,
  children,
  testID,
}: {
  theme: PluginTheme;
  children: ReactNode;
  testID?: string;
}) {
  return (
    <ScrollView
      testID={testID}
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={styles.shell}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

export function Card({
  theme,
  children,
  style,
  testID,
}: {
  theme: PluginTheme;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  return (
    <View
      testID={testID}
      style={[
        styles.card,
        { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function SectionTitle({
  theme,
  title,
  hint,
  trailing,
}: {
  theme: PluginTheme;
  title: string;
  hint?: string;
  trailing?: ReactNode;
}) {
  return (
    <View style={styles.sectionTitleRow}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.sectionTitle, { color: theme.colors.foreground }]}>{title}</Text>
        {hint ? (
          <Text style={[styles.hint, { color: theme.colors.foregroundMuted }]}>{hint}</Text>
        ) : null}
      </View>
      {trailing}
    </View>
  );
}

export function Chip({
  theme,
  label,
  tone = "neutral",
}: {
  theme: PluginTheme;
  label: string;
  tone?: Tone;
}) {
  const color = theme.colors[TONE_COLORS[tone]];
  return (
    <View style={[styles.chip, { borderColor: color, backgroundColor: `${color}1a` }]}>
      <Text style={[styles.chipText, { color }]}>{label}</Text>
    </View>
  );
}

export function Banner({
  theme,
  tone,
  title,
  children,
}: {
  theme: PluginTheme;
  tone: Tone;
  title?: string;
  children: ReactNode;
}) {
  const color = theme.colors[TONE_COLORS[tone]];
  return (
    <View style={[styles.banner, { borderColor: color, backgroundColor: `${color}14` }]}>
      {title ? <Text style={[styles.bannerTitle, { color }]}>{title}</Text> : null}
      <Text style={[styles.bannerBody, { color: theme.colors.foreground }]}>{children}</Text>
    </View>
  );
}

export function ActionButton({
  theme,
  label,
  onPress,
  variant = "secondary",
  disabled = false,
  busy = false,
  testID,
}: {
  theme: PluginTheme;
  label: string;
  onPress(): void;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean;
  busy?: boolean;
  testID?: string;
}) {
  const background =
    variant === "primary"
      ? theme.colors.accent
      : variant === "danger"
        ? theme.colors.statusDanger
        : variant === "ghost"
          ? "transparent"
          : theme.colors.surface2;
  const foreground =
    variant === "primary"
      ? theme.colors.accentForeground
      : variant === "danger"
        ? theme.colors.surface0
        : theme.colors.foreground;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: background,
          borderColor: variant === "ghost" ? theme.colors.border : background,
          opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
        },
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={foreground} /> : null}
      <Text style={[styles.buttonText, { color: foreground }]}>{label}</Text>
    </Pressable>
  );
}

export function Field({
  theme,
  label,
  value,
  onChangeText,
  placeholder,
  secure = false,
  multiline = false,
  autoCapitalize = "none",
  hint,
  testID,
}: {
  theme: PluginTheme;
  label: string;
  value: string;
  onChangeText(value: string): void;
  placeholder?: string;
  secure?: boolean;
  multiline?: boolean;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  hint?: string;
  testID?: string;
}) {
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: theme.colors.foregroundMuted }]}>{label}</Text>
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.colors.foregroundMuted}
        secureTextEntry={secure}
        multiline={multiline}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        style={[
          styles.input,
          multiline ? styles.inputMultiline : null,
          {
            color: theme.colors.foreground,
            backgroundColor: theme.colors.surface0,
            borderColor: theme.colors.border,
          },
        ]}
      />
      {hint ? <Text style={[styles.hint, { color: theme.colors.foregroundMuted }]}>{hint}</Text> : null}
    </View>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.row, style]}>{children}</View>;
}

export function Muted({ theme, children }: { theme: PluginTheme; children: ReactNode }) {
  return <Text style={[styles.muted, { color: theme.colors.foregroundMuted }]}>{children}</Text>;
}

export function Mono({ theme, children }: { theme: PluginTheme; children: ReactNode }) {
  return <Text style={[styles.mono, { color: theme.colors.foregroundMuted }]}>{children}</Text>;
}

export function EmptyState({
  theme,
  title,
  body,
}: {
  theme: PluginTheme;
  title: string;
  body: string;
}) {
  return (
    <Card theme={theme}>
      <Text style={[styles.emptyTitle, { color: theme.colors.foreground }]}>{title}</Text>
      <Text style={[styles.muted, { color: theme.colors.foregroundMuted }]}>{body}</Text>
    </Card>
  );
}

export function formatTime(iso: string | undefined): string {
  if (!iso) return "never";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "unknown";
  return date.toISOString().replace("T", " ").slice(0, 19) + "Z";
}

const styles = StyleSheet.create({
  shell: {
    padding: 16,
    gap: 16,
    paddingBottom: 48,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  sectionTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 2,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: "600",
  },
  hint: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 2,
  },
  muted: {
    fontSize: 13,
    lineHeight: 19,
  },
  mono: {
    fontSize: 12,
    fontFamily: "monospace",
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  chipText: {
    fontSize: 11,
    fontWeight: "600",
  },
  banner: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 4,
  },
  bannerTitle: {
    fontSize: 13,
    fontWeight: "700",
  },
  bannerBody: {
    fontSize: 13,
    lineHeight: 19,
  },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 34,
  },
  buttonText: {
    fontSize: 13,
    fontWeight: "600",
  },
  field: {
    gap: 4,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    minHeight: 38,
  },
  inputMultiline: {
    minHeight: 96,
    textAlignVertical: "top",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
});
