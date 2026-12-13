import { useState, useEffect } from "react";
import {
  View,
  Text,
  ScrollView,
  TextInput,
  StyleSheet,
  ActivityIndicator,
} from "react-native";

// Forward type definitions matching the registry
const FORWARD_TYPES = [
  { id: "default-chat", defaultModel: "opencode/nemotron-3.5-super-vl-free" },
  { id: "deep-reasoning", defaultModel: "opencode/beam-free" },
  { id: "fast-path", defaultModel: "opencode/deepseek-v4.1-flash-free" },
  { id: "background-tasks", defaultModel: "opencode/muse-spark-1.2-contributor-free" },
  { id: "voice-assistant", defaultModel: "opencode/nemotron-3.5-super-vl-free" },
  { id: "code-review", defaultModel: "opencode/beam-free" },
  { id: "security-scan", defaultModel: "opencode/nemotron-3.5-super-vl-free" },
  { id: "data-analysis", defaultModel: "opencode/nemotron-3.5-super-vl-free" },
  { id: "creative-writing", defaultModel: "opencode/muse-spark-1.2-contributor-free" },
  { id: "legacy-fallback", defaultModel: "ollama/qwen3.6:27b" },
];

const DEPRECATED_MODELS = new Set(["opencode/muse-spark-1.3-contributor-free"]);

export function ModelGateSurface() {
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [health] = useState<{ ok: boolean; errors: string[] } | null>(null);

  useEffect(() => {
    setLoading(false);
  }, []);

  const handleOverrideChange = (type: string, value: string) => {
    setOverrides((prev) => {
      if (value.trim() === "") {
        const { [type]: _, ...rest } = prev;
        return rest;
      }
      return { ...prev, [type]: value.trim() };
    });
  };

  const getDisplayModel = (type: string) => {
    return overrides[type] || type;
  };

  const isDeprecated = (model: string) => DEPRECATED_MODELS.has(model);

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Model Gate Monitor</Text>
        <Text style={styles.headerSubtitle}>Forward model type resolver</Text>
      </View>

      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="small" color="#007AFF" />
          <Text style={styles.loadingText}>Loading...</Text>
        </View>
      ) : (
        <>
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Forward Model Types ({FORWARD_TYPES.length})</Text>
            <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
              {FORWARD_TYPES.map((ft) => {
                const currentModel = getDisplayModel(ft.id);
                const deprecated = isDeprecated(currentModel);
                const overridden = !!overrides[ft.id];

                return (
                  <View style={styles.row} key={ft.id}>
                    <View style={styles.rowLeft}>
                      <Text style={styles.typeName}>{ft.id}</Text>
                      <Text style={styles.typeDefault}>{ft.defaultModel}</Text>
                    </View>
                    <View style={styles.rowRight}>
                      <View style={styles.inputContainer}>
                        <TextInput
                          style={styles.input}
                          value={overrides[ft.id] || ""}
                          placeholder={currentModel}
                          onChangeText={(v) => handleOverrideChange(ft.id, v)}
                          placeholderTextColor="#999999"
                        />
                      </View>
                      {overridden ? (
                        <Text style={styles.overrideBadge}>CUSTOM</Text>
                      ) : deprecated ? (
                        <Text style={styles.deprecatedBadge}>DEPRECATED</Text>
                      ) : (
                        <Text style={styles.activeBadge}>ACTIVE</Text>
                      )}
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          </View>

          {health && (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Health</Text>
              <View style={styles.healthRow}>
                <Text style={styles.healthLabel}>Status:</Text>
                <Text style={health.ok ? styles.healthOk : styles.healthError}>
                  {health.ok ? "OK" : "ERRORS"}
                </Text>
              </View>
              {health.errors.length > 0 && (
                <View style={styles.errorsBox}>
                  {health.errors.map((e, i) => (
                    <Text key={i} style={styles.errorText}>• {e}</Text>
                  ))}
                </View>
              )}
            </View>
          )}

          <View style={styles.footer}>
            <Text style={styles.footerText}>
              Override any model above by typing a custom model ID. The gate will
              route your forward type to the custom model instead of the default.
            </Text>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0A0A0A",
    padding: 16,
  },
  header: {
    marginBottom: 20,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: "bold",
    color: "#FFFFFF",
  },
  headerSubtitle: {
    fontSize: 14,
    color: "#888888",
    marginTop: 4,
  },
  section: {
    marginBottom: 20,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#FFFFFF",
    marginBottom: 12,
  },
  list: {
    maxHeight: 400,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#222222",
  },
  rowLeft: {
    flex: 2,
  },
  rowRight: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 8,
  },
  typeName: {
    fontSize: 15,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  typeDefault: {
    fontSize: 12,
    color: "#666666",
    marginTop: 2,
  },
  inputContainer: {
    flex: 1,
    marginRight: 8,
  },
  input: {
    color: "#FFFFFF",
    fontSize: 13,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: "#444444",
    borderRadius: 6,
    backgroundColor: "#1A1A1A",
    minWidth: 120,
  },
  overrideBadge: {
    fontSize: 10,
    fontWeight: "bold",
    color: "#00D2FF",
    backgroundColor: "rgba(0, 210, 255, 0.15)",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  deprecatedBadge: {
    fontSize: 10,
    fontWeight: "bold",
    color: "#FF6B6B",
    backgroundColor: "rgba(255, 107, 107, 0.15)",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  activeBadge: {
    fontSize: 10,
    fontWeight: "bold",
    color: "#51CF66",
    backgroundColor: "rgba(81, 207, 102, 0.15)",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  healthRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#222222",
  },
  healthLabel: {
    fontSize: 14,
    color: "#CCCCCC",
  },
  healthOk: {
    fontSize: 14,
    fontWeight: "600",
    color: "#51CF66",
    marginLeft: 8,
  },
  healthError: {
    fontSize: 14,
    fontWeight: "600",
    color: "#FF6B6B",
    marginLeft: 8,
  },
  errorsBox: {
    marginTop: 8,
    backgroundColor: "rgba(255, 107, 107, 0.1)",
    padding: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "rgba(255, 107, 107, 0.3)",
  },
  errorText: {
    fontSize: 12,
    color: "#FF6B6B",
    marginBottom: 4,
  },
  footer: {
    marginTop: 24,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: "#333333",
  },
  footerText: {
    fontSize: 12,
    color: "#888888",
    lineHeight: 18,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  loadingText: {
    marginTop: 8,
    color: "#888888",
  },
});