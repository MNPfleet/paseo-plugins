import { execSync } from "child_process";
import fs from "fs";
import path from "path";

const WG_ROTATE = "/home/x/.local/bin/wg-rotate.sh";
const SETUP_WG = "/home/x/setup-wireguard.sh";
const STAGED_ROOT = "/home/x/.config/opencode/scripts/staged-root";
const RESUME_PY = "/home/x/2BFD-AF42-engineering/resume.py";
const PYTHON = "python3";

const PROFILES = [
  "wg0", "wg1", "wg2", "wg3", "wg4", "wg5",
  "wg6", "wg7", "wg8", "wg9", "wg10", "wg11",
] as const;

type Profile = (typeof PROFILES)[number];

function sh(cmd: string, opts?: { timeout?: number }): { stdout: string; stderr: string; code: number } {
  try {
    const r = execSync(cmd, {
      encoding: "utf-8",
      timeout: opts?.timeout ?? 30000,
      maxBuffer: 10 * 1024 * 1024,
    });
    return { stdout: r, stderr: "", code: 0 };
  } catch (e: any) {
    return {
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? String(e ?? ""),
      code: e.status ?? 1,
    };
  }
}

function activeInterface(): string | null {
  const r = sh("wg show interfaces 2>/dev/null || true", { timeout: 5000 });
  const ifs = (r.stdout || "").split(/\s+/).filter(Boolean);
  for (const p of PROFILES) {
    if (ifs.includes(p)) return p;
  }
  for (const p of PROFILES) {
    try {
      execSync(`ip link show ${p} >/dev/null 2>&1`, { timeout: 3000 });
      return p;
    } catch { /* not up */ }
  }
  return null;
}

function lastProfile(): string {
  const lastFile = "/home/x/.paseo/state/wg-rotate.last";
  try {
    const v = fs.readFileSync(lastFile, "utf-8").trim();
    if (PROFILES.includes(v as Profile)) return v;
  } catch { /* fall through */ }
  const act = activeInterface();
  if (act) return act;
  return "wg5";
}

function cooldownRemaining(): number {
  const cooldownFile = "/home/x/.paseo/state/wg-rotate.cooldown-ts";
  const COOLDOWN_SECONDS = 480;
  try {
    const last = Number(fs.readFileSync(cooldownFile, "utf-8").trim() || 0);
    const now = Math.floor(Date.now() / 1000);
    const age = now - last;
    return age < COOLDOWN_SECONDS ? COOLDOWN_SECONDS - age : 0;
  } catch {
    return 0;
  }
}

function publicIp(): string | null {
  const r = sh("curl -s --max-time 8 https://ifconfig.me 2>/dev/null | tr -d ' \\n' || true", { timeout: 10000 });
  const ip = (r.stdout || "").trim();
  return ip || null;
}

function wgShowOutput(): string {
  const r = sh("wg show 2>/dev/null || true", { timeout: 10000 });
  return r.stdout || "";
}

function isConfigured(profile: string): boolean {
  return fs.existsSync(path.join(STAGED_ROOT, `${profile}.conf`));
}

function isInstalled(profile: string): boolean {
  return fs.existsSync(`/etc/wireguard/${profile}.conf`);
}

export function handleWgStatus(): Promise<{
  active: string | undefined;
  verdict: "stable" | "unstable" | "unknown";
  detail?: string;
  publicIp?: string;
  lastRotated?: string;
  cooldownRemainingS?: number;
  profiles: Array<{ name: string; configured: boolean; installed: boolean }>;
}> {
  const active = activeInterface();
  const wgOut = wgShowOutput();
  const ifaces = (sh("wg show interfaces 2>/dev/null || true", { timeout: 5000 }).stdout || "").split(/\s+/).filter(Boolean);

  let verdict: "stable" | "unstable" | "unknown" = "unknown";
  let detail: string | undefined;
  if (!ifaces || ifaces.length === 0) {
    verdict = "unstable";
    detail = "no wireguard interface up";
  } else if (!wgOut.trim()) {
    verdict = "unstable";
    detail = "wg show returned empty";
  } else if (!wgOut.toLowerCase().includes("peer")) {
    verdict = "unknown";
    detail = "wg show readable but no peers";
  } else {
    const handshakeMatch = wgOut.match(/latest handshake:\s*(\d+)\s*(second|minute|hour|day)/i);
    if (handshakeMatch) {
      let n = parseInt(handshakeMatch[1], 10);
      const unit = handshakeMatch[2].toLowerCase();
      if (unit.startsWith("day")) n *= 86400;
      else if (unit.startsWith("hour")) n *= 3600;
      else if (unit.startsWith("minute")) n *= 60;
      verdict = n <= 120 ? "stable" : "unstable";
      detail = `handshake ${n}s ago`;
    } else if (/just now/i.test(wgOut)) {
      verdict = "stable";
      detail = "handshake just now";
    } else {
      verdict = "unstable";
      detail = "no recent handshake";
    }
  }

  const profiles = PROFILES.map((p) => ({
    name: p,
    configured: isConfigured(p),
    installed: isInstalled(p),
  }));

  return Promise.resolve({
    active: active ?? undefined,
    verdict,
    detail,
    publicIp: publicIp() ?? undefined,
    lastRotated: lastProfile(),
    cooldownRemainingS: cooldownRemaining(),
    profiles,
  });
}

export function handleWgRotate(input: { confirm?: boolean }): Promise<{
  success: boolean;
  from?: string;
  to?: string;
  publicIp?: string;
  message: string;
}> {
  const from = activeInterface() ?? "DOWN";
  const confirm = input.confirm === true;

  if (!confirm) {
    return Promise.resolve({
      success: false,
      from,
      message: `PLAN: rotate ${from} -> next profile (re-run with confirm=true to execute)`,
    });
  }

  const rem = cooldownRemaining();
  if (rem > 0) {
    return Promise.resolve({
      success: false,
      from,
      message: `cooldown: ${rem}s remaining, refusing`,
    });
  }

  const r = sh(`"${WG_ROTATE}" next --confirm`, { timeout: 90000 });
  const to = activeInterface();
  const ip = publicIp();

  if (r.code === 0) {
    return Promise.resolve({
      success: true,
      from,
      to: to ?? undefined,
      publicIp: ip ?? undefined,
      message: `SUCCESS: rotated to ${to ?? "unknown"}${ip ? ` (IP: ${ip})` : ""}`,
    });
  }

  if (r.code === 2) {
    return Promise.resolve({
      success: false,
      from,
      message: r.stderr.trim() || "rotation refused (cooldown or missing confirm)",
    });
  }

  return Promise.resolve({
    success: false,
    from,
    message: `rotation failed (rc=${r.code}): ${(r.stderr || r.stdout).trim().slice(0, 300)}`,
  });
}

export function handleWgSwitch(input: { profile: Profile; confirm?: boolean }): Promise<{
  success: boolean;
  to: string;
  publicIp?: string;
  message: string;
}> {
  const { profile, confirm } = input;
  const from = activeInterface() ?? "DOWN";

  if (!confirm) {
    return Promise.resolve({
      success: false,
      to: profile,
      message: `PLAN: switch ${from} -> ${profile} (re-run with confirm=true to execute)`,
    });
  }

  if (!isConfigured(profile)) {
    return Promise.resolve({
      success: false,
      to: profile,
      message: `no staged config for ${profile}`,
    });
  }

  if (from && from !== profile) {
    sh(`sudo -n "${SETUP_WG}" "${from}" down`, { timeout: 30000 });
  }

  const upR = sh(`sudo -n "${SETUP_WG}" "${profile}" up`, { timeout: 30000 });
  const upOut = (upR.stdout || upR.stderr || "");

  let success = upR.code === 0;
  if (!success && upOut.toLowerCase().includes("already exists")) {
    success = true;
  }

  if (!success) {
    if (from && from !== profile) {
      sh(`sudo -n "${SETUP_WG}" "${from}" up`, { timeout: 30000 });
    }
    return Promise.resolve({
      success: false,
      to: profile,
      message: `failed bringing up ${profile}: ${upOut.trim().slice(0, 250)}`,
    });
  }

  let verified = false;
  for (let i = 0; i < 5; i++) {
    try { execSync("sleep 2", { timeout: 5000 }); } catch { /* ignore */ }
    if (activeInterface() === profile) { verified = true; break; }
  }

  if (!verified) {
    return Promise.resolve({
      success: false,
      to: profile,
      message: `${profile} not visible after bring-up`,
    });
  }

  const ip = publicIp();
  return Promise.resolve({
    success: true,
    to: profile,
    publicIp: ip ?? undefined,
    message: `SUCCESS: switched to ${profile}${ip ? ` (IP: ${ip})` : ""}`,
  });
}

export function handleWgProfiles(): Promise<{
  profiles: Array<{ name: string; configured: boolean; installed: boolean }>;
}> {
  return Promise.resolve({
    profiles: PROFILES.map((p) => ({
      name: p,
      configured: isConfigured(p),
      installed: isInstalled(p),
    })),
  });
}

export function handleWgResumeAgents(input: {
  dryRun?: boolean;
  maxRetries?: number;
  requireWgStable?: boolean;
}): Promise<{
  wgVerdict: string;
  wgDetail?: string;
  discovered: number;
  considered: number;
  resumed: string[];
  skipped: string[];
  terminal: string[];
  failed: string[];
  message: string;
}> {
  const args = [RESUME_PY];
  if (input.dryRun) args.push("--dry-run");
  if (input.maxRetries != null) args.push("--max-retries", String(input.maxRetries));
  if (input.requireWgStable) args.push("--require-wg-stable");

  const r = sh(`${PYTHON} ${args.join(" ")}`, { timeout: 120000 });

  const out = r.stdout || "";
  const resumed: string[] = [];
  const skipped: string[] = [];
  const terminal: string[] = [];
  const failed: string[] = [];

  for (const line of out.split("\n")) {
    if (line.startsWith("RESUMED ")) resumed.push(line.slice(8).trim());
    else if (line.startsWith("SKIPPED ")) skipped.push(line.slice(8).trim());
    else if (line.startsWith("TERMINAL ")) terminal.push(line.slice(9).trim());
    else if (line.startsWith("FAILED ")) failed.push(line.slice(7).trim());
  }

  const wgMatch = out.match(/wg handshake: (\w+) \(([^)]*)\)/);
  const wgVerdict = wgMatch ? wgMatch[1] : "unknown";
  const wgDetail = wgMatch ? wgMatch[2] : undefined;

  const discoveredMatch = out.match(/discovered (\d+) agents/);
  const discovered = discoveredMatch ? parseInt(discoveredMatch[1], 10) : 0;
  const consideredMatch = out.match(/candidates: (\d+) of/);
  const considered = consideredMatch ? parseInt(consideredMatch[1], 10) : 0;

  let message = r.code === 0 ? "autoresume completed" : `autoresume exited rc=${r.code}`;
  if (r.stderr) message += ` — ${r.stderr.trim().slice(0, 200)}`;

  return Promise.resolve({
    wgVerdict,
    wgDetail,
    discovered,
    considered,
    resumed,
    skipped,
    terminal,
    failed,
    message,
  });
}

export function handleWgAgentStatus(input: { agentId: string }): Promise<{
  agentId: string;
  status: string;
  shortId?: string;
  title?: string;
  provider?: string;
}> {
  const r = sh(`paseo ls --json`, { timeout: 15000 });
  let agents: Array<{ id: string; shortId?: string; title?: string; provider?: string; status: string }> = [];
  try {
    const data = JSON.parse(r.stdout || "[]");
    const list = data.agents ?? data.items ?? data ?? [];
    for (const a of list) {
      if (a.id || a.shortId) {
        agents.push({
          id: a.id || a.shortId,
          shortId: a.shortId,
          title: a.title,
          provider: a.provider,
          status: a.status || "",
        });
      }
    }
  } catch { /* parse failed */ }

  const found = agents.find((a) => a.id === input.agentId || a.shortId === input.agentId);
  if (!found) {
    return Promise.resolve({
      agentId: input.agentId,
      status: "not_found",
    });
  }

  return Promise.resolve({
    agentId: found.id,
    status: found.status,
    shortId: found.shortId,
    title: found.title,
    provider: found.provider,
  });
}

export function handleWgGenerateKeys(): Promise<{
  privateKey: string;
  publicKey: string;
  presharedKey?: string;
}> {
  try {
    const priv = execSync("wg genkey", { encoding: "utf-8", timeout: 10000 }).trim();
    const pub = execSync("wg pubkey", { input: priv, encoding: "utf-8", timeout: 10000 }).trim();
    const psk = execSync("wg genpsk", { encoding: "utf-8", timeout: 10000 }).trim();
    return Promise.resolve({ privateKey: priv, publicKey: pub, presharedKey: psk });
  } catch (e: any) {
    return Promise.resolve({
      privateKey: "",
      publicKey: "",
      message: `key generation failed: ${String(e?.message || e)}`,
    } as any);
  }
}

export function handleWgAddProfile(input: {
  name: string;
  address: string;
  privateKey: string;
  dns?: string;
  peerPublicKey: string;
  peerPresharedKey?: string;
  allowedIPs?: string;
  endpoint?: string;
  install?: boolean;
  confirm?: boolean;
}): Promise<{
  success: boolean;
  name: string;
  message: string;
  installed?: boolean;
  active?: boolean;
}> {
  const { name, address, privateKey, dns, peerPublicKey, peerPresharedKey, allowedIPs, endpoint, install, confirm } = input;

  if (!confirm) {
    return Promise.resolve({
      success: false,
      name,
      message: `PLAN: add profile ${name} (re-run with confirm=true to execute)`,
    });
  }

  const confPath = path.join(STAGED_ROOT, `${name}.conf`);
  if (fs.existsSync(confPath)) {
    return Promise.resolve({
      success: false,
      name,
      message: `profile ${name} already configured`,
    });
  }

  const lines = [
    "[Interface]",
    `Address = ${address}`,
    `PrivateKey = ${privateKey}`,
    dns ? `DNS = ${dns}` : "",
    "",
    "[Peer]",
    `PublicKey = ${peerPublicKey}`,
    peerPresharedKey ? `PresharedKey = ${peerPresharedKey}` : "",
    `AllowedIPs = ${allowedIPs ?? "0.0.0.0/0,::/0"}`,
    endpoint ? `Endpoint = ${endpoint}` : "",
    "",
  ].filter(Boolean).join("\n");

  try {
    fs.mkdirSync(STAGED_ROOT, { recursive: true });
    fs.writeFileSync(confPath, lines, { mode: 0o600 });
  } catch (e: any) {
    return Promise.resolve({
      success: false,
      name,
      message: `failed writing config: ${String(e?.message || e)}`,
    });
  }

  let installed = false;
  let active = false;
  if (install) {
    const upR = sh(`sudo -n "${SETUP_WG}" "${name}" up`, { timeout: 30000 });
    const upOut = (upR.stdout || upR.stderr || "");
    if (upR.code === 0 || upOut.toLowerCase().includes("already exists")) {
      installed = true;
      active = activeInterface() === name;
    }
    return Promise.resolve({
      success: installed,
      name,
      message: installed
        ? `SUCCESS: profile ${name} configured, installed, and active${active ? "" : " (not yet active)"}`
        : `configured but install failed: ${upOut.trim().slice(0, 250)}`,
      installed,
      active,
    });
  }

  return Promise.resolve({
    success: true,
    name,
    message: `SUCCESS: profile ${name} configured at ${confPath}`,
    installed: false,
  });
}

export function handleWgRemoveProfile(input: { name: string; confirm?: boolean }): Promise<{
  success: boolean;
  name: string;
  message: string;
}> {
  const { name, confirm } = input;

  if (!confirm) {
    return Promise.resolve({
      success: false,
      name,
      message: `PLAN: remove profile ${name} (re-run with confirm=true to execute)`,
    });
  }

  const confPath = path.join(STAGED_ROOT, `${name}.conf`);
  const installedPath = `/etc/wireguard/${name}.conf`;

  let removed = false;
  if (fs.existsSync(confPath)) {
    try { fs.unlinkSync(confPath); removed = true; } catch { /* ignore */ }
  }
  if (fs.existsSync(installedPath)) {
    try { fs.unlinkSync(installedPath); removed = true; } catch { /* ignore */ }
  }
  // Bring down if active
  const act = activeInterface();
  if (act === name) {
    sh(`sudo -n "${SETUP_WG}" "${name}" down`, { timeout: 30000 });
  }

  return Promise.resolve({
    success: removed,
    name,
    message: removed ? `SUCCESS: profile ${name} removed` : `profile ${name} not found`,
  });
}

export function handleWgProfileConfig(input: { name: string }): Promise<{
  name: string;
  configured: boolean;
  installed: boolean;
  config?: string;
}> {
  const confPath = path.join(STAGED_ROOT, `${input.name}.conf`);
  const installedPath = `/etc/wireguard/${input.name}.conf`;
  const configured = fs.existsSync(confPath);
  const installed = fs.existsSync(installedPath);
  let config: string | undefined;
  if (configured) {
    try { config = fs.readFileSync(confPath, "utf-8"); } catch { /* ignore */ }
  }
  return Promise.resolve({ name: input.name, configured, installed, config });
}

export function handleWgDeployHost(input: {
  host: string;
  user?: string;
  port?: number;
  keyPath?: string;
  profileName?: string;
  address?: string;
  privateKey?: string;
  peerPublicKey?: string;
  endpoint?: string;
  confirm?: boolean;
}): Promise<{
  success: boolean;
  host: string;
  message: string;
  installed?: boolean;
  active?: boolean;
}> {
  const { host, user = "root", port = 22, keyPath, profileName, address, privateKey, peerPublicKey, endpoint, confirm } = input;

  if (!confirm) {
    return Promise.resolve({
      success: false,
      host,
      message: `PLAN: deploy WireGuard to ${host} (re-run with confirm=true to execute)`,
    });
  }

  const sshOpts = [
    "-o", "StrictHostKeyChecking=accept-new",
    "-o", "ConnectTimeout=10",
    port ? `-p ${port}` : "",
    keyPath ? `-i "${keyPath}"` : "",
  ].filter(Boolean).join(" ");

  const ssh = (cmd: string) => sh(`ssh ${sshOpts} ${user}@${host} "${cmd}"`, { timeout: 60000 });

  // Check if wireguard tools are installed
  const checkR = ssh("which wg && which wg-quick && which ip");
  if (checkR.code !== 0) {
    return Promise.resolve({
      success: false,
      host,
      message: `wireguard tools not found on ${host}; install wireguard-tools first`,
    });
  }

  // Build config content
  let confContent: string;
  if (profileName) {
    const stagedPath = path.join(STAGED_ROOT, `${profileName}.conf`);
    if (!fs.existsSync(stagedPath)) {
      return Promise.resolve({ success: false, host, message: `staged profile ${profileName} not found` });
    }
    confContent = fs.readFileSync(stagedPath, "utf-8");
  } else if (privateKey && peerPublicKey && address) {
    confContent = [
      "[Interface]",
      `Address = ${address}`,
      `PrivateKey = ${privateKey}`,
      `DNS = 86.54.11.100`,
      "",
      "[Peer]",
      `PublicKey = ${peerPublicKey}`,
      `AllowedIPs = 0.0.0.0/0,::/0`,
      endpoint ? `Endpoint = ${endpoint}` : "",
      "",
    ].filter(Boolean).join("\n");
  } else {
    return Promise.resolve({
      success: false,
      host,
      message: "provide either profileName or (address + privateKey + peerPublicKey)",
    });
  }

  // Write config to remote host
  const writeR = sh(`echo '${confContent.replace(/'/g, "'\\''")}' | ssh ${sshOpts} ${user}@${host} "sudo tee /etc/wireguard/${profileName || 'wg0'}.conf > /dev/null && sudo chmod 600 /etc/wireguard/${profileName || 'wg0'}.conf"`, { timeout: 60000 });
  if (writeR.code !== 0) {
    return Promise.resolve({
      success: false,
      host,
      message: `failed writing config to ${host}: ${(writeR.stderr || writeR.stdout).trim().slice(0, 300)}`,
    });
  }

  // Bring up the interface
  const iface = profileName || "wg0";
  const upR = ssh(`sudo wg-quick up ${iface}`);
  if (upR.code !== 0 && !upR.stdout.toLowerCase().includes("already exists")) {
    return Promise.resolve({
      success: false,
      host,
      message: `failed bringing up ${iface} on ${host}: ${(upR.stderr || upR.stdout).trim().slice(0, 300)}`,
    });
  }

  return Promise.resolve({
    success: true,
    host,
    message: `SUCCESS: WireGuard deployed to ${host}, interface ${iface} active`,
    installed: true,
    active: true,
  });
}
