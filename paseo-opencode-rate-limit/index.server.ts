import {
  listProjectsRpc,
  assignProjectRpc,
  startProxyRpc,
  stopProxyRpc,
  getProxyUrlRpc,
  testModelRpc,
  secretsListRpc,
  secretsUseRpc,
  secretsRevokeRpc,
} from "./shared/rpc.ts";
import { manager } from "./server/manager.ts";

export default function contribute(server: any) {
  server.handle(listProjectsRpc, createListProjects);
  server.handle(assignProjectRpc, createAssignProject);
  server.handle(startProxyRpc, createStartProxy);
  server.handle(stopProxyRpc, createStopProxy);
  server.handle(getProxyUrlRpc, createGetProxyUrl);
  server.handle(testModelRpc, createTestModel);
  server.handle(secretsListRpc, createSecretsList);
  server.handle(secretsUseRpc, createSecretsUse);
  server.handle(secretsRevokeRpc, createSecretsRevoke);
  return () => {};
}

function createListProjects(_input: any) {
  return { projects: manager.listProjects() };
}

function createAssignProject(input: any) {
  const { projectId, port, ip, model, autoStart, secretName } = input;
  return manager.assignProject(projectId, {
    port,
    ip,
    model,
    autoStart,
    secretName,
  });
}

function createStartProxy(input: any) {
  return manager.startProxy(input.projectId);
}

function createStopProxy(input: any) {
  manager.stopProxy(input.projectId);
  return { projectId: input.projectId, status: "stopped" };
}

function createGetProxyUrl(input: any) {
  return manager.getProxyUrl(input.projectId);
}

async function createTestModel(input: any) {
  const { projectId, model, message } = input;
  const urlInfo = manager.getProxyUrl(projectId);
  if (urlInfo.status !== "running" || !urlInfo.url) {
    return {
      projectId,
      model,
      response: "Error: project proxy is not running",
      status: "error",
    };
  }

  const projectConfig = manager.getProjectConfig(projectId);
  const apiKey = projectConfig
    ? manager["resolveApiKey"](projectConfig.secretName)
    : undefined;
  const prompt = message ?? "Respond with exactly: MODEL_TEST_OK";

  const { spawn } = await import("node:child_process");
  try {
    const result = await new Promise<{ stdout: string; stderr: string }>(
      (resolve, reject) => {
        const child = spawn(
          "opencode",
          ["run", "--model", model, prompt],
          {
            env: {
              ...process.env,
              ...(apiKey ? { OPENCODE_API_KEY: apiKey } : {}),
            },
            stdio: ["ignore", "pipe", "pipe"],
            timeout: 60000,
          },
        );
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
        child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
        let timer: NodeJS.Timeout | null = setTimeout(() => {
          child.kill();
        }, 60000);
        child.on("exit", (code: number | null) => {
          if (timer) clearTimeout(timer);
          if (code === 0) resolve({ stdout, stderr });
          else
            reject(
              new Error(`opencode run exited with code ${code}: ${stderr}`),
            );
        });
        child.on("error", reject);
      },
    );

    const lines = result.stdout.trim().split("\n");
    if (lines[0] && lines[0].includes("·")) {
      lines.shift();
    }
    const response = lines.join("\n").trim();

    return {
      projectId,
      model,
      response,
      status: "ok",
    };
  } catch (err) {
    return {
      projectId,
      model,
      response: `Error: ${err instanceof Error ? err.message : String(err)}`,
      status: "error",
    };
  }
}

function createSecretsList(_input: any) {
  return { secrets: manager.listSecrets() };
}

function createSecretsUse(input: any) {
  const { projectId, secretName } = input;
  return manager.useSecret(projectId, secretName);
}

function createSecretsRevoke(input: any) {
  const { projectId } = input;
  return manager.revokeSecret(projectId);
}
