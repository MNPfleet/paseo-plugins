import {
  type PluginWorkspacePanelProps,
  useRpc,
} from "@getpaseo/plugin/client";
import { useEffect, useMemo, useState } from "react";
import {
  FlatList,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { odListRpc, odReadRpc, odSettingsRpc } from "../shared/od-artifacts";

type Artifact = {
  name: string;
  path: string;
  type: "html" | "jsx" | "tsx" | "design-md" | "other";
  size: number;
  modifiedAt: string;
};

const TYPE_ICON: Record<string, string> = {
  "design-md": "FileText",
  html: "FileCode",
  jsx: "FileCode",
  tsx: "FileCode",
  other: "File",
};

export function OpenDesignsPanel({ theme, layout }: PluginWorkspacePanelProps) {
  const listArtifacts = useRpc(odListRpc);
  const readArtifact = useRpc(odReadRpc);
  const saveSettings = useRpc(odSettingsRpc);

  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [selected, setSelected] = useState<Artifact | null>(null);
  const [content, setContent] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [directory, setDirectory] = useState<string | undefined>(undefined);
  const [dirInput, setDirInput] = useState("");

  useEffect(() => {
    loadArtifacts();
  }, []);

  const loadArtifacts = async () => {
    setLoading(true);
    try {
      const settings = await saveSettings({});
      setDirectory(settings.directory);
      setDirInput(settings.directory ?? "");
      const result = await listArtifacts({ directory: settings.directory });
      setArtifacts(result.artifacts);
    } catch {
      setArtifacts([]);
    } finally {
      setLoading(false);
    }
  };

  const saveDirectory = async () => {
    try {
      await saveSettings({ directory: dirInput || undefined });
      setDirectory(dirInput || undefined);
      await loadArtifacts();
    } catch {
      // silently fail
    }
  };

  const viewArtifact = async (artifact: Artifact) => {
    setSelected(artifact);
    setLoading(true);
    try {
      const result = await readArtifact({ path: artifact.path });
      setContent(result.content);
    } catch {
      setContent("Unable to read file.");
    } finally {
      setLoading(false);
    }
  };

  const iconFor = (type: string) => TYPE_ICON[type] ?? "File";

  const renderItem = ({ item }: { item: Artifact }) => (
    <TouchableOpacity
      style={styles.item}
      onPress={() => viewArtifact(item)}
    >
      <Text style={styles.itemText}>{iconFor(item.type)}  {item.name}</Text>
      <Text style={styles.itemSub}>
        {item.type} · {(item.size / 1024).toFixed(1)} KB
      </Text>
    </TouchableOpacity>
  );

  const styles = useMemo(
    () => ({
      screen: {
        flex: 1,
        backgroundColor: theme.colors.surface0,
      },
      header: {
        padding: layout.compact ? 12 : 16,
        paddingBottom: 8,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      },
      title: {
        color: theme.colors.foreground,
        fontSize: layout.compact ? 16 : 18,
        fontWeight: "600",
      },
      subtitle: {
        color: theme.colors.foregroundMuted,
        fontSize: layout.compact ? 11 : 13,
        marginTop: 2,
      },
      dirRow: {
        flexDirection: "row",
        alignItems: "center",
        marginTop: layout.compact ? 8 : 12,
      },
      dirLabel: {
        color: theme.colors.foregroundMuted,
        fontSize: layout.compact ? 11 : 13,
        marginRight: 6,
      },
      dirValue: {
        color: theme.colors.accent,
        fontSize: layout.compact ? 11 : 13,
        flex: 1,
      },
      dirInput: {
        flex: 1,
        padding: layout.compact ? 6 : 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 4,
        backgroundColor: theme.colors.surface0,
        color: theme.colors.foreground,
        fontSize: layout.compact ? 11 : 13,
      },
      dirButton: {
        paddingHorizontal: layout.compact ? 8 : 12,
        paddingVertical: layout.compact ? 6 : 8,
        backgroundColor: theme.colors.accent,
        borderRadius: 4,
        marginLeft: layout.compact ? 6 : 8,
      },
      dirButtonText: {
        color: theme.colors.accentForeground,
        fontSize: layout.compact ? 11 : 13,
        fontWeight: "600",
      },
      list: {
        flex: 1,
      },
      item: {
        padding: layout.compact ? 10 : 14,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
      },
      itemText: {
        color: theme.colors.foreground,
        fontSize: layout.compact ? 13 : 15,
        fontWeight: "500",
      },
      itemSub: {
        color: theme.colors.foregroundMuted,
        fontSize: layout.compact ? 10 : 12,
        marginTop: 2,
      },
      empty: {
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        padding: layout.compact ? 24 : 32,
      },
      emptyText: {
        color: theme.colors.foregroundMuted,
        fontSize: layout.compact ? 14 : 16,
        textAlign: "center",
      },
      viewer: {
        flex: 1,
        backgroundColor: theme.colors.surface0,
      },
      viewerHeader: {
        padding: layout.compact ? 12 : 16,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      },
      viewerTitle: {
        color: theme.colors.foreground,
        fontSize: layout.compact ? 15 : 17,
        fontWeight: "600",
      },
      viewerContent: {
        flex: 1,
        padding: layout.compact ? 12 : 16,
      },
      viewerText: {
        color: theme.colors.foreground,
        fontSize: layout.compact ? 11 : 13,
        fontFamily: "monospace",
        lineHeight: layout.compact ? 16 : 20,
      },
      loading: {
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        padding: layout.compact ? 24 : 32,
      },
      loadingText: {
        color: theme.colors.foregroundMuted,
        fontSize: layout.compact ? 14 : 16,
      },
    }),
    [theme, layout.compact],
  ) as Record<string, any>;

  if (loading) {
    return (
      <View style={styles.loading}>
        <Text style={styles.loadingText}>Loading designs…</Text>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.title}>OpenDesigns</Text>
        <Text style={styles.subtitle}>
          Design artifacts from your OpenDesign project directory
        </Text>
        <View style={styles.dirRow}>
          <Text style={styles.dirLabel}>Directory:</Text>
          <TextInput
            style={styles.dirInput}
            value={dirInput}
            onChangeText={setDirInput}
            placeholder="e.g. /home/x/open-design"
          />
          <Pressable style={styles.dirButton} onPress={saveDirectory}>
            <Text style={styles.dirButtonText}>Save</Text>
          </Pressable>
        </View>
        <Text style={styles.subtitle}>
          {directory ? `Watching: ${directory}` : "No directory set — enter a path above"}
        </Text>
      </View>
      {selected ? (
        <ScrollView style={styles.viewer} contentContainerStyle={styles.viewerContent}>
          <View style={styles.viewerHeader}>
            <Text style={styles.viewerTitle}>{selected.name}</Text>
            <Text style={styles.itemSub}>
              {selected.type} · {(selected.size / 1024).toFixed(1)} KB
            </Text>
          </View>
          <Text style={styles.viewerText}>{content}</Text>
          <Pressable
            style={styles.item}
            onPress={() => setSelected(null)}
          >
            <Text style={styles.itemText}>← Back to list</Text>
          </Pressable>
        </ScrollView>
      ) : (
        <FlatList
          style={styles.list}
          data={artifacts}
          renderItem={renderItem}
          keyExtractor={(item) => item.path}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={styles.emptyText}>
                No design artifacts found. Place HTML, DESIGN.md, JSX, or TSX
                files in your OpenDesign project directory, then save the path
                above and refresh.
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
}
