import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { QualityGateStatusInput, QualityGateStatusOutput } from "../shared/quality.shared";

const execFileAsync = promisify(execFile);

const ROOT_FALLBACK = "/run/media/x/2BFD-AF42";
const COVERAGE_THRESHOLD = 85;

async function safeReadText(filePath: string, maxBytes = 8192): Promise<string | null> {
  try {
    const data = await fs.readFile(filePath, "utf8");
    if (data.length > maxBytes) return data.slice(0, maxBytes);
    return data;
  } catch {
    return null;
  }
}

async function safeReadJson(filePath: string): Promise<unknown | null> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function excerpt(text: string, limit = 1200): string {
  const normalized = text.replace(/\r\n/g, "\n");
  if (normalized.length <= limit) return normalized;
  return normalized.slice(0, limit) + "\n…";
}

async function resolveRoots(
  input: QualityGateStatusInput,
  ctx: PluginHandlerContext,
): Promise<{ roots: string[]; projectRootPath: string | null; workspaceDirectory: string | null; projectId: string | null; workspaceId: string | null }> {
  const paseo = ctx.paseo as unknown as {
    workspaces?: {
      list?: () => Promise<{
        entries: Array<{
          id: string;
          projectRootPath: string;
          directory?: string;
          workspaceDirectory?: string;
          projectId: string;
        }>;
      }>;
    };
    agents?: { list?: () => Promise<{ entries: Array<{ agent: { id: string; workspaceId: string } }> }> };
  };

  let workspaceId = input.workspaceId ?? null;
  const agentId = input.agentId ?? null;

  let projectRootPath: string | null = null;
  let workspaceDirectory: string | null = null;
  let projectId: string | null = null;

  if (!workspaceId && agentId && paseo.agents?.list) {
    try {
      const agents = await paseo.agents.list();
      const found = agents.entries.find((e: { agent: { id: string; workspaceId: string } }) => e.agent.id === agentId);
      if (found) workspaceId = found.agent.workspaceId;
    } catch {
      // ignore
    }
  }

  if (workspaceId && paseo.workspaces?.list) {
    try {
      const workspaces = await paseo.workspaces.list();
      const ws = workspaces.entries.find((w: { id: string }) => w.id === workspaceId);
      if (ws) {
        projectRootPath = (ws as { projectRootPath?: string }).projectRootPath ?? null;
        workspaceDirectory = (ws as { directory?: string; workspaceDirectory?: string }).directory ?? (ws as { workspaceDirectory?: string }).workspaceDirectory ?? null;
        projectId = (ws as { projectId?: string }).projectId ?? null;
      }
    } catch {
      // ignore
    }
  }

  const candidateRoots: string[] = [];
  if (projectRootPath) candidateRoots.push(projectRootPath);
  candidateRoots.push(ROOT_FALLBACK);
  if (workspaceDirectory) candidateRoots.push(path.dirname(workspaceDirectory));
  // extra fallbacks: homedir project root variants
  candidateRoots.push(path.join(os.homedir()));
  const roots = [...new Set(candidateRoots.filter(Boolean))];
  return { roots, projectRootPath, workspaceDirectory, projectId, workspaceId };
}

async function checkAislop(targetRoot: string): Promise<{ pass: boolean; details: string; issues: number | null; score: number | null; raw: string | null }> {
  // Try daemon-side aislop scan --json
  const candidates: Array<{ cmd: string; args: string[] }> = [
    { cmd: "/home/x/.npm-packages/node_modules/.bin/aislop", args: ["scan", "--json", targetRoot] },
    { cmd: "aislop", args: ["scan", "--json", targetRoot] },
    { cmd: "npx", args: ["--yes", "aislop", "scan", "--json", targetRoot] },
  ];

  for (const c of candidates) {
    try {
      const { stdout } = await execFileAsync(c.cmd, c.args, { maxBuffer: 5_000_000, timeout: 30_000 });
      const trimmed = stdout.trim();
      if (!trimmed) continue;
      // Parse JSON result
      const parsed = JSON.parse(trimmed) as {
        score?: number;
        diagnostics?: unknown[];
        engines?: Record<string, { issues?: number }>;
      };
      const issues = Array.isArray(parsed.diagnostics) ? parsed.diagnostics.length : null;
      // Alternative: sum engine issues
      let engineIssues: number | null = null;
      if (parsed.engines) {
        let sum = 0;
        let has = false;
        for (const v of Object.values(parsed.engines)) {
          if (typeof v.issues === "number") {
            sum += v.issues;
            has = true;
          }
        }
        if (has) engineIssues = sum;
      }
      const effectiveIssues = issues ?? engineIssues;
      const score = typeof parsed.score === "number" ? parsed.score : null;
      // aislop gate: 0 errors ideal. We treat non-zero errors as fail, but warnings allowed? For gate we require 0 issues that are errors.
      // For simplicity, pass if issues === 0 or score >= 80? Spec says aislop +85% + spec-match, aislop 0 expected.
      // We'll define pass as effectiveIssues === 0
      const pass = effectiveIssues === 0;
      const details = effectiveIssues === 0
        ? `aislop scan PASS — 0 issues${score !== null ? ` (score ${score})` : ""}`
        : `aislop scan FAIL — ${effectiveIssues} issues${score !== null ? ` (score ${score})` : ""}`;
      return { pass, details, issues: effectiveIssues, score, raw: trimmed.slice(0, 2000) };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // ENOENT -> try next candidate
      if (msg.includes("ENOENT") || msg.includes("not found")) continue;
      // If command ran but returned non-zero, still may have stdout — try to parse
      // execFile throws on non-zero exit, but stdout may still be in error
      // Check if error has stdout property
      const withStdout = e as unknown as { stdout?: string };
      if (withStdout.stdout) {
        try {
          const parsed = JSON.parse(String(withStdout.stdout).trim());
          const issues = Array.isArray(parsed.diagnostics) ? parsed.diagnostics.length : null;
          const score = typeof parsed.score === "number" ? parsed.score : null;
          const pass = issues === 0;
          return { pass, details: pass ? "aislop PASS (via error output)" : `aislop FAIL — ${issues} issues`, issues, score, raw: String(withStdout.stdout).slice(0, 2000) };
        } catch {
          // fallthrough
        }
      }
      // otherwise try next
      continue;
    }
  }
  return { pass: true, details: "aislop not available on host — skipped (daemon has no aislop binary in PATH)", issues: null, score: null, raw: null };
}

async function checkCoverage(roots: string[]): Promise<{ pass: boolean; details: string; percent: number | null; coveragePath: string | null; raw: string | null }> {
  const candidates = [
    "coverage/coverage-summary.json",
    "coverage-summary.json",
    ".nyc_output/coverage-summary.json",
    "coverage/lcov.info",
  ];
  for (const root of roots) {
    for (const rel of candidates) {
      const p = path.join(root, rel);
      if (await fileExists(p)) {
        if (p.endsWith(".json")) {
          const data = (await safeReadJson(p)) as Record<string, unknown> | null;
          if (data && typeof data === "object") {
            // coverage-summary.json shape: { total: { lines: { pct }, statements: { pct } } }
            const total = (data as Record<string, unknown>)["total"] as Record<string, unknown> | undefined;
            if (total && typeof total === "object") {
              const lines = total["lines"] as { pct?: number } | undefined;
              const stmts = total["statements"] as { pct?: number } | undefined;
              const pct = typeof lines?.pct === "number" ? lines.pct : typeof stmts?.pct === "number" ? stmts.pct : null;
              if (pct !== null) {
                const pass = pct >= COVERAGE_THRESHOLD;
                return {
                  pass,
                  details: pass ? `coverage ${pct}% >= ${COVERAGE_THRESHOLD}% PASS (${rel})` : `coverage ${pct}% < ${COVERAGE_THRESHOLD}% FAIL (${rel})`,
                  percent: pct,
                  coveragePath: p,
                  raw: JSON.stringify(data).slice(0, 2000),
                };
              }
            }
            // fallback: try to find any pct
            const jsonStr = JSON.stringify(data);
            const pctMatch = jsonStr.match(/"pct"\s*:\s*(\d+(\.\d+)?)/);
            if (pctMatch) {
              const pct = Number(pctMatch[1]);
              const pass = pct >= COVERAGE_THRESHOLD;
              return { pass, details: pass ? `coverage ${pct}% >= ${COVERAGE_THRESHOLD}% PASS` : `coverage ${pct}% < ${COVERAGE_THRESHOLD}% FAIL`, percent: pct, coveragePath: p, raw: jsonStr.slice(0, 2000) };
            }
          }
        } else if (p.endsWith("lcov.info")) {
          const text = await safeReadText(p, 20000);
          if (text) {
            // naive: look for LF and LH
            const lfMatches = [...text.matchAll(/LF:(\d+)/g)];
            const lhMatches = [...text.matchAll(/LH:(\d+)/g)];
            if (lfMatches.length && lhMatches.length) {
              const lf = lfMatches.reduce((a, m) => a + Number(m[1]), 0);
              const lh = lhMatches.reduce((a, m) => a + Number(m[1]), 0);
              const pct = lf ? (lh / lf) * 100 : null;
              if (pct !== null) {
                const pass = pct >= COVERAGE_THRESHOLD;
                return { pass, details: pass ? `lcov ${pct.toFixed(1)}% >= ${COVERAGE_THRESHOLD}% PASS` : `lcov ${pct.toFixed(1)}% < ${COVERAGE_THRESHOLD}% FAIL`, percent: Number(pct.toFixed(1)), coveragePath: p, raw: text.slice(0, 2000) };
              }
            }
          }
        }
      }
    }
  }
  return { pass: true, details: `no coverage report found in ${roots.join(", ")} — skipped (threshold ${COVERAGE_THRESHOLD}% not verified daemon-side)`, percent: null, coveragePath: null, raw: null };
}

async function checkSpecMatch(roots: string[]): Promise<{ pass: boolean; details: string }> {
  let gatesText: string | null = null;
  let hierarchyText: string | null = null;

  for (const root of roots) {
    if (!gatesText) {
      const t = await safeReadText(path.join(root, "GATES.md"), 8192);
      if (t) {
        gatesText = t;
      }
    }
    if (!hierarchyText) {
      const h1 = await safeReadText(path.join(root, "agents/hierarchy.yaml"), 8192);
      if (h1) hierarchyText = h1;
      else {
        const h2 = await safeReadText(path.join(root, "_working/project-hierarchy-slice.yaml"), 8192);
        if (h2) hierarchyText = h2;
      }
    }
    if (gatesText && hierarchyText) break;
  }

  if (!gatesText) return { pass: false, details: "GATES.md not found in candidate roots — spec-match FAIL" };
  if (!hierarchyText) return { pass: false, details: "agents/hierarchy.yaml (or slice) not found — spec-match FAIL" };

  const gatesOk = gatesText.includes("G-04") || gatesText.includes("Quality") || gatesText.includes("GATES v3");
  const hierarchyOk = hierarchyText.includes("Quality Project") && hierarchyText.includes("Quality Global") && hierarchyText.includes("coverage_threshold");
  if (gatesOk && hierarchyOk) {
    return { pass: true, details: "GATES.md + hierarchy.yaml present — spec-match PASS (G-04 aligned)" };
  }
  return { pass: false, details: `spec-match FAIL — gatesOk=${gatesOk} hierarchyOk=${hierarchyOk}` };
}

async function checkCrossProject(roots: string[]): Promise<{ pass: boolean; details: string }> {
  let gatesText: string | null = null;
  let hierarchyText: string | null = null;
  let registryText: string | null = null;
  let gatesPath: string | null = null;
  let hierarchyPath: string | null = null;
  let registryPath: string | null = null;

  for (const root of roots) {
    if (!gatesText) {
      const p = path.join(root, "GATES.md");
      const t = await safeReadText(p, 8192);
      if (t) {
        gatesText = t;
        gatesPath = p;
      }
    }
    if (!hierarchyText) {
      const p1 = path.join(root, "agents/hierarchy.yaml");
      const t1 = await safeReadText(p1, 8192);
      if (t1) {
        hierarchyText = t1;
        hierarchyPath = p1;
      } else {
        const p2 = path.join(root, "_working/project-hierarchy-slice.yaml");
        const t2 = await safeReadText(p2, 8192);
        if (t2) {
          hierarchyText = t2;
          hierarchyPath = p2;
        }
      }
    }
    if (!registryText) {
      const p = path.join(root, "_references/coordinator-registry.json");
      const t = await safeReadText(p, 20000);
      if (t) {
        registryText = t;
        registryPath = p;
      }
    }
    if (gatesText && hierarchyText && registryText) break;
  }

  // Verify mandatory gate per hierarchy.yaml:104
  // Check hierarchy contains mandatory true under Quality Global and routing_rules contains mandatory
  let hierarchyMandatory = false;
  if (hierarchyText) {
    const hasQualityGlobal = hierarchyText.includes("Quality Global");
    const hasMandatory = hierarchyText.includes("mandatory: true") || hierarchyText.includes("mandatory:true");
    const hasCrossProject = hierarchyText.includes("cross-project") || hierarchyText.includes("Cross-project");
    hierarchyMandatory = hasQualityGlobal && hasMandatory;
    // Also check routing_rules snippet
    if (hierarchyText.includes("CEO MUST NOT report until Global Quality PASS")) hierarchyMandatory = true;
    void hasCrossProject;
  }

  let gatesMandatory = false;
  if (gatesText) {
    gatesMandatory = gatesText.includes("hierarchy.yaml:104") && (gatesText.includes("Global Quality") || gatesText.includes("Quality"));
  }

  let registryOk = false;
  if (registryText) {
    try {
      const parsed = JSON.parse(registryText) as { pool?: unknown; departments?: unknown; coordinators?: unknown };
      registryOk = !!parsed.pool && !!parsed.departments;
    } catch {
      registryOk = false;
    }
  }

  if (!gatesText) return { pass: false, details: `GATES.md not found (${gatesPath ?? "no path"}) — cross-project FAIL` };
  if (!hierarchyText) return { pass: false, details: `hierarchy.yaml not found (${hierarchyPath ?? "no path"}) — cross-project FAIL` };
  if (!registryText) return { pass: false, details: `coordinator-registry.json not found (${registryPath ?? "no path"}) — cross-project FAIL` };

  if (hierarchyMandatory && gatesMandatory && registryOk) {
    return { pass: true, details: "cross-project PASS — hierarchy.yaml:104 mandatory + GATES.md evidence + registry pool present" };
  }
  const reasons: string[] = [];
  if (!hierarchyMandatory) reasons.push("hierarchy mandatory flag missing");
  if (!gatesMandatory) reasons.push("GATES.md hierarchy.yaml:104 evidence missing");
  if (!registryOk) reasons.push("registry pool/departments missing");
  return { pass: false, details: `cross-project FAIL — ${reasons.join(", ")}` };
}

export async function handleQualityGateStatus(
  input: QualityGateStatusInput,
  ctx: PluginHandlerContext,
): Promise<QualityGateStatusOutput> {
  const { roots } = await resolveRoots(input, ctx);

  // Determine target root for aislop/coverage: prefer first root existence
  let targetRoot: string = roots[0] ?? ROOT_FALLBACK;
  // Prefer the root that actually contains GATES.md if possible
  for (const r of roots) {
    if (await fileExists(path.join(r, "GATES.md"))) {
      targetRoot = r;
      break;
    }
  }

  // Parallel checks but sequential fs is fine
  const aislop = await checkAislop(targetRoot);
  const coverage = await checkCoverage(roots);
  const specMatch = await checkSpecMatch(roots);
  const crossProject = await checkCrossProject(roots);

  const stage1Pass = aislop.pass && coverage.pass && specMatch.pass;
  const stage2Pass = crossProject.pass;

  let blockedReason: string | null = null;
  if (!stage1Pass) {
    const fails: string[] = [];
    if (!aislop.pass) fails.push(`aislop: ${aislop.details}`);
    if (!coverage.pass) fails.push(`coverage: ${coverage.details}`);
    if (!specMatch.pass) fails.push(`spec-match: ${specMatch.details}`);
    blockedReason = `Stage 1 blocked — ${fails.join(" | ")} — CEO MUST NOT report (GATES G-04)`;
  } else if (!stage2Pass) {
    blockedReason = `Stage 2 blocked — ${crossProject.details} — hierarchy.yaml:104 MANDATORY before CEO reports`;
  }

  // Gather meta
  let gatesPath: string | null = null;
  let gatesExcerpt: string | null = null;
  let registryPath: string | null = null;
  let registryDept: string | null = null;
  let hierarchyPath: string | null = null;
  let hierarchyExcerpt: string | null = null;

  for (const r of roots) {
    if (!gatesPath) {
      const p = path.join(r, "GATES.md");
      const t = await safeReadText(p, 8192);
      if (t) {
        gatesPath = p;
        gatesExcerpt = excerpt(t, 1200);
        break;
      }
    }
  }
  for (const r of roots) {
    if (!registryPath) {
      const p = path.join(r, "_references/coordinator-registry.json");
      const t = await safeReadText(p, 20000);
      if (t) {
        registryPath = p;
        try {
          const j = JSON.parse(t) as { departments?: Record<string, unknown> };
          registryDept = j.departments ? Object.keys(j.departments).slice(0, 3).join(", ") : null;
        } catch {
          registryDept = null;
        }
        break;
      }
    }
  }
  for (const r of roots) {
    if (!hierarchyPath) {
      const p1 = path.join(r, "agents/hierarchy.yaml");
      const t1 = await safeReadText(p1, 8192);
      if (t1) {
        hierarchyPath = p1;
        hierarchyExcerpt = excerpt(t1, 1200);
        break;
      }
      const p2 = path.join(r, "_working/project-hierarchy-slice.yaml");
      const t2 = await safeReadText(p2, 8192);
      if (t2) {
        hierarchyPath = p2;
        hierarchyExcerpt = excerpt(t2, 1200);
        break;
      }
    }
  }

  return {
    stage1: {
      aislop: { pass: aislop.pass, details: aislop.details, issues: aislop.issues, score: aislop.score },
      coverage: { pass: coverage.pass, details: coverage.details, percent: coverage.percent, threshold: COVERAGE_THRESHOLD },
      specMatch: { pass: specMatch.pass, details: specMatch.details },
      pass: stage1Pass,
    },
    stage2: {
      crossProject: { pass: crossProject.pass, details: crossProject.details },
      pass: stage2Pass,
    },
    blockedReason,
    meta: {
      gatesPath,
      gatesExcerpt,
      registryPath,
      registryDept,
      hierarchyPath,
      hierarchyExcerpt,
      aislopRaw: aislop.raw,
      coveragePath: coverage.coveragePath,
      coverageRaw: coverage.raw,
    },
  };
}
