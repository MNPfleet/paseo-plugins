import { useAgent, usePaseo, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon, copyText, useToast } from "@getpaseo/plugin/client/react-native";
import { useCallback, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { advisorSuggestionSchema, displayAdvisorName, splitVerdict, type AdvisorSuggestion } from "../../shared/advisor";

/** Timeline row identity. Must match the kind/version the server appends. */
export const ADVISOR_SUGGESTION_KIND = "advisor-suggestion";
export const ADVISOR_SUGGESTION_VERSION = 1;

/** Re-exported so the client entry never re-declares the wire contract. */
export { advisorSuggestionSchema };

type PendingAction = "send" | "copy" | "why";

/**
 * Relative age for the row timestamp, not `Date.now()` at render time: the row
 * timestamp is stable, so the label does not re-render on every host update.
 */
export function formatRelativeTime(at: string, nowMs: number): string {
  const then = Date.parse(at);
  if (Number.isNaN(then)) return "";
  const seconds = Math.max(0, Math.round((nowMs - then) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/**
 * Prompt used by Ask why. Keeps the advisor in its own session, tool-free.
 *
 * `transcriptExcerpt` is the hook point for the Ask-why modal: the timeline row
 * carries no transcript, so the caller forwards whatever slice it holds. With
 * no excerpt — and with no `reason`, which only a v1.1+ server sets — this
 * returns exactly the prompt it always did, so older servers see no change.
 */
export function buildAskWhyPrompt(
  suggestion: AdvisorSuggestion,
  transcriptExcerpt?: string,
): string {
  const lines = [`You advised the user to send: "${suggestion.text}"`];

  // Forward field: absent on every pre-v1.1 server, so include it only when set.
  const reason = suggestion.reason?.trim();
  if (reason) lines.push(`You recorded your reasoning as: "${reason}"`);

  lines.push("");

  const excerpt = transcriptExcerpt?.trim();
  if (excerpt) lines.push("Relevant transcript:", excerpt, "");

  lines.push(
    "Why that? Answer in two to four sentences: the deciding factor, the risk you",
    "weighed, and what evidence would change your mind. Do not call tools.",
  );

  return lines.join("\n");
}

interface ActionButtonProps {
  label: string;
  icon: string;
  tone: "primary" | "ghost";
  compact: boolean;
  disabled: boolean;
  accessibilityLabel: string;
  onPress: () => void;
  styles: ReturnType<typeof buildStyles>;
}

function ActionButton({
  label,
  icon,
  tone,
  compact,
  disabled,
  accessibilityLabel,
  onPress,
  styles,
}: ActionButtonProps) {
  const base = tone === "primary" ? styles.primaryButton : styles.ghostButton;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        base,
        compact ? styles.compactButton : styles.wideButton,
        disabled ? styles.disabledButton : null,
        pressed && !disabled ? styles.pressedButton : null,
      ]}
    >
      <Icon
        name={icon}
        size={14}
        color={tone === "primary" ? styles.primaryLabel.color : styles.ghostLabel.color}
      />
      <Text style={[tone === "primary" ? styles.primaryLabel : styles.ghostLabel, compact ? styles.compactLabel : null]}>
        {label}
      </Text>
    </Pressable>
  );
}

function buildStyles(theme: PluginTimelineItemProps["theme"], compact: boolean) {
  const colors = theme.colors;
  const gap = compact ? 8 : 10;
  const radius = compact ? 12 : 14;
  // Body sizes track the host chat's standard text (15px): the verdict
  // matches it exactly (weight carries the hierarchy, not size) so the card
  // follows the user's system/host text setting with no plugin-specific
  // sizing. Per-plugin size settings can override these later — hook new
  // values into SYSTEM_BODY_SIZE / DETAIL_SIZE, not the styles below.
  const SYSTEM_BODY_SIZE = 15;
  const DETAIL_SIZE = 12;
  return {
    card: {
      backgroundColor: colors.surface1,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius,
      padding: compact ? 12 : 14,
      gap: compact ? 8 : 10,
    } as const,
    body: { flex: 1, gap: gap } as const,
    header: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 6,
      flexWrap: "wrap" as const,
    },
    advisorTitle: {
      color: colors.foreground,
      fontSize: compact ? 14 : 15,
      fontWeight: "600" as const,
      flexShrink: 1,
    },
    stateDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      flexShrink: 0,
    } as const,
    liveDot: {
      backgroundColor: colors.statusSuccess,
    } as const,
    snapshotDot: {
      backgroundColor: colors.statusWarning,
    } as const,
    warnBadge: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 4,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface2,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
      flexShrink: 0,
    },
    warnLabel: {
      color: colors.statusWarning,
      fontSize: compact ? 11 : 12,
      fontWeight: "600" as const,
    },
    verdictText: {
      color: colors.foreground,
      fontSize: SYSTEM_BODY_SIZE,
      lineHeight: 21,
      fontWeight: "700" as const,
    },
    detailText: {
      color: colors.foregroundMuted,
      fontSize: DETAIL_SIZE,
      lineHeight: 16,
    },
    // Info tier body: same 15px host-standard size, regular weight — the
    // bold verdict weight is reserved for decision cards so the two tiers
    // read differently at a glance.
    noticeText: {
      color: colors.foreground,
      fontSize: SYSTEM_BODY_SIZE,
      lineHeight: 21,
      fontWeight: "400" as const,
    },
    actions: {
      flexDirection: "row" as const,
      flexWrap: "wrap" as const,
      gap: compact ? 8 : 10,
    },
    primaryButton: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      gap: 6,
      backgroundColor: colors.accent,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.accent,
    },
    ghostButton: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      gap: 6,
      backgroundColor: colors.surface2,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
    },
    compactButton: {
      // Slim action row: 36px targets save vertical space on phones while
      // staying tappable. Equal-width columns keep every target in reach.
      flexGrow: 1,
      flexBasis: 0,
      minHeight: 36,
      paddingHorizontal: 8,
      paddingVertical: 4,
    },
    wideButton: {
      flexGrow: 0,
      flexShrink: 0,
      minHeight: 34,
      paddingHorizontal: 14,
    },
    pressedButton: { opacity: 0.7 } as const,
    disabledButton: { opacity: 0.55 } as const,
    primaryLabel: {
      color: colors.accentForeground,
      fontSize: 13,
      fontWeight: "600" as const,
    },
    ghostLabel: {
      color: colors.foreground,
      fontSize: compact ? 14 : 13,
      fontWeight: "500" as const,
    },
    compactLabel: { fontSize: 13 } as const,
  };
}

/**
 * Timeline card for one advisor suggestion. Display only: it never decides who
 * advises whom, and it never sends anything the user did not press.
 */
export function AdvisorSuggestionCard(props: PluginTimelineItemProps<AdvisorSuggestion>) {
  const { agentId, item, layout, theme, timestamp } = props;
  const suggestion = item.data;
  const compact = layout.compact;
  const toast = useToast();
  const paseo = usePaseo();
  const styles = useMemo(() => buildStyles(theme, compact), [theme, compact]);

  // Info tier renders as its own slim card. Tier is fixed by the row id at
  // publish time (rows are never upgraded across tiers), so branching after
  // these first hooks is safe.
  if (suggestion.tier === "info") return <InfoNoticeCard {...props} />;

  const primaryTitle = useAgent(agentId, (agent) => agent.title);
  const advisorTitle = useAgent(suggestion.advisorId, (agent) => agent.title) ?? suggestion.advisorTitle;
  // Daemon titles carry seat UUIDs ("Paul decision-seat (89a50b88-…)") —
  // show the first name; identity still rides advisorId.
  const advisorShort = displayAdvisorName(advisorTitle);
  const primaryLabel = primaryTitle ?? "the agent";
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [sent, setSent] = useState(false);

  const when = useMemo(
    () => formatRelativeTime(suggestion.at, timestamp.getTime()),
    [suggestion.at, timestamp],
  );

  const onSend = useCallback(async () => {
    if (pending) return;
    setPending("send");
    try {
      await paseo.agents.ref(agentId).send(suggestion.text);
      setSent(true);
      toast.show(`Sent to ${primaryLabel}`, { variant: "success" });
    } catch {
      try {
        await copyText(suggestion.text);
        toast.show("Could not send. Copied the suggestion instead.", { variant: "warning" });
      } catch {
        toast.error("Could not send or copy this suggestion");
      }
    } finally {
      setPending(null);
    }
  }, [agentId, paseo, pending, primaryLabel, suggestion.text, toast]);

  const onCopy = useCallback(async () => {
    if (pending) return;
    setPending("copy");
    try {
      await copyText(suggestion.text);
      toast.show("Suggestion copied");
    } catch {
      toast.error("Could not copy this suggestion");
    } finally {
      setPending(null);
    }
  }, [pending, suggestion.text, toast]);

  const onAskWhy = useCallback(async () => {
    if (pending || suggestion.advisorId === agentId) return;
    setPending("why");
    try {
      await paseo.agents.ref(suggestion.advisorId).send(buildAskWhyPrompt(suggestion));
      toast.show(`Asked ${advisorShort}. Open their agent to read the answer.`, {
        variant: "info",
      });
    } catch {
      toast.error(`Could not reach ${advisorShort}`);
    } finally {
      setPending(null);
    }
  }, [advisorShort, agentId, paseo, pending, suggestion, toast]);

  const busy = pending !== null;
  const { verdict, detail } = useMemo(
    () => splitVerdict(suggestion.text),
    [suggestion.text],
  );
  // Fallback state keeps the explicit warning pill (user-asked): the dot
  // alone proved too easy to miss. Live state stays a quiet green dot.
  const stateLabel = suggestion.live ? "Live advisor turn" : "Snapshot suggestion, not a live turn";
  const body = (
    <View style={styles.body}>
      <View style={styles.header}>
        {suggestion.live ? (
          <View
            style={[styles.stateDot, styles.liveDot]}
            accessibilityLabel={stateLabel}
          />
        ) : null}
        <Icon name="Lightbulb" size={compact ? 14 : 15} color={theme.colors.accent} />
        <Text style={styles.advisorTitle} numberOfLines={1}>
          {when ? `${advisorShort} · ${when}` : advisorShort}
        </Text>
        {!suggestion.live ? (
          <View style={styles.warnBadge} accessibilityLabel={stateLabel}>
            <Icon name="TriangleAlert" size={12} color={theme.colors.statusWarning} />
            <Text style={styles.warnLabel} numberOfLines={1}>busy</Text>
          </View>
        ) : null}
      </View>

      <Text style={styles.verdictText} selectable>
        {verdict}
      </Text>
      {detail ? <Text style={styles.detailText} selectable>{detail}</Text> : null}

      <View style={styles.actions}>
        <ActionButton
          label={sent ? "Sent" : "Send"}
          icon="Send"
          tone="primary"
          compact={compact}
          disabled={busy || sent}
          accessibilityLabel={
            sent
              ? `Suggestion already sent to ${primaryLabel}`
              : `Send this suggestion to ${primaryLabel}`
          }
          onPress={() => void onSend()}
          styles={styles}
        />
        <ActionButton
          label="Copy"
          icon="Copy"
          tone="ghost"
          compact={compact}
          disabled={busy}
          accessibilityLabel="Copy this suggestion"
          onPress={() => void onCopy()}
          styles={styles}
        />
        <ActionButton
          label="Ask why"
          icon="CircleHelp"
          tone="ghost"
          compact={compact}
          disabled={busy || suggestion.advisorId === agentId}
          accessibilityLabel={`Ask ${advisorShort} why they suggested this`}
          onPress={() => void onAskWhy()}
          styles={styles}
        />
      </View>
    </View>
  );

  // One card style for both states: the header pill/dot carries
  // live-vs-snapshot, so no status rail.
  return <View style={styles.card}>{body}</View>;
}

const VIA_LABELS: Record<string, string> = {
  notify: "notified",
  sweep: "sweep",
  brief: "brief",
};

/**
 * Info-tier card (second tier): notices the light seat or any notify tool
 * posts into an agent's chat during its turn. Slim on purpose — one line of
 * context, Copy + Dismiss only. Never a Send button: info does not route
 * into the primary's conversation.
 */
function InfoNoticeCard(props: PluginTimelineItemProps<AdvisorSuggestion>) {
  const { item, layout, theme, timestamp } = props;
  const suggestion = item.data;
  const compact = layout.compact;
  const toast = useToast();
  const styles = useMemo(() => buildStyles(theme, compact), [theme, compact]);

  const advisorTitle = useAgent(suggestion.advisorId, (agent) => agent.title) ?? suggestion.advisorTitle;
  const advisorShort = displayAdvisorName(advisorTitle);
  const viaLabel = VIA_LABELS[suggestion.via ?? "notify"] ?? "notified";
  const when = useMemo(
    () => formatRelativeTime(suggestion.at, timestamp.getTime()),
    [suggestion.at, timestamp],
  );
  const { verdict } = useMemo(() => splitVerdict(suggestion.text), [suggestion.text]);

  const [dismissed, setDismissed] = useState(false);
  const onCopy = useCallback(async () => {
    try {
      await copyText(suggestion.text);
      toast.show("Notice copied");
    } catch {
      toast.error("Could not copy this notice");
    }
  }, [suggestion.text, toast]);

  if (dismissed) return null;
  return (
    <View style={styles.card}>
      <View style={styles.body}>
        <View style={styles.header}>
          <View style={[styles.stateDot, styles.liveDot]} accessibilityLabel="Info notice" />
          <Icon name="Info" size={compact ? 14 : 15} color={theme.colors.accent} />
          <Text style={styles.advisorTitle} numberOfLines={1}>
            {when ? `${advisorShort} · ${viaLabel} · ${when}` : `${advisorShort} · ${viaLabel}`}
          </Text>
        </View>
        <Text style={styles.noticeText} selectable>
          {verdict}
        </Text>
        <View style={styles.actions}>
          <ActionButton
            label="Copy"
            icon="Copy"
            tone="ghost"
            compact={compact}
            disabled={false}
            accessibilityLabel="Copy this notice"
            onPress={() => void onCopy()}
            styles={styles}
          />
          <ActionButton
            label="Dismiss"
            icon="X"
            tone="ghost"
            compact={compact}
            disabled={false}
            accessibilityLabel="Dismiss this notice"
            onPress={() => setDismissed(true)}
            styles={styles}
          />
        </View>
      </View>
    </View>
  );
}