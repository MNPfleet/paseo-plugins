import test from "node:test";
import assert from "node:assert/strict";
import {
  PROTOCOL_DEPARTMENTS,
  PROTOCOL_GROUPS,
  PROTOCOL_OTHER,
  PROTOCOL_ORDER,
  stripLaneTag,
  protocolGroupForName,
  protocolGroupForTitle,
  protocolSortKey,
  resolveProtocolGroup,
  isDepartment,
} from "../shared/agent-protocol";

test("PROTOCOL_DEPARTMENTS has exactly six departments in SSOT order", () => {
  assert.deepEqual([...PROTOCOL_DEPARTMENTS], [
    "insight",
    "forge",
    "studio",
    "atelier",
    "growth",
    "investment",
  ]);
});

test("PROTOCOL_GROUPS has eight non-department groups", () => {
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

test("PROTOCOL_ORDER is departments then groups then other", () => {
  assert.equal(PROTOCOL_ORDER[0], "insight");
  assert.equal(PROTOCOL_ORDER[5], "investment");
  assert.equal(PROTOCOL_ORDER[6], "Global Main");
  assert.equal(PROTOCOL_ORDER[13], "Quality Global");
  assert.equal(PROTOCOL_ORDER[14], "other");
  assert.equal(PROTOCOL_ORDER.length, 15);
});

test("stripLaneTag removes trailing parenthesized lane tag", () => {
  assert.equal(stripLaneTag("CEO (command)"), "CEO");
  assert.equal(stripLaneTag("Security (command)"), "Security");
  assert.equal(stripLaneTag("Quality Project (gates)"), "Quality Project");
  assert.equal(stripLaneTag("Forge Senior"), "Forge Senior");
  assert.equal(stripLaneTag("no tag here"), "no tag here");
  assert.equal(stripLaneTag(""), "");
  assert.equal(stripLaneTag("  spaced  (tag)  "), "spaced");
});

test("protocolGroupForName resolves SSOT names case-insensitively", () => {
  assert.equal(protocolGroupForName("forge"), "forge");
  assert.equal(protocolGroupForName("FORGE"), "forge");
  assert.equal(protocolGroupForName("Forge"), "forge");
  assert.equal(protocolGroupForName("Global Main"), "Global Main");
  assert.equal(protocolGroupForName("GLOBAL MAIN"), "Global Main");
  assert.equal(protocolGroupForName("unknown-agent"), PROTOCOL_OTHER);
  assert.equal(protocolGroupForName(null), PROTOCOL_OTHER);
  assert.equal(protocolGroupForName(""), PROTOCOL_OTHER);
  assert.equal(protocolGroupForName("   "), PROTOCOL_OTHER);
});

test("protocolGroupForName strips lane tag before matching", () => {
  assert.equal(protocolGroupForName("CEO (command)"), "CEO");
  assert.equal(protocolGroupForName("Security (command)"), "Security");
});

test("protocolGroupForTitle matches department word as whole token", () => {
  assert.equal(protocolGroupForTitle("Forge Senior S3 guard"), "forge");
  assert.equal(protocolGroupForTitle("Insight T2 switch mechanism"), "insight");
  assert.equal(protocolGroupForTitle("Studio lead"), "studio");
  assert.equal(protocolGroupForTitle("Atelier designer"), "atelier");
  assert.equal(protocolGroupForTitle("Growth hacker"), "growth");
  assert.equal(protocolGroupForTitle("Investment analyst"), "investment");
});

test("protocolGroupForTitle does not match level words as departments", () => {
  assert.equal(protocolGroupForTitle("Forge Junior S3 regen"), "forge");
  assert.equal(protocolGroupForTitle("Senior Engineer"), PROTOCOL_OTHER);
  assert.equal(protocolGroupForTitle("Junior Developer"), PROTOCOL_OTHER);
  assert.equal(protocolGroupForTitle("Reforge the pipeline"), PROTOCOL_OTHER);
});

test("protocolGroupForTitle falls back to other for non-department titles", () => {
  assert.equal(protocolGroupForTitle("CEO"), PROTOCOL_OTHER);
  assert.equal(protocolGroupForTitle("Security Officer"), PROTOCOL_OTHER);
  assert.equal(protocolGroupForTitle(""), PROTOCOL_OTHER);
  assert.equal(protocolGroupForTitle(null), PROTOCOL_OTHER);
});

test("resolveProtocolGroup prefers name match, falls back to title", () => {
  // Name matches department
  assert.equal(resolveProtocolGroup("forge", "anything"), "forge");
  // Name doesn't match, title does
  assert.equal(resolveProtocolGroup("random-name", "Forge Senior"), "forge");
  // Neither matches
  assert.equal(resolveProtocolGroup("random-name", "Random Title"), PROTOCOL_OTHER);
  // Null name, title matches
  assert.equal(resolveProtocolGroup(null, "Insight Lead"), "insight");
});

test("isDepartment returns true only for six departments", () => {
  for (const d of ["insight", "forge", "studio", "atelier", "growth", "investment"]) {
    assert.equal(isDepartment(d), true);
  }
  assert.equal(isDepartment("Global Main"), false);
  assert.equal(isDepartment("CEO"), false);
  assert.equal(isDepartment("other"), false);
  assert.equal(isDepartment("unknown"), false);
});

test("protocolSortKey orders departments before groups before other", () => {
  assert.ok(protocolSortKey("insight") < protocolSortKey("forge"));
  assert.ok(protocolSortKey("investment") < protocolSortKey("Global Main"));
  assert.ok(protocolSortKey("Quality Global") < protocolSortKey("other"));
  assert.ok(protocolSortKey("unknown-bucket") > protocolSortKey("other"));
});
