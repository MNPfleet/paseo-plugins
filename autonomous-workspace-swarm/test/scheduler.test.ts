import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DaemonScheduler } from "../server/scheduler";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A stub `paseo` executable so the CLI adapter is tested without touching the real daemon. */
async function stubCli(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "swarm-cli-"));
  dirs.push(dir);
  const file = path.join(dir, "paseo");
  await writeFile(
    file,
    `#!/bin/sh
case "$1" in
  --version) echo "0.20.0" ;;
  schedule)
    case "$2" in
      create) echo '{"id":"sch_1"}' ;;
      ls) echo '[{"id":"sch_1","name":"swarm-p1","cron":"0 * * * *","prompt":"tick"}]' ;;
      delete) echo '{}' ;;
    esac ;;
esac
`,
  );
  await chmod(file, 0o755);
  return file;
}

describe("DaemonScheduler (opt-in CLI adapter)", () => {
  it("creates, lists and removes schedules through the CLI", async () => {
    const executable = await stubCli();
    const scheduler = new DaemonScheduler({ executable });
    expect(await scheduler.available()).toBe(true);
    await expect(scheduler.create({ prompt: "tick", every: "1h", name: "swarm-p1" })).resolves.toBe("sch_1");
    const list = await scheduler.list();
    expect(list).toEqual([{ id: "sch_1", name: "swarm-p1", cron: "0 * * * *", prompt: "tick" }]);
    await expect(scheduler.remove("sch_1")).resolves.toBeUndefined();
  });

  it("reports unavailable when the executable is missing", async () => {
    const scheduler = new DaemonScheduler({ executable: "/nonexistent/paseo" });
    expect(await scheduler.available()).toBe(false);
  });

  it("surfaces a structured upstream error from a failing CLI", async () => {
    const scheduler = new DaemonScheduler({ executable: "/bin/false" });
    await expect(scheduler.create({ prompt: "tick" })).rejects.toMatchObject({ code: "E_UPSTREAM" });
  });
});
