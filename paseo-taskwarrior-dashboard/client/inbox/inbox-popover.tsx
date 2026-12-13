import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { listItems } from "../../shared/inbox-contracts.ts";
import { itemTitle } from "../../shared/inbox-support/item-title.ts";
import { requestSelection } from "./selection.ts";

type Row = {
  id: string;
  title: string | null;
  body: string;
  kind: string;
  updatedAt: string;
  createdAt: string;
};

function age(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return "";
  const m = Math.floor(ms / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function PopoverRow({
  item,
  first,
  text,
  muted,
  onOpen,
}: {
  item: Row;
  first: boolean;
  text: string;
  muted: string;
  onOpen(id: string): void;
}) {
  const title = itemTitle(item as never);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"Open " + title + " in Inbox"}
      onPress={() => onOpen(item.id)}
    >
      <View style={{ gap: 1, paddingVertical: 3 }}>
        {first ? (
          <Text style={{ color: text, fontSize: 12, fontWeight: "700" }} numberOfLines={2}>
            {title}
          </Text>
        ) : (
          <Text style={{ color: muted, fontSize: 11 }} numberOfLines={1}>
            {title}
          </Text>
        )}
        <Text style={{ color: muted, fontSize: 10 }}>
          {item.kind}
          {age(item.updatedAt) ? ` · ${age(item.updatedAt)}` : ""}
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * Popover body for the Inbox header button and composer pills: live count,
 * latest-first tappable rows with ages, and the way into the full Inbox tab.
 * Workspace scope first, global recents as fallback; failures render
 * distinctly from empty. Reads only.
 */
export function InboxPopover({
  theme,
  workspaceId,
  close,
  onManage,
}: {
  theme: { colors: Record<string, string | undefined> };
  host: { id: string };
  workspaceId: string;
  close(): void;
  onManage(): void;
}) {
  const c = theme.colors;
  const text = c.foreground ?? "#ECECF1";
  const muted = c.foregroundMuted ?? "#9C9CA6";
  const accent = c.accent ?? "#2F6F5E";

  const list = useRpc(listItems);
  const query = useMemo(() => ({ inboxOf: workspaceId, limit: 4 as const }), [workspaceId]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [scoped, setScoped] = useState(true);

  useEffect(() => {
    let live = true;
    setRows(null);
    setFailed(false);
    setScoped(true);
    const loadGlobal = () =>
      list({ limit: 4 } as never)
        .then((global) => {
          if (live) {
            setRows(((global as { items: Row[] }).items ?? []) as Row[]);
            setScoped(false);
          }
        })
        .catch(() => {
          if (live) setFailed(true);
        });
    list(query as never)
      .then((result) => {
        if (!live) return;
        const items = (result as { items: Row[] }).items ?? [];
        if (items.length > 0) setRows(items);
        else void loadGlobal();
      })
      .catch(() => {
        if (live) void loadGlobal();
      });
    return () => {
      live = false;
    };
  }, [list, query]);

  const open = (itemId?: string) => {
    if (itemId) requestSelection(itemId);
    close();
    onManage();
  };

  return (
    <View style={{ gap: 8, padding: 12, minWidth: 240 }}>
      <Text style={{ color: text, fontSize: 13, fontWeight: "700" }}>
        Inbox{rows ? ` · ${rows.length}${rows.length === 4 ? "+" : ""}` : ""}
        {rows && !scoped ? <Text style={{ color: muted, fontSize: 11 }}> · all workspaces</Text> : null}
      </Text>
      {!rows && !failed ? (
        <Text style={{ color: muted, fontSize: 11 }}>Loading…</Text>
      ) : failed ? (
        <Text style={{ color: muted, fontSize: 11 }}>Couldn't load — open the full Inbox to retry.</Text>
      ) : rows!.length === 0 ? (
        <Text style={{ color: muted, fontSize: 11 }}>Nothing here yet.</Text>
      ) : (
        rows!.slice(0, 4).map((item, i) => (
          <PopoverRow
            key={item.id}
            item={item}
            first={i === 0}
            text={text}
            muted={muted}
            onOpen={open}
          />
        ))
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open full Inbox"
        onPress={() => open()}
        style={{ backgroundColor: accent, borderRadius: 8, paddingVertical: 8, alignItems: "center" }}
      >
        <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "700" }}>Open Inbox</Text>
      </Pressable>
    </View>
  );
}
