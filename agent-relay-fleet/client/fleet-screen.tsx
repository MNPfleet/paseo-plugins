import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { FleetSnapshot } from "../shared/rpcs";
import type { RelayResult, RuntimeInfo, Seat } from "../shared/schema";
import { errorMessage, newIdempotencyKey, useFleetApi } from "./api";
import {
  ActionButton,
  Banner,
  Card,
  Chip,
  EmptyState,
  Field,
  formatTime,
  Mono,
  Muted,
  Row,
  ScreenShell,
  SectionTitle,
  type Tone,
} from "./components";

type Tab = "seats" | "relay" | "hosts" | "health";

interface RegisterForm {
  label: string;
  role: "ceo" | "relay";
  host: string;
  agentId: string;
  notes: string;
  replacesSeatId: string;
}

const EMPTY_FORM: RegisterForm = {
  label: "",
  role: "ceo",
  host: "local",
  agentId: "",
  notes: "",
  replacesSeatId: "",
};

function seatTone(seat: Seat): Tone {
  if (seat.lifecycle === "retired") return "neutral";
  if (seat.lifecycle === "paused") return "warning";
  if (seat.runtimeStatus === "error") return "danger";
  if (seat.runtimeStatus === "running") return "success";
  return "info";
}

function verificationTone(status: RelayResult["verification"]["status"]): Tone {
  if (status === "ack") return "success";
  if (status === "activity") return "warning";
  return "danger";
}

export function FleetScreen({ theme }: PluginScreenProps) {
  const api = useFleetApi();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("seats");
  const [snapshot, setSnapshot] = useState<FleetSnapshot | null>(null);
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  const [form, setForm] = useState<RegisterForm>(EMPTY_FORM);
  const [scan, setScan] = useState<{
    host: string;
    agents: Awaited<ReturnType<typeof api.scanAgents>>["agents"];
  } | null>(null);

  const [selectedSeatId, setSelectedSeatId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [behavior, setBehavior] = useState<"queue" | "steer" | "interrupt">("queue");
  const [urgent, setUrgent] = useState(false);
  const [urgentReason, setUrgentReason] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [lastResult, setLastResult] = useState<RelayResult | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const [hostInput, setHostInput] = useState("");
  const [health, setHealth] = useState<Awaited<ReturnType<typeof api.health>> | null>(null);
  const [purgeConfirm, setPurgeConfirm] = useState("");

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [nextSnapshot, nextRuntime] = await Promise.all([
        api.snapshot(),
        api.runtimeInfo("local").catch(() => null),
      ]);
      if (!mounted.current) return;
      setSnapshot(nextSnapshot);
      setRuntime(nextRuntime);
      setLoadError(null);
    } catch (error) {
      if (!mounted.current) return;
      setLoadError(errorMessage(error));
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void refresh();
    const interval = setInterval(() => void refresh(), 8_000);
    return () => clearInterval(interval);
  }, [refresh]);

  const full = runtime?.mode === "full";
  const supported = runtime === null || runtime.mode === "full" || runtime.mode === "basic";

  useEffect(() => {
    if (!full && (tab === "hosts" || tab === "health")) setTab("seats");
  }, [full, tab]);

  const runAction = useCallback(
    async (key: string, action: () => Promise<unknown>, successMessage?: string) => {
      setBusy(key);
      setActionError(null);
      try {
        await action();
        if (successMessage) toast.show(successMessage, { variant: "success" });
        await refresh();
        return true;
      } catch (error) {
        setActionError(errorMessage(error));
        return false;
      } finally {
        if (mounted.current) setBusy(null);
      }
    },
    [refresh, toast],
  );

  const seats = snapshot?.seats ?? [];
  const activeSeats = seats.filter((seat) => seat.lifecycle === "active");
  const selectedSeat = seats.find((seat) => seat.seatId === selectedSeatId) ?? null;

  useEffect(() => {
    if (!selectedSeatId) return;
    const current = snapshot?.seats.find((seat) => seat.seatId === selectedSeatId);
    if (!current || current.lifecycle !== "active") setSelectedSeatId(null);
  }, [selectedSeatId, snapshot]);

  const submitRegistration = async () => {
    const agentId = form.agentId.trim();
    if (!form.label.trim() || !agentId) {
      setActionError("Label and agent id are required.");
      return;
    }
    const success = await runAction(
      "register",
      () =>
        api.registerSeat({
          label: form.label.trim(),
          role: form.role,
          host: form.host.trim() || "local",
          agentId,
          ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
          ...(form.replacesSeatId.trim() ? { replacesSeatId: form.replacesSeatId.trim() } : {}),
        }),
      "Seat registered",
    );
    if (success) {
      setForm(EMPTY_FORM);
      setScan(null);
    }
  };

  const scanHost = async () => {
    setBusy("scan");
    setActionError(null);
    try {
      const result = await api.scanAgents(form.host.trim() || "local");
      setScan({ host: result.host, agents: result.agents });
      toast.show(`Found ${result.agents.length} agent(s) on ${result.host}`, { variant: "info" });
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const submitSend = async (kind: "relay" | "lane") => {
    if (!message.trim()) {
      setSendError("Message must not be empty.");
      return;
    }
    if (kind === "relay" && !selectedSeatId) {
      setSendError("Select an active seat first.");
      return;
    }
    if (behavior === "interrupt" && (!urgent || !urgentReason.trim())) {
      setSendError("Interrupt requires the urgent toggle and a reason.");
      return;
    }
    setBusy(kind === "relay" ? "send-relay" : "send-lane");
    setSendError(null);
    setLastResult(null);
    try {
      const base = {
        message: message.trim(),
        idempotencyKey,
        behavior,
        urgent,
        ...(urgentReason.trim() ? { urgentReason: urgentReason.trim() } : {}),
      };
      const result =
        kind === "relay" && selectedSeatId
          ? await api.relaySend({ ...base, seatId: selectedSeatId })
          : await api.laneDispatch(base);
      if (!mounted.current) return;
      setLastResult(result);
      setIdempotencyKey(newIdempotencyKey());
      toast.show(
        result.verification.status === "ack"
          ? "Delivered and acknowledged"
          : `Accepted (${result.verification.status})`,
        { variant: result.verification.status === "ack" ? "success" : "warning" },
      );
      await refresh();
    } catch (error) {
      if (mounted.current) setSendError(errorMessage(error));
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const loadHealth = async () => {
    setBusy("health");
    setActionError(null);
    try {
      const result = await api.health(true);
      if (mounted.current) setHealth(result);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  if (loading) {
    return (
      <ScreenShell theme={theme} testID="arf-fleet-screen">
        <Muted theme={theme}>Loading fleet state…</Muted>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell theme={theme} testID="arf-fleet-screen">
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: theme.colors.foreground }]}>Agent Relay Fleet</Text>
          <Muted theme={theme}>
            {snapshot
              ? `${snapshot.counts.active} active · ${snapshot.counts.ceo} CEO · ${snapshot.counts.relay} relay`
              : "Seat registry unavailable"}
          </Muted>
        </View>
        <ActionButton theme={theme} label="Refresh" onPress={() => void refresh()} variant="ghost" />
      </View>

      {loadError ? (
        <Banner theme={theme} tone="danger" title="Could not load fleet state">
          {loadError}
        </Banner>
      ) : null}

      {runtime && !supported ? (
        <Banner theme={theme} tone="danger" title="Paseo version unsupported">
          Paseo {runtime.daemonVersion ?? runtime.cliVersion ?? "unknown"} is older than 0.18.2.
          Upgrade Paseo before registering seats or sending messages.
        </Banner>
      ) : null}

      {runtime && runtime.mode === "basic" ? (
        <Banner theme={theme} tone="warning" title="Basic mode">
          Paseo {runtime.daemonVersion ?? runtime.cliVersion} supports relay and registration, but
          host management and maintenance require Paseo 0.20.0 or newer.
        </Banner>
      ) : null}

      {runtime?.degraded ? (
        <Banner theme={theme} tone="info" title="Daemon status unavailable">
          Using the CLI version as a fallback. Fleet data may be stale.
        </Banner>
      ) : null}

      {actionError ? (
        <Banner theme={theme} tone="danger" title="Action failed">
          {actionError}
        </Banner>
      ) : null}

      <View style={styles.tabs}>
        {(
          [
            ["seats", "Seats"],
            ["relay", "Relay"],
            ["hosts", "Hosts"],
            ["health", "Health"],
          ] as const
        )
          .filter(([id]) => full || id === "seats" || id === "relay")
          .map(([id, label]) => {
            const active = tab === id;
            return (
              <Pressable
                key={id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setTab(id)}
                style={[
                  styles.tab,
                  {
                    backgroundColor: active ? theme.colors.accent : theme.colors.surface1,
                    borderColor: active ? theme.colors.accent : theme.colors.border,
                  },
                ]}
              >
                <Text
                  style={{
                    color: active ? theme.colors.accentForeground : theme.colors.foreground,
                    fontSize: 13,
                    fontWeight: "600",
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
      </View>

      {tab === "seats" ? (
        <>
          <Card theme={theme}>
            <SectionTitle
              theme={theme}
              title="Register a seat"
              hint="A seat binds a label and role to a live Paseo agent. Only one Ellis seat may exist."
            />
            <Field
              theme={theme}
              label="Label"
              value={form.label}
              onChangeText={(label) => setForm((current) => ({ ...current, label }))}
              placeholder="Ellis, Relay West, …"
              autoCapitalize="words"
              testID="arf-register-label"
            />
            <Row>
              {(["ceo", "relay"] as const).map((role) => (
                <Pressable
                  key={role}
                  onPress={() => setForm((current) => ({ ...current, role }))}
                  style={[
                    styles.choice,
                    {
                      borderColor:
                        form.role === role ? theme.colors.accent : theme.colors.border,
                      backgroundColor:
                        form.role === role ? `${theme.colors.accent}1a` : theme.colors.surface0,
                    },
                  ]}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>
                    {role === "ceo" ? "CEO (lane routing)" : "Relay-only"}
                  </Text>
                </Pressable>
              ))}
            </Row>
            <Field
              theme={theme}
              label="Host"
              value={form.host}
              onChangeText={(value) => setForm((current) => ({ ...current, host: value }))}
              placeholder="local or host:port"
            />
            <Field
              theme={theme}
              label="Agent id"
              value={form.agentId}
              onChangeText={(value) => setForm((current) => ({ ...current, agentId: value }))}
              placeholder="00000000-0000-0000-0000-000000000000"
              hint="Use Scan to list agents on the host, or paste an agent UUID."
              testID="arf-register-agent"
            />
            <Row>
              <ActionButton
                theme={theme}
                label="Scan host"
                onPress={() => void scanHost()}
                busy={busy === "scan"}
                variant="secondary"
              />
              <Muted theme={theme}>Reads `paseo ls --json` on the selected host.</Muted>
            </Row>
            {scan ? (
              <View style={[styles.scanList, { borderColor: theme.colors.border }]}>
                {scan.agents.length === 0 ? (
                  <Muted theme={theme}>No agents found on {scan.host}.</Muted>
                ) : (
                  scan.agents.slice(0, 30).map((agent) => (
                    <View
                      key={agent.agentId}
                      style={[styles.scanRow, { borderColor: theme.colors.border }]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>
                          {agent.name ?? agent.shortId ?? agent.agentId}
                        </Text>
                        <Mono theme={theme}>
                          {agent.shortId ?? agent.agentId} · {agent.status}
                          {agent.provider ? ` · ${agent.provider}` : ""}
                        </Mono>
                      </View>
                      <ActionButton
                        theme={theme}
                        label="Use"
                        variant="ghost"
                        onPress={() =>
                          setForm((current) => ({
                            ...current,
                            agentId: agent.agentId,
                            host: scan.host,
                            label: current.label || agent.name || agent.shortId || "",
                          }))
                        }
                      />
                    </View>
                  ))
                )}
              </View>
            ) : null}
            <Field
              theme={theme}
              label="Notes (optional)"
              value={form.notes}
              onChangeText={(value) => setForm((current) => ({ ...current, notes: value }))}
              multiline
            />
            <Field
              theme={theme}
              label="Replaces seat id (optional)"
              value={form.replacesSeatId}
              onChangeText={(value) =>
                setForm((current) => ({ ...current, replacesSeatId: value }))
              }
              hint="Required to replace a retired Ellis seat."
            />
            <ActionButton
              theme={theme}
              label="Register seat"
              variant="primary"
              onPress={() => void submitRegistration()}
              busy={busy === "register"}
              disabled={!supported}
              testID="arf-register-submit"
            />
          </Card>

          <SectionTitle theme={theme} title="Seats" hint="Retired seats stay visible for audit." />
          {seats.length === 0 ? (
            <EmptyState
              theme={theme}
              title="No seats registered"
              body="Register the CEO seat first, then relay-only seats. Lane work always routes through the CEO."
            />
          ) : (
            seats.map((seat) => {
              const confirmRetire = confirmKey === `retire:${seat.seatId}`;
              const confirmRemove = confirmKey === `remove:${seat.seatId}`;
              return (
                <Card key={seat.seatId} theme={theme} testID={`arf-seat-${seat.seatId}`}>
                  <View style={styles.seatHeader}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.seatLabel, { color: theme.colors.foreground }]}>
                        {seat.label}
                      </Text>
                      <Mono theme={theme}>{seat.agentId}</Mono>
                    </View>
                    <Chip theme={theme} label={seat.role.toUpperCase()} tone={seat.role === "ceo" ? "info" : "neutral"} />
                  </View>
                  <Row>
                    <Chip theme={theme} label={seat.lifecycle} tone={seatTone(seat)} />
                    <Chip theme={theme} label={seat.runtimeStatus} tone={seatTone(seat)} />
                    <Chip theme={theme} label={seat.host} tone={seat.host === "local" ? "neutral" : "info"} />
                    {seat.lastDeliveryStatus ? (
                      <Chip
                        theme={theme}
                        label={`last: ${seat.lastDeliveryStatus}`}
                        tone={verificationTone(seat.lastDeliveryStatus)}
                      />
                    ) : null}
                  </Row>
                  <Muted theme={theme}>
                    Verified {formatTime(seat.lastVerifiedAt)} · last delivery {formatTime(seat.lastDeliveryAt)}
                  </Muted>
                  {seat.notes ? <Muted theme={theme}>{seat.notes}</Muted> : null}
                  {seat.retiredReason ? (
                    <Muted theme={theme}>Retired: {seat.retiredReason}</Muted>
                  ) : null}
                  <Row>
                    <ActionButton
                      theme={theme}
                      label="Verify"
                      onPress={() =>
                        void runAction(
                          `verify:${seat.seatId}`,
                          async () => {
                            const result = await api.verifySeat(seat.seatId);
                            if (!result.found) {
                              toast.show("Agent not found on its host", { variant: "warning" });
                            } else if (result.archived) {
                              toast.show("Agent is archived", { variant: "warning" });
                            }
                            return result;
                          },
                          "Seat verified",
                        )
                      }
                      busy={busy === `verify:${seat.seatId}`}
                    />
                    {seat.lifecycle !== "retired" ? (
                      <ActionButton
                        theme={theme}
                        label={seat.lifecycle === "active" ? "Pause" : "Resume"}
                        onPress={() =>
                          void runAction(
                            `lifecycle:${seat.seatId}`,
                            () =>
                              api.updateSeat({
                                seatId: seat.seatId,
                                lifecycle: seat.lifecycle === "active" ? "paused" : "active",
                              }),
                            seat.lifecycle === "active" ? "Seat paused" : "Seat resumed",
                          )
                        }
                        busy={busy === `lifecycle:${seat.seatId}`}
                      />
                    ) : null}
                    {seat.lifecycle === "active" && seat.role === "relay" ? (
                      <ActionButton
                        theme={theme}
                        label="Use for relay"
                        variant="ghost"
                        onPress={() => {
                          setSelectedSeatId(seat.seatId);
                          setTab("relay");
                        }}
                      />
                    ) : null}
                    {seat.lifecycle === "active" && seat.role === "ceo" ? (
                      <ActionButton
                        theme={theme}
                        label="Use for relay"
                        variant="ghost"
                        onPress={() => {
                          setSelectedSeatId(seat.seatId);
                          setTab("relay");
                        }}
                      />
                    ) : null}
                    {seat.lifecycle !== "retired" ? (
                      confirmRetire ? (
                        <>
                          <ActionButton
                            theme={theme}
                            label="Confirm retire"
                            variant="danger"
                            onPress={() =>
                              void runAction(
                                `retire:${seat.seatId}`,
                                () => api.retireSeat(seat.seatId, "Retired from the fleet screen"),
                                "Seat retired",
                              ).then(() => setConfirmKey(null))
                            }
                            busy={busy === `retire:${seat.seatId}`}
                          />
                          <ActionButton
                            theme={theme}
                            label="Cancel"
                            variant="ghost"
                            onPress={() => setConfirmKey(null)}
                          />
                        </>
                      ) : (
                        <ActionButton
                          theme={theme}
                          label="Retire"
                          onPress={() => setConfirmKey(`retire:${seat.seatId}`)}
                        />
                      )
                    ) : confirmRemove ? (
                      <>
                        <ActionButton
                          theme={theme}
                          label="Confirm remove"
                          variant="danger"
                          onPress={() =>
                            void runAction(
                              `remove:${seat.seatId}`,
                              () => api.removeSeat(seat.seatId),
                              "Seat record removed",
                            ).then(() => setConfirmKey(null))
                          }
                          busy={busy === `remove:${seat.seatId}`}
                        />
                        <ActionButton
                          theme={theme}
                          label="Cancel"
                          variant="ghost"
                          onPress={() => setConfirmKey(null)}
                        />
                      </>
                    ) : (
                      <ActionButton
                        theme={theme}
                        label="Remove record"
                        onPress={() => setConfirmKey(`remove:${seat.seatId}`)}
                      />
                    )}
                  </Row>
                </Card>
              );
            })
          )}
        </>
      ) : null}

      {tab === "relay" ? (
        <>
          <Card theme={theme}>
            <SectionTitle
              theme={theme}
              title="Send a relay message"
              hint="Every send is followed by a log check. Accepted does not mean processed."
            />
            <Text style={[styles.fieldLabel, { color: theme.colors.foregroundMuted }]}>
              Target seat
            </Text>
            <Row>
              {activeSeats.length === 0 ? (
                <Muted theme={theme}>No active seats.</Muted>
              ) : (
                activeSeats.map((seat) => (
                  <Pressable
                    key={seat.seatId}
                    onPress={() => setSelectedSeatId(seat.seatId)}
                    style={[
                      styles.choice,
                      {
                        borderColor:
                          selectedSeatId === seat.seatId
                            ? theme.colors.accent
                            : theme.colors.border,
                        backgroundColor:
                          selectedSeatId === seat.seatId
                            ? `${theme.colors.accent}1a`
                            : theme.colors.surface0,
                      },
                    ]}
                  >
                    <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>
                      {seat.label} ({seat.role})
                    </Text>
                  </Pressable>
                ))
              )}
            </Row>
            {selectedSeat ? (
              <Muted theme={theme}>
                {selectedSeat.protocol === "relay-only"
                  ? "Relay-only seat: lane work will be refused."
                  : "CEO seat: relay and lane work are allowed."}
              </Muted>
            ) : null}
            <Field
              theme={theme}
              label="Message"
              value={message}
              onChangeText={setMessage}
              placeholder="Context, instructions, and the outcome you need."
              multiline
              autoCapitalize="sentences"
              testID="arf-relay-message"
            />
            <Text style={[styles.fieldLabel, { color: theme.colors.foregroundMuted }]}>
              Behavior
            </Text>
            <Row>
              {(["queue", "steer", "interrupt"] as const).map((option) => (
                <Pressable
                  key={option}
                  onPress={() => setBehavior(option)}
                  style={[
                    styles.choice,
                    {
                      borderColor:
                        behavior === option ? theme.colors.accent : theme.colors.border,
                      backgroundColor:
                        behavior === option ? `${theme.colors.accent}1a` : theme.colors.surface0,
                    },
                  ]}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{option}</Text>
                </Pressable>
              ))}
            </Row>
            {behavior === "interrupt" ? (
              <>
                <Banner theme={theme} tone="warning" title="Interrupts require urgency">
                  Only interrupt another agent when it is about to do something harmful or the work
                  is blocked right now. Use Paseo Mail for everything else.
                </Banner>
                <Row>
                  <Pressable
                    onPress={() => setUrgent((current) => !current)}
                    style={[
                      styles.choice,
                      {
                        borderColor: urgent ? theme.colors.statusDanger : theme.colors.border,
                        backgroundColor: urgent ? `${theme.colors.statusDanger}1a` : theme.colors.surface0,
                      },
                    ]}
                  >
                    <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>
                      {urgent ? "Urgent: yes" : "Urgent: no"}
                    </Text>
                  </Pressable>
                </Row>
                <Field
                  theme={theme}
                  label="Urgency reason"
                  value={urgentReason}
                  onChangeText={setUrgentReason}
                  placeholder="Why this cannot wait for the next turn"
                />
              </>
            ) : null}
            <Mono theme={theme}>idempotency: {idempotencyKey}</Mono>
            {sendError ? (
              <Banner theme={theme} tone="danger" title="Send failed">
                {sendError}
              </Banner>
            ) : null}
            {lastResult ? (
              <Banner
                theme={theme}
                tone={verificationTone(lastResult.verification.status)}
                title={`Delivery ${lastResult.verification.status}`}
              >
                accepted={String(lastResult.accepted)} · ack=
                {String(lastResult.verification.ackMatched)} · newItems=
                {lastResult.verification.newItems} · {lastResult.verification.latencyMs}ms
                {lastResult.verification.status !== "ack"
                  ? " · The message was accepted but not acknowledged. Check the agent before resending."
                  : ""}
              </Banner>
            ) : null}
            <Row>
              <ActionButton
                theme={theme}
                label="Send relay message"
                variant="primary"
                onPress={() => void submitSend("relay")}
                busy={busy === "send-relay"}
                disabled={!supported || !selectedSeatId}
                testID="arf-relay-send"
              />
              <ActionButton
                theme={theme}
                label="Dispatch lane work to CEO"
                onPress={() => void submitSend("lane")}
                busy={busy === "send-lane"}
                disabled={!full}
              />
            </Row>
            {!full ? (
              <Muted theme={theme}>
                Lane dispatch requires Paseo 0.20.0 or newer. On 0.19.x, relay messages remain
                available.
              </Muted>
            ) : null}
          </Card>

          <Card theme={theme}>
            <SectionTitle theme={theme} title="Delivery rules" />
            <Muted theme={theme}>
              • Relay-only seats never receive lane work. Lane dispatch resolves the single active
              CEO seat or fails with NO_CEO_SEAT / AMBIGUOUS_CEO_SEAT.
            </Muted>
            <Muted theme={theme}>
              • Messages are written to a private 0600 prompt file, never passed as command-line
              arguments.
            </Muted>
            <Muted theme={theme}>
              • Verification polls `paseo logs --json` for an ARF-ACK marker in assistant text. No
              automatic resend happens when verification fails.
            </Muted>
          </Card>
        </>
      ) : null}

      {tab === "hosts" && full ? (
        <>
          <Card theme={theme}>
            <SectionTitle
              theme={theme}
              title="Approve a remote host"
              hint="Remote hosts must be approved before any Paseo CLI call."
            />
            <Field
              theme={theme}
              label="Host endpoint"
              value={hostInput}
              onChangeText={setHostInput}
              placeholder="host:port or https://host"
            />
            <ActionButton
              theme={theme}
              label="Approve host"
              variant="primary"
              disabled={!hostInput.trim()}
              busy={busy === "approve-host"}
              onPress={() =>
                void runAction(
                  "approve-host",
                  async () => {
                    const result = await api.approveHost(hostInput.trim());
                    setHostInput("");
                    return result;
                  },
                  "Host approved",
                )
              }
            />
          </Card>
          <SectionTitle theme={theme} title="Hosts" />
          {(snapshot?.hosts ?? []).map((entry) => (
            <Card key={entry.host} theme={theme}>
              <Row>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>{entry.host}</Text>
                  <Muted theme={theme}>
                    {entry.seats} seat(s) · {entry.activeSeats} not retired
                  </Muted>
                </View>
                <Chip
                  theme={theme}
                  label={entry.local ? "local" : entry.approved ? "approved" : "not approved"}
                  tone={entry.local || entry.approved ? "success" : "warning"}
                />
              </Row>
              {!entry.local ? (
                <Row>
                  {confirmKey === `revoke:${entry.host}` ? (
                    <>
                      <ActionButton
                        theme={theme}
                        label="Confirm revoke"
                        variant="danger"
                        onPress={() =>
                          void runAction(
                            `revoke:${entry.host}`,
                            () => api.revokeHost(entry.host),
                            "Host approval revoked",
                          ).then(() => setConfirmKey(null))
                        }
                        busy={busy === `revoke:${entry.host}`}
                      />
                      <ActionButton
                        theme={theme}
                        label="Cancel"
                        variant="ghost"
                        onPress={() => setConfirmKey(null)}
                      />
                    </>
                  ) : (
                    <ActionButton
                      theme={theme}
                      label={entry.approved ? "Revoke approval" : "Approve"}
                      onPress={() =>
                        entry.approved
                          ? setConfirmKey(`revoke:${entry.host}`)
                          : void runAction(
                              `approve:${entry.host}`,
                              () => api.approveHost(entry.host),
                              "Host approved",
                            )
                      }
                      disabled={entry.activeSeats > 0 && entry.approved}
                    />
                  )}
                  {entry.activeSeats > 0 && entry.approved ? (
                    <Muted theme={theme}>Retire the seats on this host before revoking.</Muted>
                  ) : null}
                </Row>
              ) : null}
            </Card>
          ))}
        </>
      ) : null}

      {tab === "health" && full ? (
        <>
          <Card theme={theme}>
            <SectionTitle
              theme={theme}
              title="Health"
              hint="Local checks plus an optional CLI probe."
              trailing={
                <ActionButton
                  theme={theme}
                  label="Run"
                  onPress={() => void loadHealth()}
                  busy={busy === "health"}
                />
              }
            />
            {health ? (
              <>
                <Row>
                  <Chip
                    theme={theme}
                    label={health.status}
                    tone={health.status === "ok" ? "success" : "warning"}
                  />
                  <Chip
                    theme={theme}
                    label={health.settingsValid ? "settings ok" : "settings invalid"}
                    tone={health.settingsValid ? "success" : "danger"}
                  />
                  <Chip
                    theme={theme}
                    label={health.registryReadable ? "registry ok" : "registry error"}
                    tone={health.registryReadable ? "success" : "danger"}
                  />
                  <Chip
                    theme={theme}
                    label={health.telemetryEnabled ? "telemetry on" : "telemetry off"}
                    tone="neutral"
                  />
                </Row>
                <Mono theme={theme}>data: {health.dataDir}</Mono>
                <Muted theme={theme}>
                  {health.seats.active} active · {health.seats.retired} retired ·{" "}
                  {health.receipts} receipt(s)
                </Muted>
                {health.version ? (
                  <Muted theme={theme}>
                    Paseo {health.version.daemonVersion ?? health.version.cliVersion ?? "unknown"} ·
                    mode {health.version.mode} · source {health.version.source}
                  </Muted>
                ) : null}
                {health.registryErrorCode ? (
                  <Banner theme={theme} tone="danger" title="Registry error">
                    {health.registryErrorCode}
                  </Banner>
                ) : null}
                {health.versionError ? (
                  <Banner theme={theme} tone="warning" title="Version probe failed">
                    {health.versionError}
                  </Banner>
                ) : null}
              </>
            ) : (
              <Muted theme={theme}>Run a health check to inspect the local plugin state.</Muted>
            )}
          </Card>

          <Card theme={theme}>
            <SectionTitle
              theme={theme}
              title="Purge plugin data"
              hint="Removes seats, receipts, hosts, telemetry, locks, and temp files. Unknown files are kept."
            />
            <Field
              theme={theme}
              label='Type "PURGE" to confirm'
              value={purgeConfirm}
              onChangeText={setPurgeConfirm}
              placeholder="PURGE"
            />
            <ActionButton
              theme={theme}
              label="Purge plugin data"
              variant="danger"
              disabled={purgeConfirm !== "PURGE"}
              busy={busy === "purge"}
              onPress={() =>
                void runAction(
                  "purge",
                  async () => {
                    const result = await api.purgeData();
                    setPurgeConfirm("");
                    setHealth(null);
                    return result;
                  },
                  "Plugin data purged",
                )
              }
            />
            <Muted theme={theme}>
              Purge never touches Paseo agents or workspaces. It only removes files this plugin
              wrote under its data directory.
            </Muted>
          </Card>
        </>
      ) : null}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  title: {
    fontSize: 22,
    fontWeight: "700",
  },
  tabs: {
    flexDirection: "row",
    gap: 8,
    flexWrap: "wrap",
  },
  tab: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  choice: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  seatHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  seatLabel: {
    fontSize: 16,
    fontWeight: "700",
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  scanList: {
    borderWidth: 1,
    borderRadius: 8,
    overflow: "hidden",
  },
  scanRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
