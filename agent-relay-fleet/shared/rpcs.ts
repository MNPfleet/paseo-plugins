import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { envelopeSchema } from "./errors";
import {
  AgentSummarySchema,
  HostEntrySchema,
  HostSchema,
  RelayResultSchema,
  RuntimeInfoSchema,
  SeatLabelSchema,
  SeatSchema,
  UuidSchema,
} from "./schema";

const EmptyInput = z.object({});

const IdempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(200)
  .regex(/^[A-Za-z0-9._:-]+$/, "idempotencyKey contains unsupported characters");

const MessageSchema = z.string().min(1).max(50_000);
const UrgentReasonSchema = z.string().trim().max(500);

export const SeatCountsSchema = z.object({
  total: z.number().int().min(0),
  active: z.number().int().min(0),
  paused: z.number().int().min(0),
  retired: z.number().int().min(0),
  ceo: z.number().int().min(0),
  relay: z.number().int().min(0),
});

export type SeatCounts = z.infer<typeof SeatCountsSchema>;

export const FleetSnapshotSchema = z.object({
  seats: z.array(SeatSchema),
  counts: SeatCountsSchema,
  hosts: z.array(HostEntrySchema),
  dataDir: z.string().min(1),
  generatedAt: z.string().min(1),
});

export type FleetSnapshot = z.infer<typeof FleetSnapshotSchema>;

export const RuntimeInfoOutput = envelopeSchema(RuntimeInfoSchema);

export const SnapshotOutput = envelopeSchema(FleetSnapshotSchema);

export const SeatRegisterInput = z.object({
  label: SeatLabelSchema,
  role: z.enum(["ceo", "relay"]),
  host: HostSchema.default("local"),
  agentId: UuidSchema,
  notes: z.string().max(1000).optional(),
  replacesSeatId: UuidSchema.optional(),
});

export const SeatRegisterOutput = envelopeSchema(z.object({ seat: SeatSchema }));

export const SeatVerifyInput = z.object({ seatId: UuidSchema });

export const SeatVerifyOutput = envelopeSchema(
  z.object({
    seat: SeatSchema,
    found: z.boolean(),
    archived: z.boolean(),
    checkedAt: z.string().min(1),
  }),
);

export const SeatUpdateInput = z.object({
  seatId: UuidSchema,
  label: SeatLabelSchema.optional(),
  role: z.enum(["ceo", "relay"]).optional(),
  lifecycle: z.enum(["active", "paused"]).optional(),
  notes: z.string().max(1000).optional(),
});

export const SeatUpdateOutput = envelopeSchema(z.object({ seat: SeatSchema }));

export const SeatRetireInput = z.object({
  seatId: UuidSchema,
  reason: z.string().trim().max(500).optional(),
});

export const SeatRetireOutput = envelopeSchema(z.object({ seat: SeatSchema }));

export const SeatRemoveInput = z.object({
  seatId: UuidSchema,
  confirm: z.literal(true),
});

export const SeatRemoveOutput = envelopeSchema(
  z.object({ seatId: UuidSchema, removed: z.literal(true) }),
);

export const HostListInput = EmptyInput;
export const HostListOutput = envelopeSchema(z.object({ hosts: z.array(HostEntrySchema) }));

export const HostApproveInput = z.object({ host: HostSchema });
export const HostApproveOutput = envelopeSchema(z.object({ hosts: z.array(HostEntrySchema) }));

export const HostRevokeInput = z.object({ host: HostSchema });
export const HostRevokeOutput = envelopeSchema(z.object({ hosts: z.array(HostEntrySchema) }));

const SendFields = {
  message: MessageSchema,
  idempotencyKey: IdempotencyKeySchema,
  behavior: z.enum(["queue", "steer", "interrupt"]).default("queue"),
  urgent: z.boolean().default(false),
  urgentReason: UrgentReasonSchema.optional(),
  strictAck: z.boolean().optional(),
};

export const RelaySendInput = z.object({
  seatId: UuidSchema,
  ...SendFields,
});

export const RelaySendOutput = envelopeSchema(RelayResultSchema);

export const LaneDispatchInput = z.object({
  seatId: UuidSchema.optional(),
  ...SendFields,
});

export const LaneDispatchOutput = envelopeSchema(RelayResultSchema);

export const AgentsScanInput = z.object({ host: HostSchema.default("local") });

export const AgentsScanOutput = envelopeSchema(
  z.object({
    host: HostSchema,
    agents: z.array(AgentSummarySchema),
    registeredAgentIds: z.array(UuidSchema),
    scannedAt: z.string().min(1),
  }),
);

export const DataPurgeInput = z.object({ confirm: z.literal("PURGE") });

export const DataPurgeOutput = envelopeSchema(
  z.object({
    dataDir: z.string().min(1),
    removed: z.array(z.string()),
    kept: z.array(z.string()),
    purgedAt: z.string().min(1),
  }),
);

export const HealthInput = z.object({ probeCli: z.boolean().default(false) });

export const HealthOutput = envelopeSchema(
  z.object({
    status: z.enum(["ok", "degraded"]),
    now: z.string().min(1),
    dataDir: z.string().min(1),
    settingsValid: z.boolean(),
    registryReadable: z.boolean(),
    registryErrorCode: z.string().nullable(),
    seats: SeatCountsSchema,
    receipts: z.number().int().min(0),
    hosts: z.array(HostEntrySchema),
    telemetryEnabled: z.boolean(),
    version: RuntimeInfoSchema.nullable(),
    versionError: z.string().nullable(),
  }),
);

export const arfRpc = {
  runtimeInfo: defineRpc({
    name: "arf.runtime.info",
    input: z.object({ host: HostSchema.default("local") }),
    output: RuntimeInfoOutput,
  }),
  snapshot: defineRpc({
    name: "arf.fleet.snapshot",
    input: EmptyInput,
    output: SnapshotOutput,
  }),
  seatRegister: defineRpc({
    name: "arf.seat.register",
    input: SeatRegisterInput,
    output: SeatRegisterOutput,
  }),
  seatVerify: defineRpc({
    name: "arf.seat.verify",
    input: SeatVerifyInput,
    output: SeatVerifyOutput,
  }),
  seatUpdate: defineRpc({
    name: "arf.seat.update",
    input: SeatUpdateInput,
    output: SeatUpdateOutput,
  }),
  seatRetire: defineRpc({
    name: "arf.seat.retire",
    input: SeatRetireInput,
    output: SeatRetireOutput,
  }),
  seatRemove: defineRpc({
    name: "arf.seat.remove",
    input: SeatRemoveInput,
    output: SeatRemoveOutput,
  }),
  hostList: defineRpc({
    name: "arf.host.list",
    input: HostListInput,
    output: HostListOutput,
  }),
  hostApprove: defineRpc({
    name: "arf.host.approve",
    input: HostApproveInput,
    output: HostApproveOutput,
  }),
  hostRevoke: defineRpc({
    name: "arf.host.revoke",
    input: HostRevokeInput,
    output: HostRevokeOutput,
  }),
  relaySend: defineRpc({
    name: "arf.relay.send",
    input: RelaySendInput,
    output: RelaySendOutput,
  }),
  laneDispatch: defineRpc({
    name: "arf.lane.dispatch",
    input: LaneDispatchInput,
    output: LaneDispatchOutput,
  }),
  agentsScan: defineRpc({
    name: "arf.agents.scan",
    input: AgentsScanInput,
    output: AgentsScanOutput,
  }),
  dataPurge: defineRpc({
    name: "arf.data.purge",
    input: DataPurgeInput,
    output: DataPurgeOutput,
  }),
  health: defineRpc({
    name: "arf.health",
    input: HealthInput,
    output: HealthOutput,
  }),
} as const;
