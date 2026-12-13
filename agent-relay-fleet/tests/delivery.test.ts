import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildDeliveryPrompt,
  extractLogItems,
  hasDeliveryAck,
  isAgentNotFound,
  parseAgentList,
  parseDaemonVersion,
  parseErrorEnvelope,
  parseInspectAgent,
  parseJsonValue,
  parseSendResponse,
} from "../server/delivery";
import { expectArfErrorSync } from "./helpers/assert";

const MARKER = "arf_0123456789ab";

test("parseJsonValue accepts a whole document or the last JSON line", () => {
  assert.deepEqual(parseJsonValue('{"a":1}'), { a: 1 });
  assert.deepEqual(parseJsonValue('log line\n{"a":2}\n'), { a: 2 });
  assert.equal(parseJsonValue("not json"), null);
  assert.equal(parseJsonValue(""), null);
});

test("parseSendResponse reads accepted and messageId", () => {
  assert.deepEqual(parseSendResponse('{"accepted":true,"messageId":"m1"}'), {
    accepted: true,
    messageId: "m1",
  });
  assert.deepEqual(parseSendResponse('{"data":{"accepted":true}}'), { accepted: true });
});

test("parseSendResponse rejects a non-accepted response", () => {
  expectArfErrorSync(
    () => parseSendResponse('{"accepted":false,"error":"agent busy"}'),
    "DELIVERY_REJECTED",
  );
  expectArfErrorSync(() => parseSendResponse('{"ok":true}'), "DELIVERY_REJECTED");
});

test("parseErrorEnvelope reads nested and top-level errors", () => {
  assert.deepEqual(parseErrorEnvelope('{"error":{"code":"AGENT_NOT_FOUND","message":"gone"}}'), {
    code: "AGENT_NOT_FOUND",
    message: "gone",
  });
  assert.deepEqual(parseErrorEnvelope('{"code":"E_BAD","message":"bad"}'), {
    code: "E_BAD",
    message: "bad",
  });
});

test("isAgentNotFound detects the CLI error envelope and text", () => {
  assert.equal(isAgentNotFound('{"error":{"code":"AGENT_NOT_FOUND"}}'), true);
  assert.equal(isAgentNotFound("Error: agent not found"), true);
  assert.equal(isAgentNotFound('{"error":{"code":"OTHER"}}'), false);
});

test("extractLogItems reads array and wrapped log payloads", () => {
  const items = extractLogItems(
    JSON.stringify({
      agentId: "a",
      items: [
        { type: "assistant_message", text: "hello" },
        { type: "reasoning", text: "thinking" },
        { nonsense: true },
      ],
    }),
  );
  assert.equal(items.length, 2);
  assert.equal(items[0]?.type, "assistant_message");
  assert.equal(items[0]?.text, "hello");
  assert.equal(extractLogItems(JSON.stringify([{ type: "tool_call" }])).length, 1);
});

test("hasDeliveryAck requires an assistant message containing the marker", () => {
  const prompt = buildDeliveryPrompt("Do the work", MARKER);
  assert.ok(prompt.includes("ARF-ACK arf_0123456789ab"));
  assert.equal(
    hasDeliveryAck([{ type: "assistant_message", text: `ARF-ACK ${MARKER}` }], MARKER),
    true,
  );
  assert.equal(
    hasDeliveryAck([{ type: "reasoning", text: `ARF-ACK ${MARKER}` }], MARKER),
    false,
  );
  assert.equal(
    hasDeliveryAck([{ type: "assistant_message", text: "no marker here" }], MARKER),
    false,
  );
  assert.equal(
    hasDeliveryAck([{ type: "assistant_message", text: `ARF-ACK ${MARKER}` }], "arf_ffffffffffff"),
    false,
  );
});

test("parseInspectAgent handles PascalCase payloads", () => {
  const agent = parseInspectAgent(
    JSON.stringify({
      Id: "11111111-1111-4111-8111-111111111111",
      Name: "Ellis",
      Status: "RUNNING",
      Provider: "codex",
      Archived: false,
    }),
  );
  assert.deepEqual(agent, {
    agentId: "11111111-1111-4111-8111-111111111111",
    name: "Ellis",
    status: "running",
    provider: "codex",
    archived: false,
  });
});

test("parseInspectAgent treats archivedAt as archived", () => {
  const agent = parseInspectAgent(
    JSON.stringify({
      Id: "11111111-1111-4111-8111-111111111111",
      ArchivedAt: "2026-01-01T00:00:00Z",
    }),
  );
  assert.equal(agent?.archived, true);
});

test("parseAgentList reads a bare array and an agents wrapper", () => {
  const raw = JSON.stringify([
    {
      id: "11111111-1111-4111-8111-111111111111",
      shortId: "11111111",
      name: "Ellis",
      status: "idle",
      provider: "codex",
      labels: ["ceo"],
      archivedAt: null,
    },
  ]);
  const agents = parseAgentList(raw);
  assert.equal(agents.length, 1);
  assert.equal(agents[0]?.name, "Ellis");
  assert.equal(agents[0]?.status, "idle");
  assert.deepEqual(agents[0]?.labels, ["ceo"]);
  assert.equal(parseAgentList(JSON.stringify({ agents })).length, 1);
});

test("parseDaemonVersion reads top-level and nested payloads", () => {
  assert.equal(parseDaemonVersion('{"daemonVersion":"0.20.0"}'), "0.20.0");
  assert.equal(parseDaemonVersion('{"data":{"daemonVersion":"0.19.1"}}'), "0.19.1");
  assert.equal(parseDaemonVersion("{}"), null);
});
