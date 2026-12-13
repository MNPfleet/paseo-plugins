import test from "node:test";
import assert from "node:assert/strict";
import {
  LaneGraphSchema,
  buildSeats,
  buildSwimlanes,
  buildFloaters,
  unpairedJuniors,
  parseProtocol,
  createdAgeHours,
} from "./lane-graph.ts";
import protocol from "./lane-graph-protocol.json" with { type: "json" };

/**
 * The protocol file is the structure; live `paseo ls` is the truth. Every rule
 * here exists so the roster's own `status` field can never make a card lie: a
 * seat is occupied because an agent is live NOW, not because a snapshot said so.
 */

const graph = parseProtocol(protocol);

const LIVE = [
  { id: "893a290b-311b-4e5f-96b7-172de5755705", shortId: "893a290", name: "Ellis successor restored", status: "idle", model: "muse-spark", cwd: "~/2BFD-AF42-command", thinking: "high" },
  { id: "a72f07d4-0000-4000-8000-000000000000", shortId: "a72f07d", name: "Forge Junior [lane]", status: "idle", model: "big-pickle", cwd: "~/forge", thinking: "max", created: "2 hours ago" },
  { id: "6873a2c3-9867-46f1-a7bd-32e38c0cdf54", shortId: "6873a2c", name: "Check hand off", status: "running", model: "space-bunny", cwd: "~/wt", thinking: "xhigh" },
];
// Variant where Forge Jr is provably alive: running always holds a seat, so
// these tests exercise live-override rather than the stale-idle case.
const LIVE_RUNNING_JR = LIVE.map((a) =>
  a.shortId === "a72f07d" ? { ...a, status: "running" } : a,
);

test("the bundled protocol parses and matches the spec's counts", () => {
  assert.equal(graph.nodes.length, 19);
  // 19 after full protocol coverage: dispatch 10, guard 6 (global-main→ceo + 5 Sr→Jr), proposed/escalate/retire 1 each.
  assert.equal(graph.edges.length, 19);
});

test("all five edge types survive into swimlanes", () => {
  const lanes = buildSwimlanes(graph);
  const kinds = lanes.map((l) => l.kind);
  for (const kind of ["dispatch", "guard", "proposed", "escalate", "retire"]) {
    assert.ok(kinds.includes(kind as never), `${kind} lane must render`);
  }
});

test("the protocol ships the real dispatch evidence, not a placeholder", () => {
  const dispatch = graph.edgeEvidence?.dispatch ?? "";
  assert.match(dispatch, /e015c612/);
  assert.match(dispatch, /lane\.log/);
});

test("a vacant seat exposes its last occupant with close time and reason", () => {
  const seats = buildSeats(graph, LIVE);
  const forgeSr = seats.find((s) => s.id === "for-sr");
  // Rules.vacantShows = [lastOccupant, closeTime, reason]
  assert.equal(forgeSr?.occupied, false);
  assert.equal(forgeSr?.lastOccupant?.id, "515bc4c3");
  assert.equal(forgeSr?.lastOccupant?.closedAt, "2026-10-08");
  assert.equal(forgeSr?.lastOccupant?.reason, "closed, M1 ruling open");
});

test("an unknown field stays null so the card can render a dash, not a guess", () => {
  const seats = buildSeats(graph, []);
  const cto = seats.find((s) => s.id === "cto");
  // The protocol supplies null for these; inventing "idle" or a model would lie.
  assert.equal(cto?.model, null);
  assert.equal(cto?.cwd, null);
  assert.equal(cto?.thinking, null);
  assert.equal(cto?.lastActivity, null);
});

test("live data overrides the roster's per-node detail when present", () => {
  const seats = buildSeats(graph, LIVE_RUNNING_JR);
  const forgeJr = seats.find((s) => s.id === "for-jr");
  assert.equal(forgeJr?.model, "big-pickle");
  assert.equal(forgeJr?.thinking, "max");
});

test("escalate and retire edges target pseudo-nodes, not seats", () => {
  const lanes = buildSwimlanes(graph);
  const escalate = lanes.find((l) => l.kind === "escalate");
  assert.equal(escalate?.edges[0]?.from, "<any-agent>");
  assert.equal(escalate?.edges[0]?.to, "user");
  // "user" is not a node, so the client must tolerate a missing seat.
  assert.ok(!graph.nodes.some((n) => n.id === "user"));
});

test("an edge with no destination does not break the parse", () => {
  // The contract ships one template edge (ceo, "dispatch <uuid>") with no `to`.
  // A strict schema would reject the whole graph over it.
  const template = graph.edges.filter((e) => e.to === undefined);
  assert.equal(template.length, 1);
});

test("a roster status never overrides live reality", () => {
  const seats = buildSeats(graph, LIVE);
  const globalMain = seats.find((s) => s.id === "global-main");
  // Protocol says status "running"; the live agent is idle. Live wins.
  assert.equal(globalMain?.status, "idle");
  assert.equal(globalMain?.occupied, true);
});

test("a seat whose occupant is gone reads VACANT, not occupied", () => {
  const seats = buildSeats(graph, LIVE);
  const forgeSr = seats.find((s) => s.id === "for-sr");
  // Protocol claims occupant 515bc4c3; that agent is not live any more.
  assert.equal(forgeSr?.occupied, false);
  assert.equal(forgeSr?.status, "vacant");
  assert.equal(forgeSr?.lastOccupant?.id, "515bc4c3");
});

test("a proposed seat keeps its proposed status even when unoccupied", () => {
  const seats = buildSeats(graph, LIVE);
  const plug = seats.find((s) => s.id === "plug-owner");
  assert.equal(plug?.status, "proposed");
  assert.equal(plug?.occupied, false);
});

test("a seat occupied live is filled from the live record, not the roster", () => {
  const seats = buildSeats(graph, LIVE_RUNNING_JR);
  const forgeJr = seats.find((s) => s.id === "for-jr");
  assert.equal(forgeJr?.occupied, true);
  assert.equal(forgeJr?.occupantTitle, "Forge Junior [lane]");
  assert.equal(forgeJr?.model, "big-pickle");
  assert.equal(forgeJr?.thinking, "max");
});

test("swimlanes group edges by type, in protocol order, dangling edges kept", () => {
  const lanes = buildSwimlanes(graph);
  const count = (kind: string) => lanes.find((l) => l.kind === kind)?.edges.length ?? 0;
  // Order is first appearance in the edge list, so the protocol drives it: the
  // very first edge (global-main -> ceo) is a guard, so guard leads.
  assert.deepEqual(lanes.map((l) => l.kind), ["guard", "dispatch", "proposed", "escalate", "retire"]);
  assert.equal(count("dispatch"), 10);
  assert.equal(count("guard"), 6);
  assert.equal(count("proposed"), 1);
  assert.equal(count("escalate"), 1);
  assert.equal(count("retire"), 1);
  // The template edge with no destination stays in its lane instead of vanishing.
  assert.ok(lanes.flatMap((l) => l.edges).some((e) => e.to === undefined));
});

test("a CLOSED agent listed by paseo ls does not still hold its seat", () => {
  // `paseo ls` keeps closed agents in its listing. Matching on id alone made a
  // seat report occupied:true with status "vacant" at the same time - the seat
  // looked held by an agent that finished days ago.
  const withClosed = [
    ...LIVE,
    { id: "4e5d9d60-0000-4000-8000-000000000000", shortId: "4e5d9d6", name: "Studio Senior [lane]", status: "closed" },
  ];
  const seats = buildSeats(graph, withClosed);
  const studioSr = seats.find((s) => s.id === "stu-sr");
  assert.equal(studioSr?.occupied, false);
  assert.equal(studioSr?.status, "vacant");
  assert.equal(studioSr?.lastOccupant?.id, "4e5d9d60-0000-4000-8000-000000000000");
  // The two can never disagree again.
  for (const seat of seats) {
    assert.notEqual(seat.occupied && seat.status === "vacant", true, `${seat.id} contradicted itself`);
  }
});

test("an idle match loses to a roster close record; running always holds", () => {
  // Forge Sr's roster entry closed Oct 8, but an idle daemon record with the
  // same id lingers. The curated close fact beats the ambiguous idle listing.
  const staleIdle = [
    ...LIVE,
    { id: "515bc4c3-0000-4000-8000-000000000000", shortId: "515bc4c", name: "Forge Senior [lane]", status: "idle" },
  ];
  const seats = buildSeats(graph, staleIdle);
  const forgeSr = seats.find((s) => s.id === "for-sr");
  assert.equal(forgeSr?.occupied, false);
  assert.equal(forgeSr?.status, "vacant");
  assert.equal(forgeSr?.lastOccupant?.id, "515bc4c3-0000-4000-8000-000000000000");
  // ...unless it is running right now: liveness beats paper.
  const running = [
    ...LIVE,
    { id: "515bc4c3-0000-4000-8000-000000000000", shortId: "515bc4c", name: "Forge Senior [lane]", status: "running" },
  ];
  const seats2 = buildSeats(graph, running);
  assert.equal(seats2.find((s) => s.id === "for-sr")?.occupied, true);
  assert.equal(seats2.find((s) => s.id === "for-sr")?.status, "running");
});

test("createdAgeHours parses every paseo ls shape", () => {
  assert.equal(createdAgeHours("just now"), 0);
  assert.equal(createdAgeHours("25 minutes ago"), 25 / 60);
  assert.equal(createdAgeHours("3 hours ago"), 3);
  assert.equal(createdAgeHours("1 days ago"), 24);
  assert.equal(createdAgeHours("2 weeks ago"), 336);
  assert.equal(createdAgeHours(null), null);
  assert.equal(createdAgeHours("sometime"), null);
});

test("an idle agent created after the close refills the seat", () => {
  // Same id as the closed record, but created after 2026-10-08: a new
  // generation, so it holds despite the close fact.
  const refilled = [
    ...LIVE,
    { id: "515bc4c3-0000-4000-8000-000000000000", shortId: "515bc4c", name: "Forge Senior [lane]", status: "idle", created: "2 hours ago" },
  ];
  const seats = buildSeats(graph, refilled);
  const forgeSr = seats.find((s) => s.id === "for-sr");
  assert.equal(forgeSr?.occupied, true);
  assert.equal(forgeSr?.status, "idle");
});

test("a refilled lane matches by title under a new id, not the roster id", () => {
  // The roster still names the Oct 8 holder, but a new generation works the
  // lane now. The seat follows the work, not the stale id.
  const refilled = [
    ...LIVE,
    { id: "7656a35c-0000-4000-8000-000000000000", shortId: "7656a35", name: "Forge Senior [lane]", status: "idle", created: "9 hours ago" },
  ];
  const seats = buildSeats(graph, refilled);
  const forgeSr = seats.find((s) => s.id === "for-sr");
  assert.equal(forgeSr?.occupied, true);
  assert.equal(forgeSr?.status, "idle");
  assert.equal(forgeSr?.occupantId, "7656a35");
  // ...and the new holder is not also floating.
  const floats = buildFloaters(graph, refilled);
  assert.ok(!floats.some((f) => f.shortId === "7656a35"));
});

test("an 8-char roster id resolves to a 7-char live short id", () => {
  // The regression that made every seat read VACANT: protocol records
  // `893a290b`, `paseo ls` reports `893a290`. Exact-string matching missed it.
  const seats = buildSeats(graph, LIVE_RUNNING_JR);
  assert.equal(seats.find((s) => s.id === "global-main")?.occupied, true);
  assert.equal(seats.find((s) => s.id === "for-jr")?.occupied, true);
});

test("floaters are live agents that no seat claims", () => {
  const floaters = buildFloaters(graph, LIVE);
  // 6873a2c runs, but no node names it as an occupant.
  assert.ok(floaters.some((f) => f.shortId === "6873a2c"));
  // 893a290 holds a seat, so it is not a floater.
  assert.ok(!floaters.some((f) => f.shortId === "893a290"));
});

test("a Junior with no Senior is flagged as a protocol violation", () => {
  const seats = buildSeats(graph, LIVE_RUNNING_JR);
  const flags = unpairedJuniors(seats);
  // Forge Jr runs while Forge Sr is closed -> violation.
  assert.ok(flags.some((f) => f.juniorId === "for-jr" && f.seniorId === "for-sr"));
  // Studio: both vacant -> not a violation, just empty.
  assert.ok(!flags.some((f) => f.juniorId === "stu-jr"));
});

test("a malformed protocol is rejected rather than half-rendered", () => {
  assert.equal(LaneGraphSchema.safeParse({ nodes: [], edges: [] }).success, false);
  assert.equal(LaneGraphSchema.safeParse({ nodes: [{ id: "x" }], edges: [], views: {} }).success, false);
});

test("an empty live roster leaves every seat honest and nothing crashes", () => {
  const seats = buildSeats(graph, []);
  assert.equal(seats.length, 19);
  assert.equal(seats.filter((s) => s.occupied).length, 0);
  assert.deepEqual(buildFloaters(graph, []), []);
});