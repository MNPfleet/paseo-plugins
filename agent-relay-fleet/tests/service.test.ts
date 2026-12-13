import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { addSeat, createHarness } from "./helpers/fleet";
import { expectArfError } from "./helpers/assert";

test("registering a seat binds a live agent and snapshots counts", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli } = harness;

  const { seat } = await addSeat(service, cli, { label: "Ellis", role: "ceo" });
  assert.equal(seat.role, "ceo");
  assert.equal(seat.protocol, "ceo");
  assert.equal(seat.lifecycle, "active");
  assert.equal(seat.runtimeStatus, "running");

  const snapshot = await service.snapshot();
  assert.equal(snapshot.counts.total, 1);
  assert.equal(snapshot.counts.active, 1);
  assert.equal(snapshot.counts.ceo, 1);
  assert.equal(snapshot.counts.relay, 0);
  assert.equal(snapshot.hosts[0]?.host, "local");
  assert.equal(snapshot.hosts[0]?.approved, true);
});

test("only one Ellis seat can be live and replacement must be explicit", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli } = harness;

  const first = await addSeat(service, cli, { label: "Ellis", role: "ceo" });
  await expectArfError(
    addSeat(service, cli, { label: "Ellis Prime", role: "relay" }),
    "DUPLICATE_ELLIS_SEAT",
  );

  await service.retireSeat(first.seat.seatId);
  await expectArfError(
    addSeat(service, cli, { label: "Ellis", role: "ceo" }),
    "SEAT_REPLACE_INVALID",
  );

  const replacementAgent = cli.addAgent({ name: "Ellis New" });
  const { seat } = await service.registerSeat({
    label: "Ellis",
    role: "ceo",
    host: "local",
    agentId: replacementAgent.id,
    replacesSeatId: first.seat.seatId,
  });
  assert.equal(seat.replacesSeatId, first.seat.seatId);
  assert.equal((await service.snapshot()).counts.ceo, 1);
});

test("labels and agents cannot back two live seats", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli } = harness;

  await addSeat(service, cli, { label: "Relay A", role: "relay" });
  await expectArfError(
    addSeat(service, cli, { label: "relay a", role: "relay" }),
    "SEAT_LABEL_TAKEN",
  );

  const shared = cli.addAgent({ name: "Shared" });
  await service.registerSeat({
    label: "Relay B",
    role: "relay",
    host: "local",
    agentId: shared.id,
  });
  await expectArfError(
    service.registerSeat({
      label: "Relay C",
      role: "relay",
      host: "local",
      agentId: shared.id,
    }),
    "SEAT_AGENT_TAKEN",
  );
});

test("registration refuses missing and archived agents", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli } = harness;

  await expectArfError(
    service.registerSeat({
      label: "Ghost",
      role: "relay",
      host: "local",
      agentId: randomUUID(),
    }),
    "AGENT_NOT_FOUND",
  );

  const archived = cli.addAgent({ name: "Old", archived: true });
  await expectArfError(
    service.registerSeat({
      label: "Old Seat",
      role: "relay",
      host: "local",
      agentId: archived.id,
    }),
    "AGENT_ARCHIVED",
  );
});

test("relay messages reach relay-only seats and lane work routes only to the CEO", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli } = harness;

  const ceo = await addSeat(service, cli, { label: "Ellis", role: "ceo" });
  const relay = await addSeat(service, cli, { label: "Relay One", role: "relay" });

  const relayResult = await service.relaySend({
    seatId: relay.seat.seatId,
    message: "status please",
    idempotencyKey: "relay-key-1",
    behavior: "queue",
    urgent: false,
  });
  assert.equal(relayResult.role, "relay");
  assert.equal(relayResult.verification.status, "ack");
  assert.equal(relayResult.verification.ackMatched, true);
  assert.equal(cli.sendCalls.at(-1)?.agentId, relay.agent.id);

  await expectArfError(
    service.laneDispatch({
      seatId: relay.seat.seatId,
      message: "do lane work",
      idempotencyKey: "lane-key-0",
      behavior: "queue",
      urgent: false,
    }),
    "ROLE_POLICY_VIOLATION",
  );

  const laneResult = await service.laneDispatch({
    message: "do lane work",
    idempotencyKey: "lane-key-1",
    behavior: "queue",
    urgent: false,
  });
  assert.equal(laneResult.role, "ceo");
  assert.equal(laneResult.seatId, ceo.seat.seatId);
  assert.equal(cli.sendCalls.at(-1)?.agentId, ceo.agent.id);

  await addSeat(service, cli, { label: "CEO Two", role: "ceo" });
  await expectArfError(
    service.laneDispatch({
      message: "ambiguous",
      idempotencyKey: "lane-key-2",
      behavior: "queue",
      urgent: false,
    }),
    "AMBIGUOUS_CEO_SEAT",
  );

  await service.retireSeat(ceo.seat.seatId);
  const remaining = await service.snapshot();
  const secondCeo = remaining.seats.find((seat) => seat.label === "CEO Two");
  assert.ok(secondCeo);
  await service.retireSeat(secondCeo.seatId);
  await expectArfError(
    service.laneDispatch({
      message: "no ceo",
      idempotencyKey: "lane-key-3",
      behavior: "queue",
      urgent: false,
    }),
    "NO_CEO_SEAT",
  );
});

test("interrupts require urgency and an explicit reason", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli } = harness;
  const { seat } = await addSeat(service, cli, { label: "Ellis", role: "ceo" });

  await expectArfError(
    service.relaySend({
      seatId: seat.seatId,
      message: "urgent",
      idempotencyKey: "urgent-key-1",
      behavior: "interrupt",
      urgent: false,
    }),
    "INTERRUPT_REQUIRES_URGENCY",
  );

  const result = await service.relaySend({
    seatId: seat.seatId,
    message: "production outage",
    idempotencyKey: "urgent-key-2",
    behavior: "interrupt",
    urgent: true,
    urgentReason: "production outage",
  });
  assert.equal(result.verification.status, "ack");
  assert.equal(cli.sendCalls.at(-1)?.behavior, "interrupt");
});

test("idempotency replays receipts and never stores message text", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli, dataDir } = harness;
  const { seat } = await addSeat(service, cli, { label: "Ellis", role: "ceo" });

  const first = await service.relaySend({
    seatId: seat.seatId,
    message: "hello private text",
    idempotencyKey: "idem-key-1",
    behavior: "queue",
    urgent: false,
  });
  assert.equal(first.deduplicated, false);
  const callsAfterFirst = cli.sendCalls.length;

  const second = await service.relaySend({
    seatId: seat.seatId,
    message: "hello private text",
    idempotencyKey: "idem-key-1",
    behavior: "queue",
    urgent: false,
  });
  assert.equal(second.deduplicated, true);
  assert.equal(cli.sendCalls.length, callsAfterFirst);

  await expectArfError(
    service.relaySend({
      seatId: seat.seatId,
      message: "different text",
      idempotencyKey: "idem-key-1",
      behavior: "queue",
      urgent: false,
    }),
    "IDEMPOTENCY_CONFLICT",
  );

  const receipts = await readFile(path.join(dataDir, "receipts.json"), "utf8");
  assert.ok(receipts.includes("requestHash"));
  assert.equal(receipts.includes("hello private text"), false);
});

test("strict acknowledgement fails closed while lenient delivery reports unverified", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli } = harness;
  const { seat } = await addSeat(service, cli, { label: "Ellis", role: "ceo" });
  cli.ack = false;
  cli.activityWithoutAck = false;

  await expectArfError(
    service.relaySend({
      seatId: seat.seatId,
      message: "no ack",
      idempotencyKey: "strict-key-1",
      behavior: "queue",
      urgent: false,
      strictAck: true,
    }),
    "DELIVERY_UNVERIFIED",
  );
  await expectArfError(
    service.relaySend({
      seatId: seat.seatId,
      message: "no ack",
      idempotencyKey: "strict-key-1",
      behavior: "queue",
      urgent: false,
      strictAck: true,
    }),
    "DELIVERY_UNVERIFIED",
  );

  const lenient = await service.relaySend({
    seatId: seat.seatId,
    message: "no ack",
    idempotencyKey: "strict-key-2",
    behavior: "queue",
    urgent: false,
  });
  assert.equal(lenient.verification.status, "unverified");
  assert.equal(lenient.verification.ackMatched, false);
});

test("reasoning activity without an ARF-ACK is reported as activity", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli } = harness;
  const { seat } = await addSeat(service, cli, { label: "Ellis", role: "ceo" });
  cli.ack = false;
  cli.activityWithoutAck = true;

  const result = await service.relaySend({
    seatId: seat.seatId,
    message: "work",
    idempotencyKey: "activity-key-1",
    behavior: "queue",
    urgent: false,
  });
  assert.equal(result.verification.status, "activity");
  assert.equal(result.verification.ackMatched, false);
  assert.ok(result.verification.newItems >= 1);
});

test("send rejection surfaces the CLI error and is not retried automatically", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli } = harness;
  const { seat } = await addSeat(service, cli, { label: "Ellis", role: "ceo" });

  cli.sendError = { code: "AGENT_NOT_FOUND", message: "gone" };
  await expectArfError(
    service.relaySend({
      seatId: seat.seatId,
      message: "hello",
      idempotencyKey: "reject-key-1",
      behavior: "queue",
      urgent: false,
    }),
    "AGENT_NOT_FOUND",
  );
  await expectArfError(
    service.relaySend({
      seatId: seat.seatId,
      message: "hello",
      idempotencyKey: "reject-key-1",
      behavior: "queue",
      urgent: false,
    }),
    "AGENT_NOT_FOUND",
  );

  cli.sendError = { code: "SOMETHING_ELSE", message: "bad" };
  await expectArfError(
    service.relaySend({
      seatId: seat.seatId,
      message: "hello",
      idempotencyKey: "reject-key-2",
      behavior: "queue",
      urgent: false,
    }),
    "DELIVERY_REJECTED",
  );
});

test("message size and emptiness are validated before delivery", async (t) => {
  const harness = await createHarness({ maxMessageChars: 10 });
  t.after(harness.cleanup);
  const { service, cli } = harness;
  const { seat } = await addSeat(service, cli, { label: "Ellis", role: "ceo" });

  await expectArfError(
    service.relaySend({
      seatId: seat.seatId,
      message: "   ",
      idempotencyKey: "empty-key-1",
      behavior: "queue",
      urgent: false,
    }),
    "MESSAGE_EMPTY",
  );
  await expectArfError(
    service.relaySend({
      seatId: seat.seatId,
      message: "12345678901",
      idempotencyKey: "long-key-1",
      behavior: "queue",
      urgent: false,
    }),
    "MESSAGE_TOO_LONG",
  );
});

test("remote hosts require approval and cannot be revoked while seats are live", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli } = harness;
  const remote = "remote:7777";
  const agent = cli.addAgent({ name: "Remote Agent" });

  await expectArfError(
    service.registerSeat({
      label: "Remote Seat",
      role: "relay",
      host: remote,
      agentId: agent.id,
    }),
    "HOST_NOT_APPROVED",
  );

  await service.hostApprove(remote);
  const { seat } = await service.registerSeat({
    label: "Remote Seat",
    role: "relay",
    host: remote,
    agentId: agent.id,
  });
  assert.equal(seat.host, remote);

  await expectArfError(service.hostRevoke(remote), "HOST_IN_USE");
  await service.retireSeat(seat.seatId);
  const hosts = await service.hostRevoke(remote);
  assert.equal(hosts.hosts.find((entry) => entry.host === remote)?.approved, false);
  await expectArfError(service.hostRevoke("local"), "HOST_INVALID");
});

test("verify tracks runtime status, archives, and missing agents", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli } = harness;
  const { agent, seat } = await addSeat(service, cli, { label: "Ellis", role: "ceo" });

  agent.status = "idle";
  const found = await service.verifySeat(seat.seatId);
  assert.equal(found.found, true);
  assert.equal(found.archived, false);
  assert.equal(found.seat.runtimeStatus, "idle");

  agent.archived = true;
  const archived = await service.verifySeat(seat.seatId);
  assert.equal(archived.archived, true);
  assert.equal(archived.seat.runtimeStatus, "closed");

  cli.agents.delete(agent.id);
  const missing = await service.verifySeat(seat.seatId);
  assert.equal(missing.found, false);
  assert.equal(missing.seat.runtimeStatus, "unknown");
});

test("seat lifecycle rules protect retired and live records", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli } = harness;
  const ceo = await addSeat(service, cli, { label: "Ellis", role: "ceo" });
  const relay = await addSeat(service, cli, { label: "Relay A", role: "relay" });

  const updated = await service.updateSeat({
    seatId: relay.seat.seatId,
    label: "Relay B",
    notes: "renamed",
  });
  assert.equal(updated.seat.label, "Relay B");

  await expectArfError(
    service.updateSeat({ seatId: relay.seat.seatId, label: "Ellis Prime" }),
    "DUPLICATE_ELLIS_SEAT",
  );

  await service.retireSeat(relay.seat.seatId, "done");
  await expectArfError(
    service.updateSeat({ seatId: relay.seat.seatId, label: "Relay C" }),
    "SEAT_NOT_ACTIVE",
  );
  const noted = await service.updateSeat({ seatId: relay.seat.seatId, notes: "retired note" });
  assert.equal(noted.seat.notes, "retired note");

  await expectArfError(service.removeSeat(ceo.seat.seatId, true), "SEAT_NOT_RETIRED");
  await expectArfError(service.removeSeat(relay.seat.seatId, false), "CONFIRMATION_REQUIRED");
  const removed = await service.removeSeat(relay.seat.seatId, true);
  assert.equal(removed.removed, true);
  assert.equal(
    (await service.snapshot()).seats.some((seat) => seat.seatId === relay.seat.seatId),
    false,
  );
});

test("version gating blocks old daemons and allows the basic CLI fallback", async (t) => {
  const oldHarness = await createHarness();
  t.after(oldHarness.cleanup);
  oldHarness.cli.daemonVersion = "0.17.9";
  const oldAgent = oldHarness.cli.addAgent({ name: "Ellis" });
  await expectArfError(
    oldHarness.service.registerSeat({
      label: "Ellis",
      role: "ceo",
      host: "local",
      agentId: oldAgent.id,
    }),
    "PASEO_VERSION_UNSUPPORTED",
  );

  const basicHarness = await createHarness();
  t.after(basicHarness.cleanup);
  basicHarness.cli.daemonVersion = null;
  basicHarness.cli.cliVersion = "0.19.1";
  const basic = await addSeat(basicHarness.service, basicHarness.cli, {
    label: "Ellis",
    role: "ceo",
  });
  const info = await basicHarness.service.runtimeInfo("local");
  assert.equal(info.mode, "basic");
  assert.equal(info.degraded, true);
  const result = await basicHarness.service.relaySend({
    seatId: basic.seat.seatId,
    message: "basic mode",
    idempotencyKey: "basic-key-1",
    behavior: "queue",
    urgent: false,
  });
  assert.equal(result.verification.status, "ack");
});

test("an unparsable daemon version fails closed", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  harness.cli.daemonVersion = "not-a-version";
  const agent = harness.cli.addAgent({ name: "Ellis" });
  await expectArfError(
    harness.service.registerSeat({
      label: "Ellis",
      role: "ceo",
      host: "local",
      agentId: agent.id,
    }),
    "PASEO_VERSION_UNSUPPORTED",
  );
});

test("scan lists agents and marks registered ids", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli } = harness;
  const { agent } = await addSeat(service, cli, { label: "Ellis", role: "ceo" });

  const scan = await service.scanAgents("local");
  assert.equal(scan.agents.length, 1);
  assert.deepEqual(scan.registeredAgentIds, [agent.id]);
  assert.equal(scan.agents[0]?.agentId, agent.id);
});

test("health reports registry corruption without resetting it", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, dataDir } = harness;

  const healthy = await service.health(false);
  assert.equal(healthy.status, "ok");
  assert.equal(healthy.settingsValid, true);
  assert.equal(healthy.registryReadable, true);

  await writeFile(path.join(dataDir, "seats.json"), "{not json", { mode: 0o600 });
  const broken = await service.health(false);
  assert.equal(broken.status, "degraded");
  assert.equal(broken.registryReadable, false);
  assert.equal(broken.registryErrorCode, "REGISTRY_CORRUPT");
  assert.equal(await readFile(path.join(dataDir, "seats.json"), "utf8"), "{not json");
});

test("health probes the CLI version when requested", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const result = await harness.service.health(true);
  assert.equal(result.status, "ok");
  assert.equal(result.version?.mode, "full");
  assert.equal(result.version?.daemonVersion, "0.20.0");
});

test("purge removes only plugin data and keeps unknown files", async (t) => {
  const harness = await createHarness();
  t.after(harness.cleanup);
  const { service, cli, dataDir } = harness;
  const { seat } = await addSeat(service, cli, { label: "Ellis", role: "ceo" });
  await service.relaySend({
    seatId: seat.seatId,
    message: "purge me",
    idempotencyKey: "purge-key-1",
    behavior: "queue",
    urgent: false,
  });
  await writeFile(path.join(dataDir, "keep-me.txt"), "keep", { mode: 0o600 });

  await expectArfError(service.purgeData("NO"), "CONFIRMATION_REQUIRED");
  const result = await service.purgeData("PURGE");
  assert.ok(result.removed.includes("seats.json"));
  assert.ok(result.removed.includes("receipts.json"));
  assert.ok(result.kept.includes("keep-me.txt"));
  assert.deepEqual(await readdir(dataDir), ["keep-me.txt"]);
});
