import fs from "node:fs";
import path from "node:path";
import type { RpcInput } from "@getpaseo/plugin";
import { odListRpc, odReadRpc, odSettingsRpc } from "../shared/od-artifacts";

const DEFAULT_OD_DIRS = [
  // Common OpenDesign project locations
  path.join(process.env.HOME || "", "open-design"),
  path.join(process.env.HOME || "", "OpenDesign"),
  path.join(process.env.HOME || "", ".open-design"),
  path.join(process.env.HOME || "", ".config", "open-design"),
  path.join(process.env.HOME || "", "opencode-test"),
  path.join(process.env.HOME || "", ".paseo", "opencode-home"),
];

let configuredDirectory: string | undefined;

function resolveDirectory(input?: string): string | undefined {
  if (input) return input;
  if (configuredDirectory) return configuredDirectory;
  for (const dir of DEFAULT_OD_DIRS) {
    try {
      if (fs.statSync(dir).isDirectory()) return dir;
    } catch {
      // not found, try next
    }
  }
  return undefined;
}

function classifyFile(fileName: string): "html" | "jsx" | "tsx" | "design-md" | "other" {
  const lower = fileName.toLowerCase();
  if (lower === "design.md") return "design-md";
  if (lower.endsWith(".html")) return "html";
  if (lower.endsWith(".jsx")) return "jsx";
  if (lower.endsWith(".tsx")) return "tsx";
  return "other";
}

function scanDirectory(dir: string): Array<{
  name: string;
  path: string;
  type: "html" | "jsx" | "tsx" | "design-md" | "other";
  size: number;
  modifiedAt: string;
}> {
  const artifacts: Array<{
    name: string;
    path: string;
    type: "html" | "jsx" | "tsx" | "design-md" | "other";
    size: number;
    modifiedAt: string;
  }> = [];

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return artifacts;
  }

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const fullPath = path.join(dir, entry.name);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      continue;
    }
    const type = classifyFile(entry.name);
    // Only show design-relevant files
    if (type === "other") continue;
    artifacts.push({
      name: entry.name,
      path: fullPath,
      type,
      size: stat.size,
      modifiedAt: stat.mtime.toISOString(),
    });
  }

  // Sort: DESIGN.md first, then html, then jsx/tsx, then by name
  const typeOrder: Record<string, number> = { "design-md": 0, html: 1, jsx: 2, tsx: 3 };
  artifacts.sort((a, b) => {
    const ao = typeOrder[a.type] ?? 99;
    const bo = typeOrder[b.type] ?? 99;
    if (ao !== bo) return ao - bo;
    return a.name.localeCompare(b.name);
  });

  return artifacts;
}

export function createOdList({ directory }: RpcInput<typeof odListRpc>) {
  const dir = resolveDirectory(directory);
  if (!dir) {
    return { artifacts: [] };
  }
  return { artifacts: scanDirectory(dir) };
}

export function createOdRead({ path: filePath }: RpcInput<typeof odReadRpc>) {
  let content = "";
  let type: "html" | "jsx" | "tsx" | "design-md" | "other" = "other";
  let name = "";
  try {
    content = fs.readFileSync(filePath, "utf-8");
    name = path.basename(filePath);
    type = classifyFile(name);
  } catch {
    content = "";
  }
  return { name, content, type };
}

export function createOdSettings({ directory }: RpcInput<typeof odSettingsRpc>) {
  if (directory !== undefined) {
    configuredDirectory = directory;
  }
  return { directory: configuredDirectory };
}
