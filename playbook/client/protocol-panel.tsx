import { View, Text, ScrollView, Switch, StyleSheet } from "react-native";

type ProtocolStatusPanelProps = {
  theme?: { colors?: { background?: string; surface?: string; text?: string; textSecondary?: string; accent?: string } };
  layout?: { compact?: boolean };
};

const STANDING_RULES = [
  { id: "rule-1", title: "UUID lane.log line before any spawn/dispatch", category: "monitored" as const, source: "ELLIS-PROTOCOL-TEMPLATE S2 rule 1" },
  { id: "rule-2", title: "Permit-queue check every turn", category: "monitored" as const, source: "ELLIS-PROTOCOL-TEMPLATE S2 rule 2" },
  { id: "rule-3", title: "Relay verdicts unfiltered same turn", category: "monitored" as const, source: "ELLIS-PROTOCOL-TEMPLATE S2 rule 3" },
  { id: "rule-4", title: "Reuse-first. Dual-log lane.log + DECISIONS", category: "monitored" as const, source: "ELLIS-PROTOCOL-TEMPLATE S2 rules 4-5" },
  { id: "rule-5", title: "Secrets: paths only, never in logs", category: "monitored" as const, source: "ELLIS-PROTOCOL-TEMPLATE S2 rule 6" },
  { id: "rule-6", title: "No bare approvals — review pack in Canvas/inbox/chat", category: "monitored" as const, source: "ELLIS-PROTOCOL-TEMPLATE S2 rule 7" },
  { id: "rule-7", title: "No protocol changes without team + Security review", category: "irreversible" as const, source: "ELLIS-PROTOCOL-TEMPLATE S2 rule 8" },
  { id: "rule-8", title: "Irreversibles need explicit user GO (PAUL'S RULE)", category: "irreversible" as const, source: "ELLIS-PROTOCOL-TEMPLATE S2 rule 8 (Paul rule)" },
  { id: "rule-9", title: "CEO seat never implements lane work", category: "monitored" as const, source: "ELLIS-PROTOCOL-TEMPLATE S1 role" },
  { id: "rule-10", title: "Security WITHHOLD blocks all code execution", category: "irreversible" as const, source: "ELLIS-PROTOCOL-TEMPLATE S4 Security WITHHOLD" },
];

export function ProtocolStatusPanel(props: ProtocolStatusPanelProps) {
  const { theme } = props;
  const C = {
    bg: (theme?.colors?.background ?? "#1E1F2E"),
    surface: (theme?.colors?.surface ?? "#252738"),
    text: (theme?.colors?.text ?? "#E8E6E3"),
    textSec: (theme?.colors?.textSecondary ?? "#9B9AAE"),
    accent: (theme?.colors?.accent ?? "#5BBFB5"),
  };

  return (
    <ScrollView style={[styles.container, { backgroundColor: C.bg }]}>
      <View style={[styles.card, { backgroundColor: C.surface }]}>
        <Text style={[styles.title, { color: C.text }]}>Playbook Protocol Enforcement</Text>
        <Text style={[styles.subtitle, { color: C.textSec }]}>Hybrid enforcement (B3): block irreversibles, monitor everything else.</Text>
      </View>

      <View style={[styles.card, { backgroundColor: C.surface, marginTop: 12 }]}>
        <Text style={[styles.sectionTitle, { color: C.text }]}>Enforcement Mode</Text>
        <View style={styles.switchRow}>
          <Text style={[styles.label, { color: C.textSec }]}>Protocol enforcement active</Text>
          <Switch value={true} onValueChange={() => {}} disabled={true} />
          <Text style={[styles.modeText, { color: C.accent }]}>block_irreversibles (hybrid B3 — active)</Text>
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: C.surface, marginTop: 12 }]}>
        <Text style={[styles.sectionTitle, { color: C.text }]}>Standing Rules (ellis-protocol-context.md §3)</Text>
        {STANDING_RULES.map((rule) => (
          <View key={rule.id} style={styles.ruleRow}>
            <View style={[styles.ruleBadge, { backgroundColor: rule.category === "irreversible" ? "#D4897C" : "#5BBFB5" }]}>
              {rule.category === "irreversible" ? "BLOCK" : "LOG"}
            </View>
            <Text style={[styles.ruleText, { color: C.text }]}>{rule.title}</Text>
            <Text style={[styles.ruleSource, { color: C.textSec }]}>{rule.source}</Text>
          </View>
        ))}
      </View>

      <View style={[styles.card, { backgroundColor: C.surface, marginTop: 12 }]}>
        <Text style={[styles.sectionTitle, { color: C.text }]}>Brief Checklist (6 fields)</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>1. user_intent_quote (verbatim, ≤280 chars)</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>2. content_class_scope (public | lane-internal | mixed — missing = BLOCKED)</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>3. constraints (R1-R7 / add-only / R4 / no-external_directory / approvals + irreversibles)</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>4. done_criteria (testable PASS)</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>5. explicit_out_of_scope</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>6. brief_text_sha + brief_text_ref (sidecar lane.log.full.{"{dispatch_id}"})</Text>
      </View>

      <View style={[styles.card, { backgroundColor: C.surface, marginTop: 12 }]}>
        <Text style={[styles.sectionTitle, { color: C.text }]}>Irreversible Actions (Blocked)</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>daemon.restart</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>daemon.stop</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>service.install</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>service.remove</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>config.rewrite</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>config.delete</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>agent.kill</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>agent.archive</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>protocol.change</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>permission.change.irreversible</Text>
      </View>

      <View style={[styles.card, { backgroundColor: C.surface, marginTop: 12 }]}>
        <Text style={[styles.sectionTitle, { color: C.text }]}>Monitored Actions (Logged, Allowed)</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>agent.spawn (requires UUID lane.log line)</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>permit-queue check (external_directory auto-clear only)</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>relay verdicts (unfiltered, same turn)</Text>
        <Text style={[styles.listItem, { color: C.textSec }]}>brief checklist submission</Text>
      </View>

      <View style={[styles.card, { backgroundColor: C.surface, marginTop: 12 }]}>
        <Text style={[styles.note, { color: C.textSec }]}>Note: Enforcement ACTIVE (block_irreversibles, hybrid B3). Full activation requires team + Security review. Irreversibles blocked pending per-item user GO (PAUL'S RULE — no bundled GO). Monitored actions logged and allowed.</Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16 },
  card: { padding: 16, borderRadius: 16, marginBottom: 12 },
  title: { fontSize: 20, fontWeight: "bold", marginBottom: 4 },
  subtitle: { fontSize: 14, marginBottom: 0 },
  sectionTitle: { fontSize: 16, fontWeight: "bold", marginTop: 12, marginBottom: 8 },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 8 },
  label: { fontSize: 14 },
  modeText: { fontSize: 14, fontWeight: "600" },
  ruleRow: { flexDirection: "row", marginBottom: 6 },
  ruleBadge: { width: 40, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center", marginRight: 8 },
  ruleText: { fontSize: 14, flex: 1 },
  ruleSource: { fontSize: 11, fontStyle: "italic", marginLeft: 48 },
  listItem: { fontSize: 14, marginBottom: 4 },
  note: { fontSize: 12, fontStyle: "italic" },
});
