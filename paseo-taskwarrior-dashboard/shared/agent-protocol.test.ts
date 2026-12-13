import test from "node:test";
import assert from "node:assert/strict";
import {
  PROTOCOL_DEPARTMENTS,
  PROTOCOL_GROUPS,
  PROTOCOL_OTHER,
  protocolGroupForName,
  protocolGroupForTitle,
  stripLaneTag,
  protocolSortKey,
} from "./agent-protocol.ts";

test("the SSOT defines exactly six departments", () => {
  assert.equal(PROTOCOL_DEPARTMENTS.length, 6);
  assert.deepEqual([...PROTOCOL_DEPARTMENTS], ["insight", "forge", "studio", "atelier", "growth", "investment"]);
});

test("the SSOT agents carry these non-department groups", () => {
  assert.deepEqual([...PROTOCOL_GROUPS], [
    "Global Main",
    "CEO",
    "CTO",
    "Security",
    "Librarian",
    "Project Coordinator",
    "Quality Project",
    "Quality Global",
  ]);
});

test("department names resolve case-insensitively", () => {
  assert.equal(protocolGroupForName("Forge Senior"), PROTOCOL_OTHER);
  assert.equal(protocolGroupForName("forge"), "forge");
  assert.equal(protocolGroupForName("FORGE"), "forge");
});

test("a department agent name matches its department by its dept word", () => {
  assert.equal(protocolGroupForTitle("Forge Senior S3 guard"), "forge");
  assert.equal(protocolGroupForTitle("Insight T2 switch mechanism"), "insight");
  assert.equal(protocolGroupForTitle("Quality Global S4 gate"), PROTOCOL_OTHER);
});

test("level words are grades, not departments", () => {
  // Eight live agents carry Senior/Junior. Matching on those would wrongly create
  // a department that does not exist in the hierarchy.
  assert.equal(protocolGroupForTitle("Forge Junior S3 regen"), "forge");
  assert.equal(protocolGroupForTitle("Atelier Senior"), "atelier");
});

test("a trailing lane tag is stripped before the name join", () => {
  // Live titles carry a lane suffix the SSOT does not store: "CEO (command)"
  // must still resolve to the CEO group.
  assert.equal(protocolGroupForName("CEO (command)"), "CEO");
  assert.equal(protocolGroupForName("Security (command)"), "Security");
  assert.equal(stripLaneTag("Quality Project (gates)"), "Quality Project");
  assert.equal(stripLaneTag("Forge Senior"), "Forge Senior");
  assert.equal(stripLaneTag("no tag here"), "no tag here");
});

test("non-department SSOT names resolve to their group", () => {
  assert.equal(protocolGroupForName("Global Main"), "Global Main");
  assert.equal(protocolGroupForName("CEO"), "CEO");
  assert.equal(protocolGroupForName("Project Coordinator"), "Project Coordinator");
  assert.equal(protocolGroupForName("Quality Global"), "Quality Global");
});

test("ephemeral agents fall through to other, which is expected to stay populated", () => {
  assert.equal(protocolGroupForName("Ellis successor"), PROTOCOL_OTHER);
  assert.equal(protocolGroupForName("Librarian board prompt-renew"), PROTOCOL_OTHER);
  assert.equal(protocolGroupForTitle("can you restart the latest confirm version"), PROTOCOL_OTHER);
});

test("empty and null names never throw and never match a real group", () => {
  assert.equal(protocolGroupForName(null), PROTOCOL_OTHER);
  assert.equal(protocolGroupForName(""), PROTOCOL_OTHER);
  assert.equal(protocolGroupForName("   "), PROTOCOL_OTHER);
  assert.equal(protocolGroupForTitle(null), PROTOCOL_OTHER);
});

test("department words match only as whole tokens", () => {
  // "striking" must not match "forge"-like substrings, and a bare word test is used
  // deliberately rather than includes().
  assert.equal(protocolGroupForTitle("Reforge the pipeline"), PROTOCOL_OTHER);
});

test("sort key orders departments before groups before other", () => {
  assert.ok(protocolSortKey("insight") < protocolSortKey("Global Main"));
  assert.ok(protocolSortKey("Global Main") < protocolSortKey(PROTOCOL_OTHER));
});

test("an unknown bucket sorts last, after the declared groups", () => {
  assert.ok(protocolSortKey("unknown-bucket") > protocolSortKey(PROTOCOL_OTHER));
});