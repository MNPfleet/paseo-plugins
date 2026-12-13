import { randomUUID } from "node:crypto";
import type { Seat } from "../../shared/schema";

export function sampleSeat(overrides: Partial<Seat> = {}): Seat {
  const now = new Date().toISOString();
  return {
    seatId: randomUUID(),
    label: "Ellis",
    normalizedLabel: "ellis",
    role: "ceo",
    protocol: "ceo",
    host: "local",
    agentId: randomUUID(),
    lifecycle: "active",
    runtimeStatus: "running",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}
