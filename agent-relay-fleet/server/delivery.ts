import type { AgentSummary } from "../shared/schema";
import { normalizeRuntimeStatus, UuidSchema } from "../shared/schema";
import { ArfError, sanitizeText } from "./errors";

export interface LogItem {
  type: string;
  text?: string;
  [key: string]: unknown;
}

export interface SendResponse {
  accepted: true;
  messageId?: string;
  deliveryStatus?: string;
}

export interface InspectAgent {
  agentId: string;
  name?: string;
  status: ReturnType<typeof normalizeRuntimeStatus>;
  provider?: string;
  archived: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function getCaseInsensitive(record: Record<string, unknown>, names: readonly string[]): unknown {
  const keys = Object.keys(record);
  for (const name of names) {
    const key = keys.find((candidate) => candidate.toLowerCase() === name.toLowerCase());
    if (key !== undefined) return record[key];
  }
  return undefined;
}

/** Parse a whole JSON document, or the last valid JSON line in a stream. */
export function parseJsonValue(raw: string): unknown {
  const text = raw.trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      try {
        return JSON.parse(lines[index] ?? "");
      } catch {
        // Keep looking for the last complete JSON line.
      }
    }
    return null;
  }
}

function candidateRecords(raw: string): Record<string, unknown>[] {
  const root = parseJsonValue(raw);
  const records: Record<string, unknown>[] = [];
  const rootRecord = asRecord(root);
  if (rootRecord) {
    records.push(rootRecord);
    for (const key of ["data", "result", "response", "agent"]) {
      const nested = asRecord(rootRecord[key]);
      if (nested) records.push(nested);
    }
  }
  return records;
}

export function parseErrorEnvelope(raw: string): { code: string; message: string } | null {
  for (const record of candidateRecords(raw)) {
    const error = asRecord(record.error);
    const source = error ?? record;
    const code = getCaseInsensitive(source, ["code", "errorCode"]);
    const message = getCaseInsensitive(source, ["message", "error"]);
    if (typeof code === "string" || typeof message === "string") {
      return {
        code: typeof code === "string" ? code : "UNKNOWN",
        message: sanitizeText(typeof message === "string" ? message : "Paseo CLI error"),
      };
    }
  }
  return null;
}

export function isAgentNotFound(raw: string): boolean {
  const parsed = parseErrorEnvelope(raw);
  if (parsed?.code.toUpperCase() === "AGENT_NOT_FOUND") return true;
  return /agent\s+not\s+found/i.test(raw) || /unknown\s+agent/i.test(raw);
}

export function parseSendResponse(raw: string): SendResponse {
  for (const record of candidateRecords(raw)) {
    const accepted = getCaseInsensitive(record, ["accepted"]);
    if (typeof accepted !== "boolean") continue;
    const messageId = getCaseInsensitive(record, ["messageId", "messageID"]);
    const deliveryStatus = getCaseInsensitive(record, ["deliveryStatus", "status"]);
    if (!accepted) {
      const error = getCaseInsensitive(record, ["error"]);
      throw new ArfError(
        "DELIVERY_REJECTED",
        sanitizeText(typeof error === "string" && error ? error : "Paseo did not accept the message"),
      );
    }
    return {
      accepted: true,
      ...(typeof messageId === "string" ? { messageId } : {}),
      ...(typeof deliveryStatus === "string" ? { deliveryStatus } : {}),
    };
  }
  throw new ArfError("DELIVERY_REJECTED", "paseo send did not report an accepted message");
}

export function extractLogItems(raw: string): LogItem[] {
  const root = parseJsonValue(raw);
  const rootRecord = asRecord(root);
  const source = Array.isArray(root)
    ? root
    : rootRecord && Array.isArray(rootRecord.items)
      ? rootRecord.items
      : rootRecord && asRecord(rootRecord.data) && Array.isArray(asRecord(rootRecord.data)?.items)
        ? (asRecord(rootRecord.data)?.items as unknown[])
        : [];
  const items: LogItem[] = [];
  for (const entry of source) {
    const record = asRecord(entry);
    if (!record) continue;
    const type = getCaseInsensitive(record, ["type", "kind"]);
    if (typeof type !== "string") continue;
    const text = getCaseInsensitive(record, ["text", "message"]);
    items.push({
      ...record,
      type,
      ...(typeof text === "string" ? { text } : {}),
    });
  }
  return items;
}

/** Only assistant messages count as an acknowledgement; reasoning may quote the prompt. */
export function hasDeliveryAck(items: readonly LogItem[], marker: string): boolean {
  return items.some((item) => {
    if (item.type !== "assistant_message" && item.type !== "assistant") return false;
    if (typeof item.text !== "string") return false;
    return item.text.includes("ARF-ACK") && item.text.includes(marker);
  });
}

export function buildDeliveryPrompt(message: string, marker: string): string {
  return `${message}\n\n---\nDelivery receipt requested by Agent Relay Fleet. Begin your next response with exactly this line:\nARF-ACK ${marker}\nDo not use this marker for any other purpose.`;
}

export function parseInspectAgent(raw: string): InspectAgent | null {
  const records = candidateRecords(raw);
  for (const record of records) {
    const id = getCaseInsensitive(record, ["id", "agentId"]);
    const parsedId = UuidSchema.safeParse(id);
    if (!parsedId.success) continue;
    const name = getCaseInsensitive(record, ["name"]);
    const status = getCaseInsensitive(record, ["status"]);
    const provider = getCaseInsensitive(record, ["provider"]);
    const archived = getCaseInsensitive(record, ["archived"]);
    const archivedAt = getCaseInsensitive(record, ["archivedAt"]);
    return {
      agentId: parsedId.data,
      ...(typeof name === "string" ? { name } : {}),
      status: normalizeRuntimeStatus(status),
      ...(typeof provider === "string" ? { provider } : {}),
      archived: archived === true || (typeof archivedAt === "string" && archivedAt.length > 0),
    };
  }
  return null;
}

export function parseAgentList(raw: string): AgentSummary[] {
  const root = parseJsonValue(raw);
  const rootRecord = asRecord(root);
  const source = Array.isArray(root)
    ? root
    : rootRecord && Array.isArray(rootRecord.agents)
      ? rootRecord.agents
      : rootRecord && asRecord(rootRecord.data) && Array.isArray(asRecord(rootRecord.data)?.agents)
        ? (asRecord(rootRecord.data)?.agents as unknown[])
        : rootRecord && Array.isArray(rootRecord.items)
          ? rootRecord.items
          : [];
  const agents: AgentSummary[] = [];
  for (const entry of source) {
    const record = asRecord(entry);
    if (!record) continue;
    const id = UuidSchema.safeParse(getCaseInsensitive(record, ["id", "agentId"]));
    if (!id.success) continue;
    const name = getCaseInsensitive(record, ["name"]);
    const shortId = getCaseInsensitive(record, ["shortId"]);
    const status = getCaseInsensitive(record, ["status"]);
    const provider = getCaseInsensitive(record, ["provider"]);
    const cwd = getCaseInsensitive(record, ["cwd"]);
    const workspaceId = getCaseInsensitive(record, ["workspaceId"]);
    const labels = getCaseInsensitive(record, ["labels"]);
    const archivedAt = getCaseInsensitive(record, ["archivedAt"]);
    const archived = getCaseInsensitive(record, ["archived"]);
    agents.push({
      agentId: id.data,
      shortId: typeof shortId === "string" ? shortId : null,
      name: typeof name === "string" ? name : null,
      status: normalizeRuntimeStatus(status),
      provider: typeof provider === "string" ? provider : null,
      cwd: typeof cwd === "string" ? cwd : null,
      labels: Array.isArray(labels)
        ? labels.filter((label): label is string => typeof label === "string").slice(0, 100)
        : [],
      workspaceId: typeof workspaceId === "string" ? workspaceId : null,
      archived: archived === true || (typeof archivedAt === "string" && archivedAt.length > 0),
    });
  }
  return agents;
}

export function parseDaemonVersion(raw: string): string | null {
  const root = parseJsonValue(raw);
  const records = candidateRecords(raw);
  for (const record of records) {
    const version = getCaseInsensitive(record, ["daemonVersion", "version"]);
    if (typeof version === "string" && version.trim()) return version.trim();
  }
  const rootRecord = asRecord(root);
  if (rootRecord) {
    const nested = asRecord(rootRecord.data);
    const version = nested ? getCaseInsensitive(nested, ["daemonVersion", "version"]) : undefined;
    if (typeof version === "string" && version.trim()) return version.trim();
  }
  return null;
}
