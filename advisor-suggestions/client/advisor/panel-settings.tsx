import {
  usePaseo,
  useRpc,
  useSettings,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsGroup,
  SettingsInput,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  advisorBrief,
  advisorSeatStatus,
  advisorSettingLabels,
  advisorSettingsDefinition,
  createAdvisorSeat,
  displayAdvisorName,
  effectiveBudgets,
  type AdvisorPair,
  type AdvisorSettings,
} from "../../shared/advisor";
import { getLatestAdvisorSuggestions } from "../../shared/advisor";
import { formatRelativeTime } from "./card";

const MAX_PAIRS = 32;
const MAX_ADVISORS = 8;

function buildStyles(theme: PluginSurfaceProps["theme"], compact: boolean) {
  const colors = theme.colors;
  return {
    screen: { flex: 1, backgroundColor: colors.surface0 },
    content: { padding: compact ? 16 : 24, gap: compact ? 16 : 20 },
    intro: { color: colors.foreground, fontSize: 15, lineHeight: 22 },
    body: { color: colors.foregroundMuted, fontSize: 13, lineHeight: 19 },
    heading: { color: colors.foreground, fontSize: 13, fontWeight: "600" as const },
    fact: { color: colors.foreground, fontSize: 13 },
    factRow: {
      flexDirection: "row" as const,
      alignItems: "baseline" as const,
      justifyContent: "space-between" as const,
      gap: 12,
    },
    error: { color: colors.statusDanger, fontSize: 12, lineHeight: 17 },
    warn: { color: colors.statusWarning, fontSize: 12, lineHeight: 17 },
    ok: { color: colors.statusSuccess, fontSize: 12, lineHeight: 17 },
    rowCard: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      padding: 10,
      gap: 8,
      backgroundColor: colors.surface1,
    },
    rowHead: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
      gap: 8,
    },
    remove: { color: colors.statusDanger, fontSize: 13, fontWeight: "600" as const },
    add: { color: colors.accent, fontSize: 13, fontWeight: "600" as const },
    statusBar: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 10,
      flexWrap: "wrap" as const,
    },
  };
}

type PanelStyles = ReturnType<typeof buildStyles>;

interface AgentOption {
  id: string;
  title: string;
}

function useAgentOptions(): { options: AgentOption[]; loaded: boolean } {
  const paseo = usePaseo();
  const [options, setOptions] = useState<AgentOption[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await paseo.agents.list();
        if (cancelled) return;
        const seen = new Map<string, string>();
        for (const entry of list.entries ?? []) {
          const agent = entry.agent as {
            id?: string;
            title?: string | null;
            parentAgentId?: string | null;
            status?: string;
          };
          if (!agent?.id || agent.parentAgentId) continue;
          if (agent.status === "closed" || agent.status === "error") continue;
          if (!seen.has(agent.id)) {
            seen.set(agent.id, agent.title ?? agent.id);
          }
        }
        setOptions([...seen].map(([id, title]) => ({ id, title })));
      } catch {
        // Agent list is a convenience; raw IDs still work without it.
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [paseo]);
  return { options, loaded };
}

const CUSTOM = "__custom__";

/** Agent picker with raw-ID fallback: select a live agent, or type any ID. */
function AgentField({
  label,
  value,
  options,
  onChange,
  styles,
}: {
  label: string;
  value: string;
  options: AgentOption[];
  onChange: (id: string) => void;
  styles: PanelStyles;
}) {
  const known = options.some((o) => o.id === value);
  const selectValue = value === "" || known ? value : CUSTOM;
  const unknown = value !== "" && !known;
  return (
    <View style={{ gap: 4 }}>
      <SettingsSelect
        label={label}
        value={selectValue}
        options={[
          { label: "Pick an agent…", value: "" },
          ...options.map((o) => ({
            label: `${displayAdvisorName(o.title)} (${o.id.slice(0, 7)})`,
            value: o.id,
          })),
          { label: "Custom ID…", value: CUSTOM },
        ]}
        onValueChange={(v) => {
          if (v !== CUSTOM) onChange(v);
        }}
      />
      {(selectValue === CUSTOM || unknown) && (
        <SettingsInput
          label={unknown ? `${label} (unknown agent — never fires until fixed)` : `${label} ID`}
          initialValue={unknown ? value : ""}
          placeholder="Paste agent ID"
          onChangeText={onChange}
        />
      )}
      {unknown && (
        <Text style={styles.warn}>
          This ID matches no live agent — the pair stays silent until fixed.
        </Text>
      )}
    </View>
  );
}

interface PairDraft {
  _key: string;
  primaryId: string;
  advisorIds: string[];
  enabled: boolean;
}

let keySeq = 0;
const mintKey = () => `pair-${Date.now().toString(36)}-${keySeq++}`;

function toDraft(values: AdvisorSettings): {
  pairs: PairDraft[];
  triggerMode: AdvisorSettings["triggerMode"];
  condensedCharLimit: string;
  liveTimeoutMs: string;
  snapshotTimeoutMs: string;
  snapshotOnBusy: boolean;
  notifyEnabled: boolean;
  sweepEnabled: boolean;
  sweepIntervalMin: number;
  seatProvider: string;
  seatModel: string;
} {
  return {
    pairs: values.advisorPairs.map((p) => ({
      _key: mintKey(),
      primaryId: p.primaryId,
      advisorIds: [...p.advisorIds],
      enabled: p.enabled,
    })),
    triggerMode: values.triggerMode,
    condensedCharLimit: `${values.condensedCharLimit}`,
    liveTimeoutMs: `${values.liveTimeoutMs}`,
    snapshotTimeoutMs: `${values.snapshotTimeoutMs}`,
    snapshotOnBusy: values.snapshotOnBusy,
    notifyEnabled: values.notifyEnabled,
    sweepEnabled: values.sweepEnabled,
    sweepIntervalMin: values.sweepIntervalMin,
    seatProvider: values.seatProvider,
    seatModel: values.seatModel,
  };
}

type Draft = ReturnType<typeof toDraft>;

function validateDraft(draft: Draft): { rows: Record<string, string>; global: string | null } {
  const rows: Record<string, string> = {};
  const seen = new Set<string>();
  draft.pairs.forEach((p) => {
    const primary = p.primaryId.trim();
    if (primary === "") rows[p._key] = "Primary agent is blank.";
    else if (primary === "*") rows[p._key] = '"*" wildcard is not supported in v1.';
    else if (seen.has(primary)) rows[p._key] = "Duplicate primary — keep one row per primary.";
    else seen.add(primary);
    if (!rows[p._key]) {
      if (p.advisorIds.length === 0) rows[p._key] = "Add at least one advisor, or remove the row.";
      else if (p.advisorIds.some((id) => id.trim() === "")) rows[p._key] = "An advisor entry is blank.";
      else if (p.advisorIds.map((id) => id.trim()).includes(primary))
        rows[p._key] = "An agent cannot advise itself.";
    }
  });
  const num = (s: string) => Number.parseInt(s, 10);
  let global: string | null = null;
  if (!/^\d+$/.test(draft.condensedCharLimit.trim()) || num(draft.condensedCharLimit) < 1000 || num(draft.condensedCharLimit) > 20000)
    global = "Transcript limit must be 1000–20000.";
  else if (!/^\d+$/.test(draft.liveTimeoutMs.trim()) || num(draft.liveTimeoutMs) < 1000 || num(draft.liveTimeoutMs) > 60000)
    global = "Live timeout must be 1000–60000 ms.";
  else if (!/^\d+$/.test(draft.snapshotTimeoutMs.trim()) || num(draft.snapshotTimeoutMs) < 1000 || num(draft.snapshotTimeoutMs) > 24000)
    global = "Snapshot timeout must be 1000–24000 ms.";
  return { rows, global };
}

function FollowingRow({
  primaryId,
  advisorIds,
  options,
  refreshKey,
  styles,
}: {
  primaryId: string;
  advisorIds: string[];
  options: AgentOption[];
  refreshKey: number;
  styles: PanelStyles;
}) {
  const fetchLatest = useRpc(getLatestAdvisorSuggestions);
  const [age, setAge] = useState<string | null>(null);
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchLatest({ primaryId });
        if (cancelled) return;
        setCount(res.suggestions.length);
        const latest = res.suggestions
          .map((s) => Date.parse(s.at))
          .filter((t) => !Number.isNaN(t))
          .sort((a, b) => b - a)[0];
        setAge(latest ? formatRelativeTime(new Date(latest).toISOString(), Date.now()) : null);
      } catch {
        if (!cancelled) setCount(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchLatest, primaryId, refreshKey]);
  const nameOf = useCallback(
    (id: string) => {
      const hit = options.find((o) => o.id === id);
      return hit ? displayAdvisorName(hit.title) : `${id.slice(0, 8)}… (unknown)`;
    },
    [options],
  );
  const brief = useRpc(advisorBrief);
  const [briefMsg, setBriefMsg] = useState<string | null>(null);
  const doBrief = async () => {
    setBriefMsg("Briefing…");
    try {
      const res = await brief({ primaryId });
      setBriefMsg(
        res.published > 0
          ? `Posted ${res.published} notice${res.published === 1 ? "" : "s"}.`
          : res.skipped ?? "Nothing notable — no notices.",
      );
    } catch (err) {
      setBriefMsg(`Brief failed: ${String(err).slice(0, 120)}`);
    }
  };
  return (
    <View style={styles.rowCard}>
      <Text style={styles.fact}>
        {nameOf(primaryId)} → {advisorIds.map(nameOf).join(", ")}
      </Text>
      <Text style={styles.body}>
        {count === null ? "Status unavailable." : count === 0 ? "No advice yet." : `Last advice ${age ?? "recently"} · since daemon start`}
      </Text>
      <View style={styles.rowHead}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Brief on ${primaryId}`} onPress={() => void doBrief()}>
          <Text style={styles.add}>Brief me now</Text>
        </Pressable>
        {briefMsg !== null && <Text style={styles.body}>{briefMsg}</Text>}
      </View>
    </View>
  );
}

/** Live status of the info seat + one-tap create/recreate. */
function SeatStatusRow({ styles }: { styles: PanelStyles }) {
  const seatStatus = useRpc(advisorSeatStatus);
  const createSeat = useRpc(createAdvisorSeat);
  const [info, setInfo] = useState<{
    agentId: string | null;
    provider: string | null;
    busy: boolean | null;
  } | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await seatStatus({});
        if (!cancelled) setInfo(res);
      } catch {
        if (!cancelled) setInfo(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [seatStatus, bump]);
  const doCreate = async () => {
    setCreating(true);
    setErrMsg(null);
    try {
      const res = await createSeat({});
      if (res.ok) setBump((k) => k + 1);
      else setErrMsg(res.error);
    } catch (err) {
      setErrMsg(String(err).slice(0, 140));
    }
    setCreating(false);
  };
  const live = info?.agentId ?? null;
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.rowHead}>
        <Text style={styles.fact}>
          {info === null
            ? "Seat status unknown."
            : live === null
              ? "No info seat yet."
              : `Seat live · ${info.provider ?? "?"} · ${info.busy ? "working" : "idle"}`}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Create info seat"
          onPress={() => void doCreate()}
        >
          <Text style={styles.add}>{creating ? "Creating…" : live ? "Recreate seat" : "Create seat"}</Text>
        </Pressable>
      </View>
      {errMsg !== null && <Text style={styles.error}>{errMsg}</Text>}
    </View>
  );
}

/**
 * Management screen: Following status + editable pairs, behavior, and
 * budgets. Local draft, batch commit per action — inputs never write
 * directly. Validation mirrors the daemon superRefine so bad rows cannot
 * be saved; the daemon additionally salvages valid pairs at runtime.
 */
export function AdvisorSuggestionsSettings({ theme, layout }: PluginSurfaceProps) {
  const styles = useMemo(() => buildStyles(theme, layout.compact), [theme, layout.compact]);
  const settings = useSettings(advisorSettingsDefinition);
  const { options } = useAgentOptions();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [revision, setRevision] = useState<string | null>(null);
  const [savedTick, setSavedTick] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (settings.status === "ready") {
      setDraft(toDraft(settings.values));
      setRevision(settings.revision);
      setSavedTick(false);
    }
  }, [settings.status === "ready" ? settings.revision : null]);

  const patch = useCallback(
    (fn: (d: Draft) => Draft) => {
      setDraft((d) => (d ? fn({ ...d, pairs: d.pairs.map((p) => ({ ...p, advisorIds: [...p.advisorIds] })) }) : d));
      setSavedTick(false);
    },
    [],
  );

  if (settings.status === "loading") {
    return (
      <View style={styles.screen}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.body}>Loading settings…</Text>
        </ScrollView>
      </View>
    );
  }
  if (settings.status === "error") {
    return (
      <View style={styles.screen}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.error}>Could not load settings: {settings.error}</Text>
          <SettingsAction actionLabel="Retry" onPress={() => void settings.reload()} label="Connection" />
        </ScrollView>
      </View>
    );
  }
  if (settings.status === "invalid") {
    return (
      <View style={styles.screen}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.error}>Stored settings are invalid: {settings.error}</Text>
          <Text style={styles.body}>Reset restores defaults. Your current mapping is unreadable until then.</Text>
          <SettingsAction actionLabel="Reset to defaults" onPress={() => void settings.reset()} label="Repair" />
        </ScrollView>
      </View>
    );
  }
  if (!draft || !revision) {
    return (
      <View style={styles.screen}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.body}>Preparing editor…</Text>
        </ScrollView>
      </View>
    );
  }

  const problems = validateDraft(draft);
  const eff = (() => {
    const n = (s: string, fb: number) => (/^\d+$/.test(s.trim()) ? Number.parseInt(s, 10) : fb);
    return effectiveBudgets({
      liveTimeoutMs: n(draft.liveTimeoutMs, 25000),
      snapshotTimeoutMs: n(draft.snapshotTimeoutMs, 15000),
    });
  })();

  const doSave = async () => {
    if (Object.keys(problems.rows).length > 0 || problems.global) return;
    const values: AdvisorSettings = {
      advisorPairs: draft.pairs.map(
        (p): AdvisorPair => ({
          primaryId: p.primaryId.trim(),
          advisorIds: p.advisorIds.map((id) => id.trim()),
          enabled: p.enabled,
        }),
      ),
      triggerMode: draft.triggerMode,
      condensedCharLimit: Number.parseInt(draft.condensedCharLimit, 10),
      liveTimeoutMs: Number.parseInt(draft.liveTimeoutMs, 10),
      snapshotTimeoutMs: Number.parseInt(draft.snapshotTimeoutMs, 10),
      snapshotOnBusy: draft.snapshotOnBusy,
      notifyEnabled: draft.notifyEnabled,
      sweepEnabled: draft.sweepEnabled,
      sweepIntervalMin: draft.sweepIntervalMin,
      seatProvider: draft.seatProvider.trim(),
      seatModel: draft.seatModel.trim(),
      proactive: false,
    };
    const ok = await settings.save(values, revision);
    if (ok) {
      const fresh = await (async () => {
        await settings.reload();
        return true;
      })();
      if (fresh) setSavedTick(true);
    }
  };

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.intro}>
          After a primary agent asks a question or for a decision, each mapped advisor suggests
          what to send next.
        </Text>

        <SettingsGroup title="Following">
          <SettingsCard>
            <View style={styles.content}>
              {draft.pairs.length === 0 && (
                <Text style={styles.body}>No pairs mapped — the plugin is idle until you add one.</Text>
              )}
              {draft.pairs.map((p) => (
                <FollowingRow
                  key={p._key}
                  primaryId={p.primaryId.trim()}
                  advisorIds={p.advisorIds.map((id) => id.trim()).filter(Boolean)}
                  options={options}
                  refreshKey={refreshKey}
                  styles={styles}
                />
              ))}
              <SettingsAction actionLabel="Refresh status" onPress={() => setRefreshKey((k) => k + 1)} label="Status" />
            </View>
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup title={advisorSettingLabels.advisorPairs}>
          <SettingsCard>
            <View style={styles.content}>
              {draft.pairs.map((p) => (
                <View key={p._key} style={styles.rowCard}>
                  <View style={styles.rowHead}>
                    <SettingsSwitch
                      label="Enabled"
                      value={p.enabled}
                      onValueChange={(v) =>
                        patch((d) => {
                          d.pairs.find((x) => x._key === p._key)!.enabled = v;
                          return d;
                        })
                      }
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Remove pair"
                      onPress={() =>
                        patch((d) => {
                          d.pairs = d.pairs.filter((x) => x._key !== p._key);
                          return d;
                        })
                      }
                    >
                      <Text style={styles.remove}>Remove</Text>
                    </Pressable>
                  </View>
                  <AgentField
                    label="Primary agent"
                    value={p.primaryId}
                    options={options}
                    onChange={(id) =>
                      patch((d) => {
                        d.pairs.find((x) => x._key === p._key)!.primaryId = id;
                        return d;
                      })
                    }
                    styles={styles}
                  />
                  {p.advisorIds.map((id, i) => (
                    <View key={i} style={styles.rowHead}>
                      <View style={{ flex: 1 }}>
                        <AgentField
                          label={`Advisor ${i + 1}`}
                          value={id}
                          options={options.filter((o) => o.id !== p.primaryId)}
                          onChange={(v) =>
                            patch((d) => {
                              d.pairs.find((x) => x._key === p._key)!.advisorIds[i] = v;
                              return d;
                            })
                          }
                          styles={styles}
                        />
                      </View>
                      {p.advisorIds.length > 1 && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Remove advisor ${i + 1}`}
                          onPress={() =>
                            patch((d) => {
                              const row = d.pairs.find((x) => x._key === p._key)!;
                              row.advisorIds = row.advisorIds.filter((_, j) => j !== i);
                              return d;
                            })
                          }
                        >
                          <Text style={styles.remove}>✕</Text>
                        </Pressable>
                      )}
                    </View>
                  ))}
                  {p.advisorIds.length < MAX_ADVISORS && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Add advisor to pair"
                      onPress={() =>
                        patch((d) => {
                          d.pairs.find((x) => x._key === p._key)!.advisorIds.push("");
                          return d;
                        })
                      }
                    >
                      <Text style={styles.add}>+ Add advisor</Text>
                    </Pressable>
                  )}
                  {problems.rows[p._key] && <Text style={styles.error}>{problems.rows[p._key]}</Text>}
                </View>
              ))}
              {draft.pairs.length < MAX_PAIRS && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Add pair"
                  onPress={() =>
                    patch((d) => {
                      d.pairs.push({ _key: mintKey(), primaryId: "", advisorIds: [""], enabled: true });
                      return d;
                    })
                  }
                >
                  <Text style={styles.add}>+ Add pair</Text>
                </Pressable>
              )}
            </View>
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup title="Behavior">
          <SettingsCard>
            <View style={styles.content}>
              <SettingsSelect
                label={advisorSettingLabels.triggerMode}
                value={draft.triggerMode}
                options={[
                  { label: "On questions only", value: "question-only" },
                  { label: "After every turn", value: "every-turn" },
                ]}
                onValueChange={(v) =>
                  patch((d) => {
                    d.triggerMode = v;
                    return d;
                  })
                }
              />
              <SettingsSwitch
                label={advisorSettingLabels.snapshotOnBusy}
                value={draft.snapshotOnBusy}
                onValueChange={(v) =>
                  patch((d) => {
                    d.snapshotOnBusy = v;
                    return d;
                  })
                }
              />
            </View>
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup title="Notify & info seat">
          <SettingsCard>
            <View style={styles.content}>
              <SettingsSwitch
                label="Donate notify tool to new agents"
                value={draft.notifyEnabled}
                onValueChange={(v) =>
                  patch((d) => {
                    d.notifyEnabled = v;
                    return d;
                  })
                }
              />
              <Text style={styles.body}>
                Agents created while this is on get the advisor.notify tool pre-approved: any of
                them can post an info card into its own chat mid-turn. Attaches at agent creation —
                existing agents pick it up only when re-created.
              </Text>
              <SettingsSwitch
                label="Scheduled info sweeps"
                value={draft.sweepEnabled}
                onValueChange={(v) =>
                  patch((d) => {
                    d.sweepEnabled = v;
                    return d;
                  })
                }
              />
              <SettingsSelect
                label="Sweep interval"
                value={String(draft.sweepIntervalMin)}
                options={[
                  { label: "Every 15 min", value: "15" },
                  { label: "Every 30 min", value: "30" },
                  { label: "Every hour", value: "60" },
                  { label: "Every 2 h", value: "120" },
                  { label: "Every 4 h", value: "240" },
                ]}
                onValueChange={(v) =>
                  patch((d) => {
                    d.sweepIntervalMin = Number.parseInt(v, 10);
                    return d;
                  })
                }
              />
              <SettingsInput
                label="Seat provider (empty = inherit the first pair's advisor — provider/model)"
                initialValue={draft.seatProvider}
                placeholder="e.g. kilo"
                onChangeText={(t) => patch((d) => ({ ...d, seatProvider: t }))}
              />
              <SettingsInput
                label="Seat model (with provider above)"
                initialValue={draft.seatModel}
                placeholder="e.g. kilo/openrouter/free"
                onChangeText={(t) => patch((d) => ({ ...d, seatModel: t }))}
              />
              <SeatStatusRow styles={styles} />
              <Text style={styles.body}>
                The light "info seat" watches your mapped agents: sweeps (on the interval above) and
                the Brief me buttons in Following post one-line info cards — build failures, new
                errors, finished long tasks — while decision cards from Paul stay untouched.
              </Text>
            </View>
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup title="Budgets">
          <SettingsCard>
            <View style={styles.content}>
              <SettingsInput
                label={`${advisorSettingLabels.liveTimeoutMs} (ms)`}
                initialValue={draft.liveTimeoutMs}
                placeholder="25000"
                onChangeText={(t) => patch((d) => ({ ...d, liveTimeoutMs: t }))}
              />
              <SettingsInput
                label={`${advisorSettingLabels.snapshotTimeoutMs} (ms)`}
                initialValue={draft.snapshotTimeoutMs}
                placeholder="15000"
                onChangeText={(t) => patch((d) => ({ ...d, snapshotTimeoutMs: t }))}
              />
              <SettingsInput
                label={`${advisorSettingLabels.condensedCharLimit} (chars)`}
                initialValue={draft.condensedCharLimit}
                placeholder="6000"
                onChangeText={(t) => patch((d) => ({ ...d, condensedCharLimit: t }))}
              />
              <Text style={styles.body}>
                Actually runs at live ≤{eff.liveMs} ms / snapshot ≤{eff.snapshotMs} ms — the
                30s hook budget clamps both, no matter what is set.
              </Text>
              {problems.global && <Text style={styles.error}>{problems.global}</Text>}
            </View>
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup title="Save">
          <SettingsCard>
            <View style={styles.content}>
              <View style={styles.statusBar}>
                <SettingsAction
                  actionLabel={settings.saving ? "Saving…" : "Save"}
                  onPress={() => void doSave()}
                  label="Changes"
                  disabled={settings.saving || Object.keys(problems.rows).length > 0 || !!problems.global}
                />
                <SettingsAction actionLabel="Discard" onPress={() => void settings.reload()} label="Revert" />
              </View>
              {savedTick && <Text style={styles.ok}>Saved.</Text>}
              {settings.saveError && (
                <Text style={styles.error}>
                  Save failed ({settings.saveError}). Another device may have edited settings —
                  press Discard to reload, then save again.
                </Text>
              )}
            </View>
          </SettingsCard>
        </SettingsGroup>

        <SettingsGroup title="What it sends and where">
          <SettingsCard>
            <View style={styles.content}>
              <Text style={styles.body}>
                The condensed transcript (user and agent text plus one line per tool call) is sent
                to each mapped advisor's provider to produce the suggestion. Suggestions live in
                daemon memory and clear on restart; timeline rows persist with the agent.
              </Text>
            </View>
          </SettingsCard>
        </SettingsGroup>
      </ScrollView>
    </View>
  );
}
