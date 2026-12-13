import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InboxStore } from "./store.ts";
import { defaultDataDir } from "./store.ts";
import type { Item } from "../../shared/inbox-contracts.ts";

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "tw-inbox-"));
  return new InboxStore({ dir });
}

test("default data dir lives under the Taskwarrior plugin id", () => {
  assert.match(defaultDataDir(), /plugin-data.paseo-taskwarrior-dashboard$/);
});

test("starAgent is idempotent on repeat star", () => {
  const store = fresh();
  const snapshot = { title: "A", provider: "p", model: null, workspaceId: null, cwd: "/tmp", createdAt: null };
  const first = store.starAgent("agent-1", snapshot, null);
  const second = store.starAgent("agent-1", snapshot, null);
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(first.item.id, second.item.id);
  store.close();
});

test("empty note throws and janitor deletes empties", () => {
  const store = fresh();
  assert.throws(() => store.createNote({ kind: "note", title: "  ", body: " \n " }), /Empty notes/);
  const db = (store as any).db;
  const id = "00000000-0000-0000-0000-000000000000";
  db.prepare(
    "INSERT INTO items (id, kind, title, body, created_at, updated_at) VALUES (?, 'note', ' ', '  ', ?, ?)",
  ).run(id, new Date().toISOString(), new Date().toISOString());
  assert.equal(store.deleteEmptyNotes(), 1);
  assert.equal(store.get(id), null);
  store.close();
});

test("editing a note body to empty throws", () => {
  const store = fresh();
  const note = store.createNote({ kind: "note", body: "x" });
  assert.throws(() => store.updateNote(note.id, { kind: "note", body: "   " }), /Empty notes/);
  const titled = store.createNote({ kind: "note", title: "t", body: "x" });
  assert.throws(() => store.updateNote(titled.id, { kind: "note", title: "  ", body: "  " }), /Empty notes/);
  store.close();
});

test("pinned-first holds under name sort", () => {
  const store = fresh();
  const b = store.createNote({ kind: "note", title: "bbb", body: "x" });
  const a = store.createNote({ kind: "note", title: "aaa", body: "x" });
  void b;
  store.update(a.id, { pinned: true });
  const listed = store.list({ sort: "name" });
  assert.equal(listed[0].id, a.id);
  store.close();
});

test("workspace tag without project throws", () => {
  const store = fresh();
  assert.throws(
    () => store.createNote({ kind: "note", body: "x", workspace: { id: "w", label: "W" } }),
    /workspace tag needs its project/i,
  );
  store.close();
});

test("scratch promotes to note, agent lookup round-trips", () => {
  const store = fresh();
  const s = store.createNote({ kind: "scratch", body: "tmp" });
  const promoted = store.update(s.id, { kind: "note" });
  assert.equal(promoted.kind, "note");
  const snapshot = { title: "A", provider: "p", model: null, workspaceId: null, cwd: "/tmp", createdAt: null };
  const { item } = store.starAgent("agent-9", snapshot, { key: "remote:h/o/r", label: "r" });
  assert.equal(store.findByAgent("agent-9")?.id, item.id);
  assert.equal(store.projects()[0].key, "remote:h/o/r");
  store.close();
});

test("list honours limit/offset newest-first with pinned first", () => {
  const store = fresh();
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    ids.push(store.createNote({ kind: "note", title: `n${i}`, body: "x" }).id);
  }
  // Pin the oldest; it must lead every page-one listing. Distinct updated_at
  // values keep the newest-first order deterministic (ms ties otherwise).
  const db = (store as any).db;
  ids.forEach((id, i) => {
    db.prepare("UPDATE items SET updated_at = ? WHERE id = ?").run(`2026-01-0${i + 1}T00:00:00.000Z`, id);
  });
  store.update(ids[0], { pinned: true });
  const page1 = store.list({ limit: 2 });
  assert.equal(page1.length, 2);
  assert.equal(page1[0].id, ids[0]);
  assert.equal(page1[1].id, ids[4]);
  const page2 = store.list({ limit: 2, offset: 2 });
  assert.deepEqual(
    page2.map((item) => item.id),
    [ids[3], ids[2]],
  );
  // Unlimited behaviour unchanged.
  assert.equal(store.list({}).length, 5);
  assert.throws(() => store.list({ limit: 0 }), /positive int/);
  assert.throws(() => store.list({ offset: 2 }), /requires limit/);
  store.close();
});

test("corrupt agent_snapshot degrades to null, siblings survive", () => {
  const dir = mkdtempSync(join(tmpdir(), "tw-inbox-corrupt-"));
  const seed = new InboxStore({ dir });
  const db = (seed as any).db;
  const now = new Date().toISOString();
  const healthySnap = JSON.stringify({
    title: "match-me",
    provider: "p",
    model: null,
    workspaceId: null,
    cwd: "/tmp",
    createdAt: null,
  });
  db.prepare(
    "INSERT INTO items (id, kind, title, body, agent_id, agent_snapshot, created_at, updated_at) VALUES (?, 'agent', ?, '', ?, ?, ?, ?)",
  ).run("id-healthy", "match-me", "agent-healthy", healthySnap, now, now);
  db.prepare(
    "INSERT INTO items (id, kind, title, body, agent_id, agent_snapshot, created_at, updated_at) VALUES (?, 'agent', ?, '', ?, ?, ?, ?)",
  ).run("id-corrupt", "corrupt", "agent-corrupt", '{"title":', now, now);
  db.prepare(
    "INSERT INTO items (id, kind, title, body, created_at, updated_at) VALUES (?, 'note', ?, ?, ?, ?)",
  ).run("id-note", "plain note", "body", now, now);
  seed.close();

  const store = new InboxStore({ dir });
  const listed = store.list({});
  assert.equal(listed.length, 3);
  assert.equal(listed.find((item) => item.id === "id-corrupt")?.agentSnapshot, null);
  assert.equal(listed.find((item) => item.id === "id-healthy")?.agentSnapshot?.title, "match-me");

  const searched = store.list({ query: "match" });
  assert.ok(searched.some((item) => item.id === "id-healthy"));
  assert.ok(store.list({ query: "plain" }).some((item) => item.id === "id-note"));

  assert.doesNotThrow(() => store.refreshAgentTitles(new Map([["agent-corrupt", "New"]])));
  store.close();
});

test("degraded inboxOf falls back to the workspace's last known project", () => {
  const store = fresh();
  const project = (key: string) => ({ key, label: key.toUpperCase() });

  // Tagged with the workspace: this item carries the workspace -> project mapping itself.
  store.createNote({
    kind: "note",
    title: "tagged",
    body: "tagged",
    project: project("p1"),
    workspace: { id: "ws-1", label: "Workspace One" },
  });
  // Project-only notes. The first belongs in ws-1's Inbox, the second does not.
  store.createNote({ kind: "note", title: "same-project", body: "b", project: project("p1") });
  store.createNote({ kind: "note", title: "other-project", body: "b", project: project("p2") });

  const titles = (items: Item[]) => items.map((item) => item.title).sort();
  const healthy = titles(store.list({ inboxOf: { workspaceId: "ws-1", projectKey: "p1" } }));
  const degraded = titles(store.list({ inboxOf: { workspaceId: "ws-1", projectKey: null } }));

  assert.deepEqual(healthy, ["same-project", "tagged"]);
  // A failed host read leaves the project key unknown. It must not narrow the Inbox.
  assert.deepEqual(degraded, healthy);
  assert.ok(!degraded.includes("other-project"));
  store.close();
});
