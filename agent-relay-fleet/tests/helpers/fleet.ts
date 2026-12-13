import os from "node:os";
import { arfSettingsSchema, type ArfSettings } from "../../shared/settings";
import { FleetService, type SettingsReader } from "../../server/service";
import { FakePaseoCli, type FakeAgent } from "./fake-cli";
import { makeTempDir, removeDir } from "./temp";
import type { Seat } from "../../shared/schema";

export interface Harness {
  dataDir: string;
  cli: FakePaseoCli;
  service: FleetService;
  values: ArfSettings;
  cleanup: () => Promise<void>;
}

export async function createHarness(overrides: Partial<ArfSettings> = {}): Promise<Harness> {
  const dataDir = await makeTempDir();
  const cli = new FakePaseoCli();
  const values = arfSettingsSchema.parse({
    dataDir,
    cliTimeoutMs: 3_000,
    waitTimeoutMs: 1_000,
    ackTimeoutMs: 500,
    pollMs: 50,
    ratePerSecond: 100,
    ...overrides,
  });
  const reader: SettingsReader = {
    read: async () => ({ status: "ready", revision: "1", values }),
  };
  const service = new FleetService(reader, {
    cliFactory: () => cli,
    homeDir: os.homedir(),
  });
  return {
    dataDir,
    cli,
    service,
    values,
    cleanup: async () => {
      await service.dispose();
      await removeDir(dataDir);
    },
  };
}

export async function addSeat(
  service: FleetService,
  cli: FakePaseoCli,
  input: { label: string; role: "ceo" | "relay"; host?: string; name?: string },
): Promise<{ agent: FakeAgent; seat: Seat }> {
  const agent = cli.addAgent({ name: input.name ?? input.label });
  const { seat } = await service.registerSeat({
    label: input.label,
    role: input.role,
    host: input.host ?? "local",
    agentId: agent.id,
  });
  return { agent, seat };
}
