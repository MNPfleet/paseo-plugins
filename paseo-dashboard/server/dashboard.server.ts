import { exec as execCb } from 'child_process';
import { promisify } from 'util';
import * as os from 'os';
import * as fs from 'fs';

const execAsync = promisify(execCb);
const EXEC_TIMEOUT = 4000;

let healthCache: any = null;
let healthCacheAt = 0;
const HEALTH_CACHE_MS = 5000;

let servicesCache: any = null;
let servicesCacheAt = 0;
const SERVICES_CACHE_MS = 10000;

let sysInfoCache: any = null;
let sysInfoCacheAt = 0;
const SYSINFO_CACHE_MS = 5000;

export const handleDashboardHealth = async () => {
  if (healthCache && Date.now() - healthCacheAt < HEALTH_CACHE_MS) return healthCache;
  const components:any[] = [];
  let totalScore = 0;
  try {
    await execAsync('pgrep -f "paseo daemon"', { timeout: 2000 });
    components.push({ name: 'Daemon', status: 'ok', score: 100 });
    totalScore += 100;
  } catch { components.push({ name: 'Daemon', status: 'down', score: 0 }); }
  const cpuUsage = os.loadavg()[0] / os.cpus().length * 100;
  const memUsage = (1 - os.freemem() / os.totalmem()) * 100;
  components.push({ name: 'CPU', status: cpuUsage < 80 ? 'ok' : cpuUsage < 95 ? 'degraded' : 'down', score: Math.max(0, 100 - cpuUsage), details: `${cpuUsage.toFixed(1)}% usage` });
  totalScore += Math.max(0, 100 - cpuUsage);
  components.push({ name: 'Memory', status: memUsage < 80 ? 'ok' : memUsage < 95 ? 'degraded' : 'down', score: Math.max(0, 100 - memUsage), details: `${memUsage.toFixed(1)}% usage` });
  totalScore += Math.max(0, 100 - memUsage);
  try {
    const { stdout: dfOutput } = await execAsync("df -B1 / | tail -1", { timeout: 2000, encoding: 'utf-8' });
    const parts = dfOutput.trim().split(/\s+/);
    const total = parseInt(parts[1], 10);
    const used = parseInt(parts[2], 10);
    const diskPercent = total > 0 ? Math.round((used / total) * 100) : 0;
    components.push({ name: 'Disk', status: diskPercent < 80 ? 'ok' : diskPercent < 95 ? 'degraded' : 'down', score: Math.max(0, 100 - diskPercent), details: `${diskPercent}% used` });
    totalScore += Math.max(0, 100 - diskPercent);
  } catch { components.push({ name: 'Disk', status: 'degraded', score: 50, details: 'Unable to check' }); totalScore += 50; }
  const score = Math.round(totalScore / components.length);
  const status = score >= 80 ? 'healthy' : score >= 50 ? 'degraded' : 'down';
  const result = { score, status, components };
  healthCache = result;
  healthCacheAt = Date.now();
  return result;
};

async function tryWireguard(): Promise<{ active: boolean; interface?: string; interfaces: string[] }> {
  const isUp = async (iface: string): Promise<boolean> => {
    try {
      const { stdout: s } = await execAsync(`ip link show ${iface} 2>/dev/null`, { timeout: 1000, encoding: 'utf-8' });
      return s.includes('UP');
    } catch { return false; }
  };
  const hasHandshake = async (iface: string): Promise<boolean | null> => {
    try {
      const { stdout } = await execAsync(`wg show ${iface} latest-handshakes 2>/dev/null`, { timeout: 1000, encoding: 'utf-8' });
      const out = stdout.trim();
      if (!out) return null;
      for (const line of out.split('\n')) {
        const ts = parseInt(line.trim().split(/\s+/)[1] || '0', 10);
        if (isFinite(ts) && ts > 0) return true;
      }
      return false;
    } catch { return null; }
  };
  // 1) wg show interfaces — lists active wg interfaces (e.g. wg3 wg5), verify UP and handshake
  try {
    const { stdout } = await execAsync('wg show interfaces 2>/dev/null', { timeout: 1500, encoding: 'utf-8' });
    const out = stdout.trim();
    if (out) {
      const ifaces = out.split(/\s+/).filter(Boolean);
      if (ifaces.length) {
        const upIfaces = (await Promise.all(ifaces.map(async i => ({ i, up: await isUp(i) })))).filter(x => x.up).map(x => x.i);
        if (upIfaces.length) {
          let chosen = upIfaces[0];
          for (const iface of upIfaces) {
            if (await hasHandshake(iface) === true) { chosen = iface; break; }
          }
          if (await hasHandshake(chosen) === false) return { active: false, interfaces: ifaces };
          return { active: true, interface: chosen, interfaces: ifaces };
        }
        return { active: false, interfaces: ifaces };
      }
    }
  } catch {}
  // 2) ip link show type wireguard — fallback when wg binary not permitted
  try {
    const { stdout } = await execAsync('ip -o link show type wireguard 2>/dev/null', { timeout: 1500, encoding: 'utf-8' });
    const out = stdout.trim();
    if (out) {
      const ifaces = out.split('\n').map(l => {
        const m = l.match(/^\d+:\s+([^:]+):/);
        return m ? m[1] : null;
      }).filter(Boolean) as string[];
      if (ifaces.length) {
        const upIfaces = (await Promise.all(ifaces.map(async i => ({ i, up: await isUp(i) })))).filter(x => x.up).map(x => x.i);
        if (upIfaces.length) {
          let chosen = upIfaces[0];
          for (const iface of upIfaces) {
            if (await hasHandshake(iface) === true) { chosen = iface; break; }
          }
          if (await hasHandshake(chosen) === false) return { active: false, interfaces: ifaces };
          return { active: true, interface: chosen, interfaces: ifaces };
        }
        return { active: false, interfaces: ifaces };
      }
    }
  } catch {}
  // 3) systemd wg-quick@* — only if device actually exists and is UP with handshake (not just active service)
  try {
    const { stdout } = await execAsync('systemctl list-units --type=service --all "wg-quick@*" --no-legend 2>/dev/null | grep -E "active"', { timeout: 1500, encoding: 'utf-8' });
    const out = stdout.trim();
    if (out) {
      const m = out.match(/wg-quick@([^\.\s]+)\.service/);
      if (m) {
        const iface = m[1];
        if (!(await isUp(iface))) return { active: false, interfaces: [iface] };
        if (await hasHandshake(iface) === false) return { active: false, interfaces: [iface] };
        return { active: true, interface: iface, interfaces: [iface] };
      }
    }
  } catch {}
  return { active: false, interfaces: [] };
}

export const handleDashboardSystemInfo = async () => {
  if (sysInfoCache && Date.now() - sysInfoCacheAt < SYSINFO_CACHE_MS) return sysInfoCache;
  const cpus = os.cpus();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  let diskTotal = 0, diskUsed = 0, diskFree = 0;
  try {
    const { stdout: dfOutput } = await execAsync("df -B1 / | tail -1", { timeout: 2000, encoding: 'utf-8' });
    const parts = dfOutput.trim().split(/\s+/);
    diskTotal = parseInt(parts[1], 10); diskUsed = parseInt(parts[2], 10); diskFree = parseInt(parts[3], 10);
  } catch {}
  const loadavg = os.loadavg();
  const vpn = await tryWireguard();
  const result = {
    hostname: os.hostname(),
    platform: `${os.platform()} ${os.release()}`,
    arch: os.arch(),
    uptime: os.uptime(),
    loadavg,
    cpu: { cores: cpus.length, usage: (loadavg[0] / cpus.length) * 100, loadavg },
    memory: { total: totalMem, used: usedMem, free: freeMem, usage: (usedMem / totalMem) * 100 },
    disk: { total: diskTotal, used: diskUsed, free: diskFree, usage: diskTotal > 0 ? (diskUsed / diskTotal) * 100 : 0 },
    vpn,
  };
  sysInfoCache = result;
  sysInfoCacheAt = Date.now();
  return result;
};

// Service definitions — healthUrl only where endpoint verified, systemdUnit is source of truth
type SvcDef = { name: string; category: string; priority: number; healthUrl?: string; pgrep?: string; systemdUnit?: string; versionCmd?: string; port?: number; description: string };
const SERVICE_DEFS: SvcDef[] = [
  { name: 'Hermes Gateway', category: 'User Services', priority: 1, pgrep: 'hermes', systemdUnit: 'hermes-gateway', port: undefined, description: 'Messaging gateway — systemd hermes-gateway.service' },
  { name: 'Capability Mesh', category: 'User Services', priority: 2, healthUrl: 'http://127.0.0.1:9000/health', pgrep: 'capability-mesh', systemdUnit: 'capability-mesh', port: 9000, description: 'Agent capability server :9000/health' },
  { name: 'Agent Ruler', category: 'User Services', priority: 3, healthUrl: 'http://127.0.0.1:4622/', pgrep: 'agent-ruler', systemdUnit: 'agent-ruler', port: 4622, versionCmd: 'agent-ruler --version', description: 'Deterministic confinement :4622' },
  { name: 'n8n', category: 'User Services', priority: 4, healthUrl: 'http://127.0.0.1:5678/healthz', pgrep: 'n8n', systemdUnit: 'n8n', port: 5678, description: 'Workflow automation :5678/healthz' },
  { name: 'Jaeger', category: 'User Services', priority: 5, healthUrl: 'http://127.0.0.1:16686/', systemdUnit: 'container-jaeger', port: 16686, description: 'Tracing UI :16686 (quadlet)' },
  { name: 'Versus Incident', category: 'User Services', priority: 6, systemdUnit: 'container-versus-incident', description: 'Versus incident container (quadlet)' },
  { name: 'SearxNG', category: 'User Services', priority: 7, healthUrl: 'http://127.0.0.1:8888/healthz', port: 8888, description: 'Local search :8888/healthz — podman if present' },
  { name: 'Ollama', category: 'User Services', priority: 8, healthUrl: 'http://127.0.0.1:11434/api/tags', pgrep: 'ollama serve', port: 11434, versionCmd: 'ollama --version', description: 'Local LLM :11434/api/tags' },
  { name: 'OpenViking', category: 'User Services', priority: 9, healthUrl: 'http://127.0.0.1:8322/health', pgrep: 'openviking', port: 8322, description: 'OpenViking :8322/health' },
  { name: 'Paseo Daemon', category: 'Paseo Stack', priority: 90, pgrep: 'Paseo Daemon', systemdUnit: 'paseo-daemon', port: 36279, versionCmd: 'paseo --version', description: 'Paseo daemon — systemd paseo-daemon.service + ps' },
  { name: 'OpenCode Watch', category: 'Paseo Stack', priority: 91, systemdUnit: 'opencode-error-watch', description: 'OpenCode error watcher' },
];

async function tryPid(pattern: string): Promise<number | undefined> {
  try {
    // avoid self-match: wrap first char in [x] trick, e.g. ollama -> [o]llama
    const safe = pattern.length ? `[${pattern[0]}]${pattern.slice(1)}` : pattern;
    const { stdout } = await execAsync(`pgrep -f "${safe}" 2>/dev/null | head -n1`, { timeout: 2000, encoding: 'utf-8' });
    const out = stdout.trim();
    const n = parseInt(out, 10); return isFinite(n) ? n : undefined;
  } catch { return undefined; }
}
async function tryUptime(pid: number): Promise<number | undefined> {
  try { const { stdout } = await execAsync(`ps -o etimes= -p ${pid} 2>/dev/null`, { timeout: 2000, encoding: 'utf-8' }); const s = parseInt(stdout.trim(), 10); return isFinite(s) ? s : undefined; } catch { return undefined; }
}
async function tryVersion(cmd: string): Promise<string | undefined> {
  try { const { stdout } = await execAsync(cmd + ' 2>&1 | head -n1', { timeout: 2000, encoding: 'utf-8' }); return stdout.trim().slice(0, 80) || undefined; } catch { return undefined; }
}
async function trySystemctl(unit: string): Promise<{ activeState?: string; subState?: string; restartCount?: number; memoryMb?: number; activeEnter?: string }> {
  try {
    const { stdout: out } = await execAsync(`systemctl --user show -p ActiveState -p SubState -p NRestarts -p MemoryCurrent -p ActiveEnterTimestamp ${unit} 2>/dev/null`, { timeout: 2000, encoding: 'utf-8' });
    const m: any = {};
    for (const line of out.split('\n')) {
      const [k,v] = line.split('=');
      if (k==='ActiveState') m.activeState = v.trim();
      if (k==='SubState') m.subState = v.trim();
      if (k==='NRestarts') m.restartCount = parseInt(v.trim(),10) || 0;
      if (k==='MemoryCurrent') { const n=parseInt(v.trim(),10); if(isFinite(n) && n>0) m.memoryMb = Math.round(n/1024/1024); }
      if (k==='ActiveEnterTimestamp') m.activeEnter = v.trim();
    }
    return m;
  } catch { return {}; }
}
async function tryPortListening(port: number): Promise<boolean> {
  try { await execAsync(`ss -tln 2>/dev/null | grep -q ":${port} "`, { timeout: 1500 }); return true; } catch { return false; }
}
async function tryLastLog(unit: string): Promise<string | undefined> {
  try { const { stdout } = await execAsync(`journalctl --user -u ${unit} --no-pager -n 1 2>/dev/null | tail -n1`, { timeout: 2000, encoding: 'utf-8' }); return stdout.trim().slice(0,120) || undefined; } catch { return undefined; }
}
async function tryLastAccess(unit: string | undefined, port: number | undefined, healthUrl: string | undefined): Promise<string | undefined> {
  // 1) journalctl short-iso single line lightweight 3s timeout
  if (unit) {
    try {
      const { stdout } = await execAsync(`journalctl --user -u ${unit} --no-pager -n 1 --output=short-iso 2>/dev/null | head -n1`, { timeout: 3000, encoding: 'utf-8' });
      const out = stdout.trim();
      if (out) {
        const m = out.match(/^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)/);
        if (m) {
          const d = new Date(m[1]);
          if (isFinite(d.getTime())) return d.toISOString();
        }
        // fallback: try Date parse of first token
        const first = out.split(/\s+/)[0];
        const d2 = new Date(first);
        if (isFinite(d2.getTime())) return d2.toISOString();
      }
    } catch {}
  }
  // 2) fallback to ActiveEnterTimestamp
  if (unit) {
    try {
      const { stdout } = await execAsync(`systemctl --user show -p ActiveEnterTimestamp ${unit} 2>/dev/null`, { timeout: 2000, encoding: 'utf-8' });
      const v = stdout.split('=')[1]?.trim();
      if (v && v !== 'n/a' && v !== '') {
        const d = new Date(v);
        if (isFinite(d.getTime())) return d.toISOString();
      }
    } catch {}
    // try InactiveEnterTimestamp as secondary fallback
    try {
      const { stdout } = await execAsync(`systemctl --user show -p InactiveEnterTimestamp ${unit} 2>/dev/null`, { timeout: 2000, encoding: 'utf-8' });
      const v = stdout.split('=')[1]?.trim();
      if (v && v !== 'n/a' && v !== '') {
        const d = new Date(v);
        if (isFinite(d.getTime())) return d.toISOString();
      }
    } catch {}
  }
  // 3) http services: curl -I Date header
  const url = healthUrl || (port ? `http://127.0.0.1:${port}/` : undefined);
  if (url) {
    try {
      const { stdout } = await execAsync(`curl -s -I --connect-timeout 2 --max-time 3 "${url}" 2>/dev/null | grep -i "^Date:" | head -n1`, { timeout: 4000, encoding: 'utf-8' });
      const hdr = stdout.trim();
      if (hdr) {
        const dateStr = hdr.replace(/^Date:\s*/i, '').trim();
        const d = new Date(dateStr);
        if (isFinite(d.getTime())) return d.toISOString();
      }
    } catch {}
  }
  return undefined;
}
function toRelative(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const ts = new Date(iso).getTime();
  if (!isFinite(ts)) return undefined;
  const diffMs = Date.now() - ts;
  if (diffMs < 0) return 'just now';
  const sec = Math.floor(diffMs / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d ago`;
  const mon = Math.floor(day / 30);
  if (mon < 12) return `${mon}mo ago`;
  return `${Math.floor(mon / 12)}y ago`;
}
async function curlHealth(url: string): Promise<{ ok: boolean; latencyMs?: number; body?: string; httpCode?: string }> {
  const start = Date.now();
  try {
    const [bodyRes, codeRes] = await Promise.all([
      execAsync(`curl -s --connect-timeout 2 --max-time 3 "${url}" 2>/dev/null | head -c 4000`, { timeout: 4000, encoding: 'utf-8' }).catch(() => ({ stdout: '' })),
      execAsync(`curl -s -o /dev/null -w "%{http_code}" --connect-timeout 2 --max-time 3 "${url}" 2>/dev/null`, { timeout: 4000, encoding: 'utf-8' }).catch(() => ({ stdout: '' })),
    ]);
    const body = bodyRes.stdout;
    const latencyMs = Date.now() - start;
    const code = codeRes.stdout.trim();
    const ok = code.startsWith('2');
    if (ok) return { ok: true, latencyMs, body: body.slice(0, 500), httpCode: code };
    return { ok: false, latencyMs, body: body.slice(0, 300), httpCode: code };
  } catch {
    return { ok: false, latencyMs: Date.now() - start };
  }
}

export const handleDashboardServices = async () => {
  if (servicesCache && Date.now() - servicesCacheAt < SERVICES_CACHE_MS) return servicesCache;
  const nowIso = new Date().toISOString();
  const services:any[] = [];
  for (const svc of SERVICE_DEFS) {
    let status: 'running'|'stopped'|'error'|'failed' = 'stopped';
    let latencyMs: number | undefined;
    let body: string | undefined;
    let httpCode: string | undefined;
    let pid: number | undefined;
    let uptime: number | undefined;
    let version: string | undefined;
    let details = svc.description;
    const sys = svc.systemdUnit ? await trySystemctl(svc.systemdUnit) : {};
    const isSystemdActive = sys.activeState === 'active' && sys.subState === 'running';
    const listening = svc.port ? await tryPortListening(svc.port) : undefined;
    const lastLog = svc.systemdUnit ? await tryLastLog(svc.systemdUnit) : undefined;

    // 1) curl health check if available — primary for http services
    if (svc.healthUrl) {
      const r = await curlHealth(svc.healthUrl);
      latencyMs = r.latencyMs;
      body = r.body;
      httpCode = r.httpCode;
      if (r.ok) {
        status = 'running';
        if (body && body.includes('"status":"degraded"')) details = `degraded • ${latencyMs}ms`;
        else if (svc.name==='n8n' && body && body.includes('"status":"ok"')) details = `healthz ok • ${latencyMs}ms`;
        else details = `health ${httpCode} • ${latencyMs}ms`;
        // Capability Mesh degraded still counts as running but mark note
        if (svc.name==='Capability Mesh' && body) {
          try { const j=JSON.parse(body); if(j.status) details = `${j.status} • ${latencyMs}ms${j.uptime?` • up ${String(j.uptime).slice(0,12)}`:''}`; } catch {}
        }
        if (svc.name==='Ollama' && body) {
          try { const j=JSON.parse(body); const c=Array.isArray(j.models)?j.models.length:0; details = `${c} models • ${latencyMs}ms`; } catch {}
        }
      } else {
        // health failed — fall through to systemd/pgrep, do not yet mark stopped
        details = `no healthz (${httpCode||'no conn'})`;
      }
    }
    // 2) systemd is source of truth when health missing or failed
    if (status !== 'running') {
      if (isSystemdActive) {
        status = 'running';
        const portInfo = listening===true? `:${svc.port} listening` : listening===false? `:${svc.port} not listening` : '';
        details = [ 'systemd active', portInfo ].filter(Boolean).join(' • ');
        if (sys.memoryMb) details += ` • ${sys.memoryMb}MB`;
        if (sys.restartCount) details += ` • restarts ${sys.restartCount}`;
      } else if (svc.pgrep) {
        const foundPid = await tryPid(svc.pgrep);
        // pgrep-only counts as running only if port listening or no healthUrl (avoids self-match false positive)
        const pgrepValid = foundPid && (svc.healthUrl ? listening===true : true);
        if (pgrepValid) { pid = foundPid; status = 'running'; details = `pid ${pid} • no systemd`; }
        else if (foundPid) { pid = foundPid; /* keep stopped but record pid for debug */ }
      }
      if (status!=='running' && svc.name==='SearxNG') {
        // SearxNG fallback via podman only if health failed
        try { await execAsync('podman ps --format "{{.Names}}" 2>/dev/null | grep -qi searxng', { timeout: 1500 }); status='running'; details='container running'; } catch {}
      }
      // if systemd says inactive and no pid and health failed => stopped
      if (status!=='running') {
        status = sys.activeState==='failed' ? 'failed' : 'stopped';
        if (sys.activeState) details = `${sys.activeState}/${sys.subState||''} • ${details}`.slice(0,80);
      }
    } else {
      // running via health — still collect systemd metrics + pid
      if (svc.pgrep) pid = await tryPid(svc.pgrep);
      if (sys.memoryMb) details += ` • ${sys.memoryMb}MB`;
      if (sys.restartCount) details += ` • restarts ${sys.restartCount}`;
      if (listening===false) details += ` • port ${svc.port} not listening`;
    }
    if (!pid && svc.pgrep) pid = await tryPid(svc.pgrep);
    if (pid) uptime = await tryUptime(pid);
    if (!uptime && sys.activeEnter) {
      const d = new Date(sys.activeEnter).getTime();
      if (isFinite(d) && d>0) uptime = Math.floor((Date.now()-d)/1000);
    }
    if (svc.versionCmd) version = await tryVersion(svc.versionCmd);
    const lastAccess = await tryLastAccess(svc.systemdUnit, svc.port, svc.healthUrl);
    const lastAccessRelative = toRelative(lastAccess);

    services.push({
      name: svc.name,
      status,
      category: svc.category,
      details,
      description: svc.description,
      pid,
      uptime,
      version,
      healthUrl: svc.healthUrl,
      latencyMs,
      httpCode,
      lastCheck: nowIso,
      priority: svc.priority,
      systemdActive: sys.activeState ? `${sys.activeState}/${sys.subState}` : undefined,
      restartCount: sys.restartCount,
      memoryMb: sys.memoryMb,
      listening: svc.port ? (listening ? `:${svc.port} listening` : `:${svc.port} not listening`) : undefined,
      port: svc.port,
      lastLog,
      checkCmd: svc.healthUrl ? `curl -s ${svc.healthUrl}` : svc.systemdUnit ? `systemctl --user is-active ${svc.systemdUnit}` : svc.pgrep ? `pgrep -f "${svc.pgrep}"` : '',
      lastAccess,
      lastAccessRelative,
    });
  }
  // Sort by priority (user-facing first, Paseo Stack last)
  services.sort((a,b)=>(a.priority||99)-(b.priority||99));
  // Detect failed systemd units not already covered
  try {
    const { stdout: failed } = await execAsync('systemctl --user list-units --type=service --state=failed --no-legend --no-pager 2>/dev/null | head -n 5', { timeout: EXEC_TIMEOUT, encoding: 'utf-8' });
    const trimmed = failed.trim();
    if (trimmed) {
      for (const line of trimmed.split('\n')) {
        if (!line.trim()) continue;
        const name = line.trim().split(/\s+/)[0].replace('.service','').replace('●','').trim();
        if (!services.find(s=>s.name.toLowerCase().includes(name.toLowerCase()))) {
          services.push({ name, status: 'failed', details: 'Systemd failed unit', category: 'System', priority: 99, lastCheck: nowIso });
        }
      }
    }
  } catch {}
  servicesCache = services;
  servicesCacheAt = Date.now();
  return services;
};

export const handleDashboardSystemServices = async () => {
  try {
    const { stdout: out } = await execAsync('systemctl --user list-units --type=service --no-pager --no-legend 2>/dev/null | head -n 50', { timeout: EXEC_TIMEOUT, encoding: 'utf-8' });
    return out.split('\n').filter(l=>l.trim() && !l.trim().startsWith('●')).map(line => {
      const parts = line.trim().split(/\s+/);
      const name = parts[0].replace('.service','');
      const load = parts[1] || 'unknown';
      const active = parts[2] || 'unknown';
      const sub = parts[3] || 'unknown';
      const desc = parts.slice(4).join(' ') || '';
      if (name.length > 30 && /^[0-9a-f-]+$/.test(name)) return null as any;
      let category = 'System';
      if (['paseo','ollama','hermes','capability','agent-ruler','openviking','searxng','mesh'].some(k=>name.includes(k))) category='Paseo Stack';
      else if (['container','podman','docker'].some(k=>name.includes(k))) category='Containers';
      else if (['n8n','opencode'].some(k=>name.includes(k))) category='Automation';
      return { name, load, active, sub, description: desc, category };
    }).filter(Boolean) as any;
  } catch { return []; }
};

export const handleDashboardRestartService = async (input: { name: string }) => {
  const { name } = input;
  try {
    const map: Record<string,string> = {
      'Paseo Daemon': 'paseo daemon restart',
      'Ollama': 'systemctl --user restart ollama 2>/dev/null || ollama serve &',
      'Hermes Gateway': 'systemctl --user restart hermes-gateway',
      'Capability Mesh': 'systemctl --user restart capability-mesh',
      'Agent Ruler': 'systemctl --user restart agent-ruler',
      'n8n': 'systemctl --user restart n8n',
      'OpenCode Watch': 'systemctl --user restart opencode-error-watch',
      'Jaeger': 'systemctl --user restart container-jaeger',
      'Versus Incident': 'systemctl --user restart container-versus-incident',
      'SearxNG': 'podman restart searxng 2>/dev/null || systemctl --user restart container-searxng',
    };
    const cmd = map[name] || `systemctl --user restart ${name}`;
    await execAsync(cmd, { timeout: EXEC_TIMEOUT });
    return { success: true, message: `${name} restarted` };
  } catch (e:any) { return { success: false, message: `Failed: ${e.message}` }; }
};

export const handleDashboardContainers = async () => {
  const containers:any[] = [];
  const tryRuntime = async (runtime: string): Promise<string | null> => {
    try {
      await execAsync(`${runtime} --version`, { timeout: EXEC_TIMEOUT });
      const { stdout } = await execAsync(`${runtime} ps -a --format "{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}"`, { timeout: EXEC_TIMEOUT, encoding: 'utf-8' });
      return stdout;
    } catch { return null; }
  };
  let output = await tryRuntime('docker'); if (output===null) output = await tryRuntime('podman'); if (output===null) return containers;
  for (const line of output.trim().split('\n')) {
    if (!line) continue;
    const [name, image, status, ports] = line.split('\t');
    let st:'running'|'stopped'|'error'='stopped'; if (status.startsWith('Up')) st='running'; else if (status.includes('Error')||status.includes('Restarting')) st='error';
    containers.push({ name, image, status: st, ports: ports?ports.split(', '):[] });
  }
  return containers;
};

export const handleDashboardContainerAction = async (input:{name:string, action:string}) => {
  try {
    let rt: string;
    try { await execAsync('docker --version', {timeout:EXEC_TIMEOUT}); rt = 'docker'; } catch { rt = 'podman'; }
    await execAsync(`${rt} ${input.action} ${input.name}`, { timeout: EXEC_TIMEOUT });
    return { success:true, message: `${input.action} ${input.name} ok` };
  } catch(e:any){ return {success:false, message:e.message}; }
};

export const handleDashboardGpu = async () => {
  try {
    const { stdout: output } = await execAsync('nvidia-smi --query-gpu=name,driver_version,memory.total,memory.used,memory.free,temperature.gpu,utilization.gpu --format=csv,noheader,nounits', { timeout: EXEC_TIMEOUT, encoding: 'utf-8' });
    const [name, driver, vramTotal, vramUsed, vramFree, temperature, utilization] = output.trim().split(', ');
    return { available: true, name, driver, vram: { total: parseInt(vramTotal,10), used: parseInt(vramUsed,10), free: parseInt(vramFree,10) }, temperature: parseInt(temperature,10), utilization: parseInt(utilization,10) };
  } catch { return { available: false }; }
};

export const handleDashboardOllama = async () => {
  try {
    await execAsync('pgrep -f "ollama serve"', { timeout: EXEC_TIMEOUT });
    const { stdout } = await execAsync('ollama list', { timeout: EXEC_TIMEOUT, encoding: 'utf-8' });
    const lines = stdout.trim().split('\n').slice(1);
    const models = lines.filter(l=>l.trim()).map(line => { const [name,size,modified]=line.split(/\s+/); return { name, size: parseInt(size,10)||0, modified }; });
    return { status: 'running', models, vramUsed: 0 };
  } catch { return { status: 'stopped', models: [] }; }
};

export const handleDashboardLogs = async (input: { source: string; lines: number; filter?: string }) => {
  const { source, lines, filter } = input;
  try {
    let cmd=''; switch(source){ case 'daemon': cmd=`tail -n ${lines} ~/.paseo/daemon.log`; break; case 'system': cmd=`journalctl --user -n ${lines} --no-pager 2>/dev/null | tail -n ${lines}`; break; case 'custom': cmd=`tail -n ${lines} /var/log/syslog 2>/dev/null | tail -n ${lines}`; break; default: return []; }
    if (filter) cmd+=` | grep -i "${filter.replace(/"/g,'')}"`;
    const { stdout } = await execAsync(cmd, { timeout: EXEC_TIMEOUT, encoding: 'utf-8' });
    return stdout.trim().split('\n').filter(Boolean).map(line => {
      let level:'info'|'warn'|'error'|'debug'='info'; const low=line.toLowerCase(); if(low.includes('error')||low.includes('failed')) level='error'; else if(low.includes('warn')) level='warn'; else if(low.includes('debug')) level='debug';
      return { timestamp: new Date().toISOString(), level, message: line.slice(0,500) };
    });
  } catch { return []; }
};

export const handleDashboardSchedules = async () => {
  try {
    const { stdout } = await execAsync('paseo schedule ls --format json 2>/dev/null', { timeout: EXEC_TIMEOUT, encoding: 'utf-8' });
    const arr = JSON.parse(stdout);
    return arr.map((s:any)=>({ id: s.id||s.ID, name: s.name||s.Name, cron: s.cron||s.expression||s.cadence||'', timezone: s.timezone||s.tz||'', status: s.status||s.Status||'active', nextRun: s.nextRun||s.next_run||s.nextRunAt||'', target: s.target||'' }));
  } catch { return []; }
};

export const handleDashboardToggleSchedule = async (input:{id:string, action:string}) => {
  try {
    let cmd=''; if (input.action==='pause') cmd=`paseo schedule pause ${input.id}`; else if (input.action==='resume') cmd=`paseo schedule resume ${input.id}`; else if (input.action==='run') cmd=`paseo schedule run ${input.id}`;
    await execAsync(cmd, { timeout: EXEC_TIMEOUT });
    return { success:true, message: `${input.action} ${input.id} ok` };
  } catch(e:any){ return {success:false, message:e.message}; }
};

export const handleDashboardWorkspaces = async () => {
  try {
    const { stdout } = await execAsync('paseo workspace ls --format json 2>/dev/null | head -c 20000', { timeout: EXEC_TIMEOUT, encoding: 'utf-8' });
    const arr = JSON.parse(stdout);
    return arr.slice(0,20).map((w:any)=>({ id: w.id||w.ID||w.workspaceId, name: w.name||w.title||w.id, project: w.project||w.projectId||'', status: w.status||'', branch: w.branch||w.name||'' }));
  } catch {
    try {
      const { stdout } = await execAsync('paseo workspace ls 2>/dev/null | head -n 30', { timeout: EXEC_TIMEOUT, encoding: 'utf-8' });
      return stdout.split('\n').slice(1,10).filter(Boolean).map(l=>({ id:l.split(/\s+/)[0], name:l.split(/\s+/)[1]||l, project:'', status:'', branch:'' }));
    } catch { return []; }
  }
};


export const handleDashboardTasks = async (input:{filter?:string}) => {
  try {
    const filter = input?.filter || "pending";
    const bin = (()=>{ for(const b of ["/home/x/.local/bin/task","/usr/bin/task","task"]){ try{ if(b==="task"||require("fs").existsSync(b)) return b;}catch{} } return "task"; })();
    const { stdout } = await execAsync(`${bin} export 2>&1`, { encoding:"utf-8", timeout:8000 });
    const out = stdout;
    const idx = out.indexOf("[");
    const arr = JSON.parse(idx>=0 ? out.slice(idx) : out);
    let filtered = arr;
    if (filter==="pending") filtered = arr.filter((x:any)=>x.status==="pending");
    filtered.sort((a:any,b:any)=>(b.urgency||0)-(a.urgency||0));
    const tasks = filtered.slice(0,30).map((r:any)=>({ id: r.id||0, uuid:String(r.uuid||""), description:String(r.description||""), project:r.project?String(r.project):undefined, status:String(r.status||"pending"), urgency:r.urgency, priority:r.priority?String(r.priority):undefined, tags:Array.isArray(r.tags)?r.tags.map(String):undefined, due:r.due?String(r.due):undefined }));
    return { tasks };
  } catch(e:any){ return { tasks: [] }; }
};

export const handleDashboardTaskAdd = async (input:{description:string, project?:string, priority?:string, due?:string}) => {
  try {
    const bin = (()=>{ for(const b of ["/home/x/.local/bin/task","/usr/bin/task","task"]){ try{ if(b==="task"||require("fs").existsSync(b)) return b;}catch{} } return "task"; })();
    let cmd = `${bin} add`;
    if (input.project) cmd += ` project:${input.project.replace(/[^a-zA-Z0-9._-]/g,"")}`;
    if (input.priority) cmd += ` priority:${input.priority}`;
    if (input.due) cmd += ` due:${input.due}`;
    // escape description for shell
    const esc = input.description.replace(/'/g, "'\\''");
    cmd += ` '${esc}' 2>&1`;
    await execAsync(cmd, { encoding:"utf-8", timeout:8000 });
    return { success:true, message:"added" };
  } catch(e:any){ return { success:false, message:e.message.slice(0,200) }; }
};

export const handleDashboardTaskDone = async (input:{uuid:string}) => {
  try {
    const bin = (()=>{ for(const b of ["/home/x/.local/bin/task","/usr/bin/task","task"]){ try{ if(b==="task"||require("fs").existsSync(b)) return b;}catch{} } return "task"; })();
    await execAsync(`${bin} ${input.uuid} done 2>&1`, { encoding:"utf-8", timeout:8000 });
    return { success:true, message:"done" };
  } catch(e:any){ return { success:false, message:e.message }; }
};



export const handleDashboardAgents = async () => {
  try {
    const { stdout } = await execAsync('paseo ls --format json 2>/dev/null | head -c 100000', { encoding:"utf-8", timeout:8000 });
    const arr = JSON.parse(stdout);
    return arr.slice(0,30).map((a:any)=>({
      id: String(a.id||a.ID||""),
      title: a.title||a.name||null,
      provider: String(a.provider||""),
      model: a.model||null,
      status: String(a.status||"unknown"),
      workspaceId: String(a.workspaceId||a.workspace||""),
      cwd: a.cwd||"",
      createdAt: String(a.createdAt||a.created_at||new Date().toISOString()),
      updatedAt: String(a.updatedAt||a.updatedAt||a.createdAt||new Date().toISOString()),
      requiresAttention: !!a.requiresAttention,
    }));
  } catch { return []; }
};



export const handleDashboardSpeak = async (input:{text:string}) => {
  // Re-enabled 2026-10-07: playback now goes through host client.playAudio (Paseo >= 0.11),
  // which works on web + mobile — the old disable ("never worked on mobile") no longer applies.
  const text = (input.text||"").replace(/[#*_`>\-\[\]]/g," ").replace(/\s+/g," ").slice(0,3600);
  if(!text.trim()) return { success:false, message:"empty text" };
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const tmp = path.join(os.tmpdir(), `tts_${Date.now()}_${Math.random().toString(36).slice(2)}.wav`);
  try {
    // Fix: resolve piper model with fallback chain (was hardcoded /tmp/en_US-amy-medium.onnx missing)
    const candidates = [
      `${os.homedir()}/.piper-voices/en_US-lessac-medium.onnx`,
      `${os.homedir()}/.piper-voices/en_US-lessac-low.onnx`,
      "/tmp/en_US-amy-medium.onnx",
      "/tmp/en_US-lessac-medium.onnx",
    ];
    let model: string | null = null;
    for (const c of candidates) { if (fs.existsSync(c)) { model = c; break; } }
    if(!model){
      return { success:false, message:`piper model not found (checked: ${candidates.join(", ")}) - run: curl -Lo ~/.piper-voices/en_US-lessac-medium.onnx https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx` };
    }
    // speed -> length_scale (1 / speed), default 1.25 -> 0.8
    let speed = 1.25;
    try { const cfg = JSON.parse(fs.readFileSync(`${os.homedir()}/.paseo/config.json`, "utf-8")); speed = cfg?.features?.voiceMode?.tts?.speed || 1.25; } catch {}
    const lengthScale = speed ? (1 / speed).toFixed(3) : "0.800";
    const escText = text.replace(/"/g, "").replace(/\$/g," ").replace(/`/g,"").replace(/\n/g," ").slice(0,3600);
    const txtFile = tmp + ".txt";
    fs.writeFileSync(txtFile, escText, "utf-8");
    const cmd = `cat ${txtFile} | python3 -m piper --model ${model} --output_file ${tmp} --length_scale ${lengthScale} 2>&1`;
    await execAsync(cmd, { timeout:25000, encoding:"utf-8" });
    try{ fs.unlinkSync(txtFile); }catch{}
    if(!fs.existsSync(tmp)) return { success:false, message:"piper failed - no wav" };
    const buf = fs.readFileSync(tmp);
    fs.unlinkSync(tmp);
    return { success:true, audioBase64: buf.toString("base64"), mimeType:"audio/wav", message:"ok via piper local (paseo-speak like)" };
  } catch(e:any){
    try{ if(fs.existsSync(tmp)) fs.unlinkSync(tmp); }catch{}
    try{ if(fs.existsSync(tmp+".txt")) fs.unlinkSync(tmp+".txt"); }catch{}
    return { success:false, message:"TTS failed: "+String(e.message||e).slice(0,200) };
  }
};

export const handleDashboardAutopilot = async () => {
  const fs = require("fs");
  const path = require("path");
  let committed_line = 0;
  let states: Record<string,number> = {};
  let tasks:any[] = [];
  let journalTail:any[] = [];
  let needHuman = 0;
  let blockedAlerts = 0;
  let updatedAt = new Date().toISOString();
  try {
    const statePath = "/run/media/x/2BFD-AF42/agents/memory/events/autopilot-state.json";
    if (fs.existsSync(statePath)) {
      const s = JSON.parse(fs.readFileSync(statePath, "utf-8"));
      committed_line = s.committed_line || 0;
      const c:any = {};
      for (const v of Object.values(s.tasks||{} as any)) {
        const st = (v as any).status || "UNKNOWN";
        c[st] = (c[st]||0)+1;
      }
      states = c;
      updatedAt = fs.statSync(statePath).mtime.toISOString();
      tasks = Object.entries(s.tasks||{}).slice(0,20).map(([k,v]:any)=>({
        key: String(k),
        status: String(v.status||"UNKNOWN"),
        desc: v.desc ? String(v.desc).slice(0,120) : v.task_id ? String(v.task_id) : "",
        attempts: v.attempts||0,
        dispatches: v.dispatches||0,
        stuck: !!v.stuck_flagged,
        since: v.since||0,
      }));
    }
  } catch(e){ }
  try {
    const { stdout } = await execAsync("/home/x/.local/bin/task rc.json.array=on status:pending +need-human export 2>&1 | head -c 20000", { encoding:"utf-8", timeout:5000 });
    const idx = stdout.indexOf("[");
    if(idx>=0){ const arr=JSON.parse(stdout.slice(idx)); needHuman = arr.length; }
  } catch{}
  try {
    const jPath = "/run/media/x/2BFD-AF42/agents/memory/events/auto-journal.jsonl";
    if (fs.existsSync(jPath)) {
      const lines = fs.readFileSync(jPath,"utf-8").trim().split("\n").slice(-20);
      journalTail = lines.map((l:string)=>{ try{ const j=JSON.parse(l); return { ts:String(j.ts||""), event:String(j.event||""), line: j.line, task_id: j.task_id||null }; } catch{ return { ts:"", event:l.slice(0,30), line:0, task_id:null }; } });
      blockedAlerts = (fs.readFileSync(jPath,"utf-8").match(/ALERT_BLOCKED/g)||[]).length;
    }
  } catch{}
  return { committed_line, states, needHuman, blockedAlerts, tasks, journalTail, updatedAt };
};

export const handleDashboardPrograms = async () => {
  try {
    // Load tasks
    let tasks:any[] = [];
    try {
      const bin = (()=>{ for(const b of ["/home/x/.local/bin/task","/usr/bin/task","task"]){ try{ if(b==="task"||require("fs").existsSync(b)) return b;}catch{} } return "task"; })();
      const { stdout } = await execAsync(`${bin} export 2>&1`, { encoding:"utf-8", timeout:8000 });
      const idx = stdout.indexOf("[");
      tasks = JSON.parse(idx>=0 ? stdout.slice(idx) : stdout);
    } catch {}
    // Load paseo projects
    let projects:any[] = [];
    try {
      const { stdout } = await execAsync('paseo project ls --format json 2>/dev/null | head -c 30000', { encoding:"utf-8", timeout:8000 });
      projects = JSON.parse(stdout);
    } catch {
      try {
        const { stdout } = await execAsync('paseo project ls 2>/dev/null | head -n 30', { encoding:"utf-8", timeout:8000 });
        projects = stdout.split("\n").slice(1).filter(Boolean).map((l:string)=>{ const p=l.trim().split(/\s+/); return { id:p[0], name:p[1]||p[0], path:p[2]||"" }; });
      } catch {}
    }
    // Load workspaces
    let workspaces:any[] = [];
    try {
      const { stdout } = await execAsync('paseo workspace ls --format json 2>/dev/null | head -c 30000', { encoding:"utf-8", timeout:8000 });
      workspaces = JSON.parse(stdout);
    } catch {}
    // Load agents for counts
    let agents:any[] = [];
    try {
      const { stdout } = await execAsync('paseo ls --format json 2>/dev/null | head -c 30000', { encoding:"utf-8", timeout:8000 });
      agents = JSON.parse(stdout);
    } catch {}

    // Distinct project names from tasks + paseo projects
    const taskProjects = new Set<string>(tasks.map((x:any)=> x.project).filter(Boolean));
    const allNames = new Set<string>([...taskProjects, ...projects.map((p:any)=> p.name || p.id).filter(Boolean)]);
    // also add a few known manual projects
    if (allNames.size===0) allNames.add("global");

    const programs = Array.from(allNames).slice(0,12).map(name=>{
      const projTasks = tasks.filter((x:any)=> x.project===name);
      const pending = projTasks.filter((x:any)=> x.status==="pending").length;
      const completed = projTasks.filter((x:any)=> x.status==="completed").length;
      const total = projTasks.length || 0;
      const progress = total ? Math.round((completed/total)*100) : 0;
      const ws = workspaces.filter((w:any)=> (w.project||w.projectId||"").includes(name) || (w.name||"").includes(name) ).length;
      // agents per project approximate by cwd contains project name
      const ag = agents.filter((a:any)=> (a.cwd||"").toLowerCase().includes(name.toLowerCase()) || (a.title||"").toLowerCase().includes(name.toLowerCase()) );
      const projMeta = projects.find((p:any)=> (p.name===name || p.id===name));
      return {
        name,
        projectId: projMeta?.id || undefined,
        path: projMeta?.path || undefined,
        total,
        pending,
        completed,
        progress,
        workspaces: ws,
        agents: { total: ag.length, running: ag.filter((a:any)=>a.status==="running").length }
      };
    });
    // sort by pending desc, then progress asc (most work left first)
    programs.sort((a,b)=> (b.pending - a.pending) || (a.progress - b.progress));
    return programs;
  } catch { return []; }
};


export const handleDashboardBrief = async (input?: { name?: string }) => {
  let morningDigest = "";
  let techBrief = "";
  let updatedAt = new Date().toISOString();
  try {
    const fs = require("fs");
    const mdPath = require("os").homedir() + "/.local/state/schedule-logs/morning-digest.md";
    if (fs.existsSync(mdPath)) {
      morningDigest = fs.readFileSync(mdPath, "utf-8").slice(0,8000);
      const stat = fs.statSync(mdPath);
      updatedAt = stat.mtime.toISOString();
    } else {
      morningDigest = "# Morning digest\nNo digest yet — run morning-digest.sh";
    }
  } catch(e:any){ morningDigest = `Error reading digest: ${e.message}`; }
  try {
    const fs = require("fs");
    const techPath = "/home/x/wiki-vault/wiki/synthesis/tech-briefings.md";
    if (fs.existsSync(techPath)) {
      const full = fs.readFileSync(techPath, "utf-8");
      techBrief = full.slice(0,5000);
    } else {
      techBrief = "Tech briefings not found";
    }
  } catch(e:any){ techBrief = `Error: ${e.message}`; }
  let weeklyBrief = "";
  try {
    const fs2 = require("fs");
    const weeklyPath = "/home/x/wiki-vault/wiki/synthesis/friday-brief-2026-09-05.md";
    if (fs2.existsSync(weeklyPath)) {
      weeklyBrief = fs2.readFileSync(weeklyPath, "utf-8").slice(0,6000);
    } else {
      weeklyBrief = "# Weekly Brief\nNo weekly brief yet — check Friday brief synthesis";
    }
  } catch(e:any){ weeklyBrief = `Error: ${e.message}`; }
  // availableBriefs: scan synthesis + schedule-logs for *brief*.md / digest md
  let availableBriefs: { id:string; name:string; path:string; modified?:string; preview?:string }[] = [];
  try {
    const fs3 = require("fs");
    const path3 = require("path");
    const scanDirs = ["/home/x/wiki-vault/wiki/synthesis", require("os").homedir()+"/.local/state/schedule-logs"];
    for (const dir of scanDirs) {
      try {
        if (!fs3.existsSync(dir)) continue;
        const files = fs3.readdirSync(dir);
        for (const f of files) {
          const lower = f.toLowerCase();
          if (!(lower.includes("brief") || lower.includes("digest") || lower.includes("synthesis"))) continue;
          if (!lower.endsWith(".md")) continue;
          const fullPath = path3.join(dir, f);
          try {
            const stat = fs3.statSync(fullPath);
            const raw = fs3.readFileSync(fullPath, "utf-8");
            const preview = raw.slice(0,180).replace(/\n/g," ").slice(0,120);
            const id = f.replace(/\.md$/,"");
            availableBriefs.push({ id, name: f.replace(/\.md$/,"").replace(/[-_]/g," "), path: fullPath, modified: stat.mtime.toISOString(), preview });
          } catch {}
        }
      } catch {}
    }
    // dedup by id, sort by modified desc
    const seen = new Set<string>();
    availableBriefs = availableBriefs.filter(b=> { if(seen.has(b.id)) return false; seen.add(b.id); return true; }).sort((a,b)=> (b.modified||"").localeCompare(a.modified||""));
    availableBriefs = availableBriefs.slice(0,12);
  } catch {}
  // selectedBrief if input.name requested
  let selectedBrief: { id:string; name:string; content:string; modified?:string } | null = null;
  if (input?.name) {
    try {
      const fs4 = require("fs");
      const cand = availableBriefs.find(b=> b.id===input.name || b.name===input.name);
      const targetPath = cand?.path || (fs4.existsSync(input.name) ? input.name : null);
      if (targetPath && fs4.existsSync(targetPath)) {
        const content = fs4.readFileSync(targetPath, "utf-8").slice(0,8000);
        const stat = fs4.statSync(targetPath);
        selectedBrief = { id: cand?.id || input.name, name: cand?.name || input.name, content, modified: stat.mtime.toISOString() };
      } else {
        selectedBrief = { id: input.name, name: input.name, content: `Brief not found: ${input.name}`, modified: undefined };
      }
    } catch(e:any){ selectedBrief = { id: input.name, name: input.name, content: `Error: ${e.message}`, modified: undefined }; }
  }
  return { morningDigest, techBrief, weeklyBrief, updatedAt, availableBriefs, selectedBrief };
};

export const handleDashboardComfyuiStats = async () => {
  const COMFY_URL = process.env.COMFYUI_BASE_URL || "http://127.0.0.1:8188";
  const OUTPUT_DIR = "/run/media/x/2BFD-AF42/data/comfyui/output";
  const CURL_TIMEOUT = 3;
  // Try live API first - parallel curls to /history + /queue (faster than sequential)
  try {
    const [histResult, qResult] = await Promise.all([
      execAsync(`curl -s --connect-timeout ${CURL_TIMEOUT} --max-time ${CURL_TIMEOUT} ${COMFY_URL}/history 2>/dev/null | head -c 50000`, { timeout: 4000, encoding: "utf-8" }).catch(() => ({ stdout: '' })),
      execAsync(`curl -s --connect-timeout ${CURL_TIMEOUT} --max-time ${CURL_TIMEOUT} ${COMFY_URL}/queue 2>/dev/null | head -c 20000`, { timeout: 4000, encoding: "utf-8" }).catch(() => ({ stdout: '' })),
    ]);
    const histRaw = histResult.stdout.trim();
    const qRaw = qResult.stdout.trim();
    if (histRaw && histRaw.startsWith("{")) {
      const hist = JSON.parse(histRaw);
      const keys = Object.keys(hist);
      const totalRuns = keys.length;
      let queueRemaining = 0;
      try {
        if (qRaw && qRaw.startsWith("{")) {
          const q = JSON.parse(qRaw);
          const pending = Array.isArray(q.queue_running) ? q.queue_running.length : 0;
          const queued = Array.isArray(q.queue_pending) ? q.queue_pending.length : 0;
          queueRemaining = pending + queued;
        }
      } catch {}
      // lastRunAt and dailyRuns from history timestamps
      let lastRunAt: string | null = null;
      let dailyRuns = 0;
      const now = Date.now();
      const dayMs = 24 * 60 * 60 * 1000;
      let latestTs = 0;
      for (const k of keys) {
        const v: any = hist[k];
        // ComfyUI history entries may have timestamp or prompt/ status
        const ts = v?.timestamp ? Number(v.timestamp) : 0;
        // timestamp may be seconds or ms; normalize
        const ms = ts > 1e12 ? ts : ts > 1e10 ? ts : ts * 1000;
        if (ms > latestTs) { latestTs = ms; lastRunAt = new Date(ms).toISOString(); }
        if (ms && now - ms < dayMs) dailyRuns++;
      }
      // if no timestamps, fallback to filesystem mtime still for daily
      if (!lastRunAt && totalRuns > 0) {
        try {
          const files = fs.readdirSync(OUTPUT_DIR).filter((f:string)=>!f.startsWith("_output") && !f.startsWith("."));
          if (files.length) {
            const stats = files.map((f:string)=>{ try{ const s=fs.statSync(OUTPUT_DIR+"/"+f); return { name:f, mtime:s.mtimeMs }; } catch{ return null; } }).filter(Boolean) as any[];
            stats.sort((a:any,b:any)=>b.mtime-a.mtime);
            if (stats[0]) lastRunAt = new Date(stats[0].mtime).toISOString();
          }
        } catch {}
      }
      return { totalRuns, queueRemaining, lastRunAt, dailyRuns, status: "running" as const, recentOutputs: [] };
    }
  } catch {}
  // Fallback: filesystem scan of output dir (ComfyUI not running)
  try {
    if (!fs.existsSync(OUTPUT_DIR)) return { totalRuns: 0, queueRemaining: 0, lastRunAt: null, dailyRuns: 0, status: "unavailable" as const, recentOutputs: [] };
    const files = fs.readdirSync(OUTPUT_DIR).filter((f:string)=>{
      if (f.startsWith("_output") || f.startsWith(".")) return false;
      try { const p = OUTPUT_DIR+"/"+f; const s=fs.statSync(p); return s.isFile() || s.isDirectory(); } catch { return false; }
    });
    // count only files (flatten subdirs one level)
    let allFiles: { name:string, mtimeMs:number, mtimeIso:string }[] = [];
    for (const f of files) {
      const p = OUTPUT_DIR + "/" + f;
      try {
        const s = fs.statSync(p);
        if (s.isFile()) allFiles.push({ name:f, mtimeMs:s.mtimeMs, mtimeIso:s.mtime.toISOString() });
        else if (s.isDirectory()) {
          try {
            const sub = fs.readdirSync(p);
            for (const sf of sub) {
              const sp = p + "/" + sf;
              try { const ss=fs.statSync(sp); if(ss.isFile()) allFiles.push({ name: f+"/"+sf, mtimeMs:ss.mtimeMs, mtimeIso:ss.mtime.toISOString() }); } catch {}
            }
          } catch {}
        }
      } catch {}
    }
    allFiles.sort((a,b)=>b.mtimeMs-a.mtimeMs);
    const totalRuns = allFiles.length;
    const lastRunAt = allFiles[0]?.mtimeIso || null;
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const dailyRuns = allFiles.filter(f=> now - f.mtimeMs < dayMs).length;
    const status = totalRuns > 0 ? "stopped" as const : "unavailable" as const;
    // recent 5
    const recentOutputs = allFiles.slice(0,5).map(f=>({ name:f.name, modified:f.mtimeIso }));
    // also if podman container exists but stopped, status remains stopped
    return { totalRuns, queueRemaining: 0, lastRunAt, dailyRuns, status, recentOutputs };
  } catch {
    return { totalRuns: 0, queueRemaining: 0, lastRunAt: null, dailyRuns: 0, status: "unavailable" as const, recentOutputs: [] };
  }
};

export const handleDashboardControlCenter = async () => {
  const [schedRes, wsRes, agentsRes] = await Promise.all([
    handleDashboardSchedules().catch(()=> [] as any[]),
    handleDashboardWorkspaces().catch(()=> [] as any[]),
    (async()=>{ try { const { stdout }=await execAsync('paseo ls --format json 2>/dev/null | head -c 20000', {timeout:EXEC_TIMEOUT, encoding:'utf-8'}); const arr=JSON.parse(stdout); return { total: arr.length, running: arr.filter((a:any)=>a.status==='running').length }; } catch { return { total:0, running:0 }; } })(),
  ]);
  let schedules = { total:0, active:0, completed:0 };
  let workspaces = 0;
  try { const s:any = schedRes; schedules.total=s.length; schedules.active=s.filter((x:any)=>x.status==='active').length; schedules.completed=s.filter((x:any)=>x.status==='completed').length; } catch {}
  try { const w:any = wsRes; workspaces=w.length; } catch {}
  const agentsTotal = (agentsRes as any).total || 0;
  const agentsRunning = (agentsRes as any).running || 0;
  return {
    hierarchy: { globalMain: 'Global Main', ceo: 'CEO', quality: '92a30566', coordinators: 9, workspaces },
    schedules, agents: { total: agentsTotal, running: agentsRunning },
    protocols: [
      { name:'Routing Protocol · 7 Rules', path:'_references/PROTOCOLS.md §1 + agents/hierarchy.yaml:routing_rules', description:'User→Global Main→CEO→Coordinator→Specialist→Quality→User.' },
      { name:'4-Tier Hierarchy', path:'agents/hierarchy.yaml (SSOT v2)', description:'Global→Executive→Specialist→Existing.' },
      { name:'L0-L4 Context Layers', path:'CONTEXT.md + AGENTS.md L1', description:'L0 runtime → L1 routing → L2 project → L3 stable → L4 ephemeral.' },
      { name:'Coordinator Registry · 9 Entries', path:'_references/coordinator-registry.json v2', description:'9 coordinators; paseo ls discovery.' },
      { name:'Delegation Routes · 6 Intents', path:'agents/hierarchy.yaml:delegation', description:'6 intents: Engineering, Research, Build, Review, Triage, Security.' },
      { name:'Quality Gates G0-G7', path:'GATES.md (8 gates)', description:'G0-G7 gates, BLOCKER except G3 WARN.' },
      { name:'Dual-Verifier G6 Consensus', path:'GATES.md G6 + AGENTS.md Answer-Quality', description:'Dual muse-spark + nemotron-3.5 consensus.' },
      { name:'Aislop Gate G7 ≥8.0', path:'GATES.md G7 · aislop 0.12.0', description:'Aislop score ≥8.0.' },
      { name:'Schedules · 17 Cron Jobs', path:'paseo schedule ls (live 17)', description:'17 cron jobs (UTC/NY mix).' },
      { name:'Heartbeats · None Active', path:'paseo heartbeat (daemon state)', description:'No active heartbeats.' },
      { name:'Workspace Scripts · 3 Categories', path:'paseo script ls vs infra/*.sh vs scripts/*', description:'3 categories: Paseo, Infra, Repo.' },
      { name:'Operational · Daemon & Ports', path:'_references/PROTOCOLS.md §6', description:'Daemon via ps + ports 9000, 8888, 11434, 8322, 8787.' },
      { name:'Memory Persistence G3', path:'GATES.md G3 + memory_recall', description:'Hot decision-log + cold wiki.' },
      { name:'Worktree Isolation G1', path:'GATES.md G1 · git worktree list', description:'6 worktrees + branches.' },
    ]
  };
};

let worktreeMapCache: any = null;
let worktreeMapCacheAt = 0;
const WORKTREE_MAP_CACHE_MS = 5000;

export const handleDashboardWorktreeMap = async () => {
  if (worktreeMapCache && Date.now() - worktreeMapCacheAt < WORKTREE_MAP_CACHE_MS) return worktreeMapCache;
  const nowIso = new Date().toISOString();
  let projects: any[] = [];
  let workspaces: any[] = [];
  let agents: any[] = [];
  let schedules: any[] = [];
  let worktrees: any[] = [];
  let allWorktreeDirs: string[] = [];
  let coordinatorRegistry: any = null;

  const [projResult, wsResult, agentResult, schedResult] = await Promise.all([
    execAsync('paseo project ls --format json 2>/dev/null | head -c 100000', { timeout: EXEC_TIMEOUT, encoding: 'utf-8' }).catch(() => ({ stdout: '' })),
    execAsync('paseo workspace ls --format json 2>/dev/null | head -c 100000', { timeout: EXEC_TIMEOUT, encoding: 'utf-8' }).catch(() => ({ stdout: '' })),
    execAsync('paseo ls --format json 2>/dev/null | head -c 200000', { timeout: EXEC_TIMEOUT, encoding: 'utf-8' }).catch(() => ({ stdout: '' })),
    execAsync('paseo schedule ls --format json 2>/dev/null | head -c 50000', { timeout: EXEC_TIMEOUT, encoding: 'utf-8' }).catch(() => ({ stdout: '' })),
  ]);
  try { const out = projResult.stdout.trim(); if (out) projects = JSON.parse(out); } catch {}
  try { const out = wsResult.stdout.trim(); if (out) workspaces = JSON.parse(out); } catch {}
  try { const out = agentResult.stdout.trim(); if (out) agents = JSON.parse(out); } catch {}
  try { const out = schedResult.stdout.trim(); if (out) { const arr = JSON.parse(out); schedules = arr.map((s:any)=>({ id: s.id||s.ID||'', name: s.name||s.Name||'', cadence: s.cadence||s.cron||s.expression||'', status: s.status||s.Status||'active' })); } } catch {}

  try {
    // Use main repo path explicitly — dashboard cwd may not be a git repo
    const gitBases = ['/run/media/x/2BFD-AF42', `${os.homedir()}/.paseo/worktrees/3h9qcdkg/dept-ops`, `${os.homedir()}/.paseo/worktrees/3h9qcdkg/dept-engineering`, process.cwd()];
    let out = '';
    for (const base of gitBases) {
      try { const { stdout } = await execAsync(`git -C "${base}" worktree list --porcelain 2>/dev/null`, { timeout: EXEC_TIMEOUT, encoding: 'utf-8' }); out = stdout; if (out.trim()) break; } catch {}
    }
    // fallback to bare git worktree list if none worked
    if (!out.trim()) { try { const { stdout } = await execAsync('git worktree list --porcelain 2>/dev/null', { timeout: EXEC_TIMEOUT, encoding: 'utf-8' }); out = stdout; } catch {} }
    let cur: any = {};
    for (const line of out.split('\n')) {
      if (line.startsWith('worktree ')) { if (Object.keys(cur).length) worktrees.push(cur); cur = { path: line.slice(9) }; }
      else if (line.startsWith('HEAD ')) cur.head = line.slice(5);
      else if (line.startsWith('branch ')) cur.branch = line.slice(7);
    }
    if (Object.keys(cur).length) worktrees.push(cur);
  } catch {}
  try {
    // also try ls of worktree dirs under ~/.paseo/worktrees/3h9qcdkg
    const base = `${os.homedir()}/.paseo/worktrees/3h9qcdkg`;
    if (fs.existsSync(base)) {
      allWorktreeDirs = fs.readdirSync(base).filter((f:string)=>{ try{ const s=fs.statSync(base+'/'+f); return s.isDirectory(); }catch{return false;}}).sort();
    }
    // also include other worktree roots
    const extraBases = [`${os.homedir()}/.paseo/worktrees/2tkzcgnh`, `${os.homedir()}/.paseo/worktrees/1h51jz15`, `${os.homedir()}/.paseo/worktrees`];
    // keep primary list as is; do not merge extra to preserve count semantics (worktree_dirs_total is 3h9qcdkg count)
  } catch {}
  try {
    const candidates = [
      `/run/media/x/2BFD-AF42/_references/coordinator-registry.json`,
      `${os.homedir()}/.paseo/worktrees/3h9qcdkg/dept-ops/_references/coordinator-registry.json`,
      `${os.homedir()}/.paseo/worktrees/3h9qcdkg/dept-engineering/_references/coordinator-registry.json`,
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) { coordinatorRegistry = JSON.parse(fs.readFileSync(p,'utf-8')); break; }
    }
    // fallback: try global worktree
    if (!coordinatorRegistry) {
      try { const { stdout } = await execAsync('cat /run/media/x/2BFD-AF42/_references/coordinator-registry.json 2>/dev/null | head -c 50000', { timeout: 2000, encoding: 'utf-8' }); coordinatorRegistry = JSON.parse(stdout); } catch {}
    }
  } catch {}

  const activePaths = new Set(worktrees.map((w:any)=>w.path));
  const orphanDirs = allWorktreeDirs.filter(d=> !activePaths.has(`${os.homedir()}/.paseo/worktrees/3h9qcdkg/${d}`));

  // agents by cwd
  const agentsByCwd: Record<string, number> = {};
  for (const a of agents) {
    const cwd = a.cwd || '';
    agentsByCwd[cwd] = (agentsByCwd[cwd]||0)+1;
  }
  // map cwd to agent list for workspace enrichment
  const agentsByCwdList: Record<string, any[]> = {};
  for (const a of agents) {
    const cwd = a.cwd || '';
    if (!agentsByCwdList[cwd]) agentsByCwdList[cwd]=[];
    agentsByCwdList[cwd].push(a);
  }

  // Enrich workspaces with branch/head/coordinator/agents like static JSON
  const worktreeByPath: Record<string, any> = {};
  for (const wt of worktrees) worktreeByPath[wt.path]=wt;

  const workspacesEnriched = workspaces.map((ws:any)=>{
    const cwd = ws.cwd || '';
    // branch lookup: exact path or cwd contains path? use exact match first then prefix
    let wt = worktreeByPath[cwd];
    if (!wt) {
      // find by cwd suffix
      for (const p in worktreeByPath) { if (cwd.includes(p) || p.includes(cwd)) { wt=worktreeByPath[p]; break; } }
    }
    const branch = wt?.branch || null;
    const head = wt?.head ? String(wt.head).slice(0,7) : null;
    let coordinatorId: string | null = null;
    let coordinatorProject: string | null = null;
    if (coordinatorRegistry?.coordinators) {
      for (const [cid, c] of Object.entries(coordinatorRegistry.coordinators as any)) {
        const cc:any=c;
        if (cc.workspaceId===ws.workspaceId || cc.cwd===cwd) { coordinatorId=cid; coordinatorProject=cc.project; break; }
      }
    }
    const agentsForCwd = agentsByCwdList[cwd]||[];
    return {
      workspaceId: ws.workspaceId || ws.id || ws.ID || '',
      project: ws.project || ws.projectId || '',
      name: ws.name || ws.title || '',
      isolation: ws.isolation || '',
      cwd,
      branch,
      head,
      coordinatorId,
      coordinatorProject,
      agents: agentsForCwd.length,
      agentNames: agentsForCwd.slice(0,3).map((a:any)=> String(a.name||a.title||'').slice(0,40)),
    };
  });
  // Fix sidebar organization: sort workspaces/projects/worktrees to hierarchy order (Global Main → 5 Main → Projects → others) per hierarchy.yaml v3
  const wsRank = (w:any)=>{
    const cwd=w.cwd||w.path||''; const proj=(w.project||w.projectId||'').toLowerCase(); const name=(w.name||'').toLowerCase();
    if (cwd==='/run/media/x/2BFD-AF42' || name.includes('global main')) return 0;
    if (cwd.includes('dept-engineering') || cwd.includes('dept-ops') || proj==='dept-engineering' || proj==='dept-ops' || proj.includes('engineering')) return 1; // Forge
    if (cwd.includes('dept-research') || cwd.includes('dept-insight') || proj==='dept-research' || proj==='insight' || proj==='prj_282decdad8f55914') return 2; // Insight
    if (cwd.includes('dept-content') || proj==='dept-content' || proj.includes('content') || proj==='studio') return 3; // Studio
    if (cwd.includes('dept-atelier') || proj==='dept-atelier' || proj==='prj_6406a89f3fb6b9') return 4;
    if (cwd.includes('dept-growth') || proj==='dept-growth' || proj==='prj_cacff3845453ee2c') return 5;
    if (cwd.includes('workstreams/dept/drop-ss26') || proj==='drop-ss26') return 6;
    if (cwd.includes('workstreams/dept/algo-lab') || proj==='algo-lab') return 7;
    if (w.isolation==='worktree' || cwd.includes('worktrees/3h9qcdkg/dept-')) return 8;
    if (cwd.includes('company-autopilot') || proj==='company-autopilot') return 9;
    if (cwd.includes('/media/x/data') || proj==='media company') return 10;
    if (cwd==='/home/x' || proj==='x' || name==='x') return 11;
    if (cwd.includes('tmp') || proj==='tmp') return 12;
    if (cwd.includes('2BFD-AF42-test') || proj==='test') return 13;
    return 14;
  };
  workspacesEnriched.sort((a:any,b:any)=>{ const ra=wsRank(a), rb=wsRank(b); if(ra!==rb) return ra-rb; return (a.name||'').localeCompare(b.name||''); });
  // also sort projects and worktrees for sidebar Project/Worktree tabs
  const projRank = (p:any)=>{
    const path=p.path||p.rootPath||''; const name=(p.name||'').toLowerCase(); const id=(p.projectId||'').toLowerCase();
    if (path==='/run/media/x/2BFD-AF42' || name==='global') return 0;
    if (path.includes('dept-engineering') || name==='dept-engineering') return 1;
    if (path.includes('dept-research') || name==='dept-research') return 2;
    if (path.includes('dept-content') || name==='dept-content') return 3;
    if (path.includes('dept-atelier') || name==='dept-atelier') return 4;
    if (path.includes('dept-growth') || name==='dept-growth') return 5;
    if (name==='dept-ops-perf-v2-20260902' || path.includes('dept-ops')) return 6;
    if (name==='company-autopilot') return 7;
    if (name==='media company') return 8;
    if (name==='techware') return 9;
    if (name==='x') return 10;
    if (name==='tmp') return 11;
    if (name==='test' || path.includes('2BFD-AF42-test')) return 12;
    if (name.includes('2bfd')) return 13;
    return 14;
  };
  projects.sort((a:any,b:any)=>{ const ra=projRank(a), rb=projRank(b); if(ra!==rb) return ra-rb; return (a.name||'').localeCompare(b.name||''); });
  const wtRank = (w:any)=>{
    const path=w.path||''; const branch=(w.branch||'').toLowerCase();
    if (path==='/run/media/x/2BFD-AF42') return 0;
    if (path.includes('dept-engineering') || branch==='refs/heads/dept/engineering') return 1;
    if (path.includes('dept-research') || branch==='refs/heads/dept/research') return 2;
    if (path.includes('dept-content') || branch==='refs/heads/dept/content') return 3;
    if (path.includes('dept-atelier') || branch==='refs/heads/dept/atelier') return 4;
    if (path.includes('dept-growth') || branch==='refs/heads/dept/growth') return 5;
    if (path.includes('dept-ops') && branch==='refs/heads/workstreams/context-advanced-preview') return 6;
    if (branch.includes('drop-ss26') || branch.includes('algo-lab')) return 7;
    if (path.includes('worktrees/3h9qcdkg/dept-')) return 8;
    if (path.includes('workstreams')) return 9;
    return 10;
  };
  worktrees.sort((a:any,b:any)=>{ const ra=wtRank(a), rb=wtRank(b); if(ra!==rb) return ra-rb; return (a.path||'').localeCompare(b.path||''); });

  const result = {
    generatedAt: nowIso,
    summary: {
      projects: projects.length,
      workspaces: workspaces.length,
      worktrees_active: worktrees.length,
      worktree_dirs_total: allWorktreeDirs.length,
      orphan_dirs: orphanDirs.length,
      coordinators: coordinatorRegistry ? Object.keys(coordinatorRegistry.coordinators||{}).length : 0,
      agents_total: agents.length,
      agents_running: agents.filter((a:any)=>a.status==='running').length,
      schedules_total: schedules.length,
      schedules_active: schedules.filter((s:any)=>s.status==='active').length,
    },
    projects,
    workspaces: workspacesEnriched,
    worktrees,
    orphanDirs,
    allWorktreeDirs,
    coordinatorRegistry,
    agentsByCwd,
    schedules,
  };
  worktreeMapCache = result;
  worktreeMapCacheAt = Date.now();
  return result;
};

// VPN namespace handlers — reads vpnapp status, switches wg profiles via vpnapp-setup
const SAFE_PROFILES = ['wg0','wg1','wg2','wg3','wg4','wg5','wg6','wg7','wg8'];
const PROFILE_CONF_DIR = '/home/x/.config/opencode/scripts/staged-root';
const VPN_SETUP_SCRIPT = '/usr/local/sbin/vpnapp-setup';

export const handleDashboardVpnStatus = async () => {
  const result: any = {
    namespace: 'vpnapp',
    activeProfile: null,
    availableProfiles: SAFE_PROFILES,
    namespaceExists: false,
    vethUp: false,
  };

  // Check namespace exists
  try {
    await execAsync('ip netns list | grep -q vpnapp', { timeout: 2000 });
    result.namespaceExists = true;
  } catch { /* not found */ }

  // Check veth-vpn up
  try {
    const { stdout: vethOut } = await execAsync('ip link show veth-vpn 2>/dev/null', { timeout: 2000, encoding: 'utf-8' });
    result.vethUp = vethOut.includes('UP');
  } catch { /* not found */ }

  // Read active profile from /etc/netns/vpnapp/profile
  try {
    const { stdout } = await execAsync('cat /etc/netns/vpnapp/profile 2>/dev/null', { timeout: 2000, encoding: 'utf-8' });
    const profile = stdout.trim();
    if (profile && SAFE_PROFILES.includes(profile)) {
      result.activeProfile = profile;
    }
  } catch { /* no profile file */ }

  // Host IP (direct)
  try {
    const { stdout } = await execAsync("ip route get 1.1.1.1 2>/dev/null | head -1 | grep -oP 'src \\K[0-9.]+'", { timeout: 2000, encoding: 'utf-8' });
    result.hostIp = stdout.trim();
  } catch { /* fallback */ }

  // Host default route
  try {
    const { stdout } = await execAsync("ip route show default 2>/dev/null | head -1", { timeout: 2000, encoding: 'utf-8' });
    result.hostDefault = stdout.trim();
  } catch { /* fallback */ }

  // NS default route (inside namespace)
  if (result.namespaceExists) {
    try {
      const { stdout } = await execAsync("ip netns exec vpnapp ip route show default 2>/dev/null | head -1", { timeout: 2000, encoding: 'utf-8' });
      result.nsDefault = stdout.trim();
    } catch { /* no ns route */ }

    // NS IP from default interface
    try {
      const nsDev = result.nsDefault?.match(/dev\s+(\S+)/)?.[1];
      if (nsDev) {
        const { stdout } = await execAsync(`ip netns exec vpnapp ip addr show ${nsDev} 2>/dev/null | grep 'inet ' | awk '{print $2}'`, { timeout: 2000, encoding: 'utf-8' });
        result.nsIp = stdout.trim();
      }
    } catch { /* fallback */ }

    // WG handshake age (if active profile)
    if (result.activeProfile) {
      try {
        const { stdout } = await execAsync(`ip netns exec vpnapp wg show ${result.activeProfile} latest-handshakes 2>/dev/null`, { timeout: 2000, encoding: 'utf-8' });
        const hs = stdout.trim();
        if (hs) {
          const parts = hs.split('\t');
          if (parts[1] && parts[1] !== '0') {
            const handshakeSec = Math.floor(Date.now() / 1000) - parseInt(parts[1], 10);
            result.wgHandshake = handshakeSec < 60 ? `${handshakeSec}s ago` : handshakeSec < 3600 ? `${Math.floor(handshakeSec / 60)}m ago` : `${Math.floor(handshakeSec / 3600)}h ago`;
          } else {
            result.wgHandshake = 'no handshake';
          }
        }
      } catch { /* fallback */ }

      // WG transfer stats
      try {
        const { stdout } = await execAsync(`ip netns exec vpnapp wg show ${result.activeProfile} transfer 2>/dev/null`, { timeout: 2000, encoding: 'utf-8' });
        const transfer = stdout.trim();
        if (transfer) {
          const lines = transfer.split('\n');
          if (lines.length > 1) {
            const parts = lines[1].split('\t');
            if (parts.length >= 3) {
              result.wgTransfer = { rx: parseInt(parts[1], 10) || 0, tx: parseInt(parts[2], 10) || 0 };
            }
          }
        }
      } catch { /* fallback */ }
    }
  }

  return result;
};

export const handleDashboardVpnSwitch = async ({ profile }: { profile: string }) => {
  // Validate profile
  if (profile !== 'off' && !SAFE_PROFILES.includes(profile)) {
    return { success: false, message: `Invalid profile: ${profile}`, activeProfile: null };
  }

  // Check if vpnapp-setup exists and is executable
  try {
    await execAsync(`test -x ${VPN_SETUP_SCRIPT}`, { timeout: 1000 });
  } catch {
    return { success: false, message: `vpnapp-setup not found at ${VPN_SETUP_SCRIPT} — run sudo setup first`, activeProfile: null };
  }

  // Check if config file exists for the requested profile
  if (profile !== 'off') {
    const confPath = `${PROFILE_CONF_DIR}/${profile}.conf`;
    try {
      await execAsync(`test -f ${confPath}`, { timeout: 1000 });
    } catch {
      return { success: false, message: `Config not found: ${confPath}`, activeProfile: null };
    }
  }

  try {
    if (profile === 'off') {
      // Turn off: use vpnapp-setup off (needs sudo)
      try {
        const { stdout } = await execAsync(`sudo ${VPN_SETUP_SCRIPT} off 2>&1`, { timeout: 5000, encoding: 'utf-8' });
        return { success: true, message: stdout.slice(0, 500), activeProfile: null };
      } catch (e: any) {
        return { success: false, message: `Failed to turn off: ${e.message?.slice(0, 100)}`, activeProfile: null };
      }
    } else {
      // Switch to profile: run vpnapp-setup with sudo
      // Note: This requires the daemon to have passwordless sudo for vpnapp-setup
      const { stdout } = await execAsync(`sudo ${VPN_SETUP_SCRIPT} ${profile} 2>&1`, { timeout: 15000, encoding: 'utf-8' });
      return { success: true, message: stdout.slice(0, 500), activeProfile: profile };
    }
  } catch (e: any) {
    const msg = e.message?.slice(0, 200) || 'Unknown error';
    if (msg.includes('sudo')) {
      return { success: false, message: 'sudo required — run: sudo tee /etc/sudoers.d/vpnapp-setup <<< "x ALL=(root) NOPASSWD: /usr/local/sbin/vpnapp-setup"', activeProfile: null };
    }
    return { success: false, message: `Switch failed: ${msg}`, activeProfile: null };
  }
};

// VPN history — session timeline per scope (namespace split-tunnel + host wg)
// Source: /var/log/auth.log(+ .1) sudo lines, no new logging needed.
// ns:   COMMAND=.../vpnapp-setup <wgN|on|off>   (status probes ignored)
// host: COMMAND=.../wg-quick <up|down> <wgN>
let vpnHistoryCache: any = null;
let vpnHistoryCacheAt = 0;
let vpnHistoryCacheKey = '';
const VPN_HISTORY_CACHE_MS = 30000;
const VPN_HISTORY_DEDUPE_MS = 180000;

type VpnRawEvent = { ts: number; scope: 'ns' | 'host'; kind: 'on' | 'off'; profile: string };

function parseVpnHistoryLine(line: string): VpnRawEvent | null {
  const ts = new Date(line.split(/\s+/)[0]).getTime();
  if (!isFinite(ts) || ts <= 0) return null;
  let m = line.match(/COMMAND=\S*vpnapp-setup\s+(\S+)/);
  if (m) {
    const arg = m[1];
    if (arg === 'status') return null;
    if (arg === 'off') return { ts, scope: 'ns', kind: 'off', profile: 'off' };
    if (arg === 'on') return { ts, scope: 'ns', kind: 'on', profile: 'wg5' }; // handle_on default
    if (/^wg[0-8]$/.test(arg)) return { ts, scope: 'ns', kind: 'on', profile: arg };
    return null;
  }
  m = line.match(/COMMAND=\S*wg-quick\s+(up|down)\s+(wg[0-8])\b/);
  if (m) {
    return m[1] === 'up'
      ? { ts, scope: 'host', kind: 'on', profile: m[2] }
      : { ts, scope: 'host', kind: 'off', profile: 'off' };
  }
  return null;
}

function buildVpnSegments(events: VpnRawEvent[], cutoff: number, now: number) {
  const sorted = events.slice().sort((a, b) => a.ts - b.ts);
  // Dedupe rapid repeats of the same action (double-taps): keep first
  const deduped: VpnRawEvent[] = [];
  for (const ev of sorted) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.kind === ev.kind && prev.profile === ev.profile && ev.ts - prev.ts < VPN_HISTORY_DEDUPE_MS) continue;
    deduped.push(ev);
  }
  const segments: any[] = [];
  let cur: { profile: string; startedAt: number } | null = null;
  for (const ev of deduped) {
    if (ev.kind === 'on') {
      if (cur) {
        segments.push({ profile: cur.profile, startedAt: new Date(cur.startedAt).toISOString(), endedAt: new Date(ev.ts).toISOString(), durationSecs: Math.max(0, Math.floor((ev.ts - cur.startedAt) / 1000)), endedBy: ev.profile, ongoing: false });
      }
      cur = { profile: ev.profile, startedAt: ev.ts };
    } else {
      if (cur) {
        segments.push({ profile: cur.profile, startedAt: new Date(cur.startedAt).toISOString(), endedAt: new Date(ev.ts).toISOString(), durationSecs: Math.max(0, Math.floor((ev.ts - cur.startedAt) / 1000)), endedBy: 'off', ongoing: false });
        cur = null;
      }
    }
  }
  if (cur) {
    segments.push({ profile: cur.profile, startedAt: new Date(cur.startedAt).toISOString(), endedAt: null, durationSecs: Math.max(0, Math.floor((now - cur.startedAt) / 1000)), endedBy: null, ongoing: true });
  }
  // Keep sessions overlapping the window (full start/end preserved for duration)
  const inWindow = segments.filter(s => {
    const end = s.endedAt ? new Date(s.endedAt).getTime() : now;
    return end > cutoff;
  });
  inWindow.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
  return inWindow.slice(0, 200);
}

export const handleDashboardVpnHistory = async ({ hours }: { hours?: number }) => {
  const windowHours = hours && hours >= 1 && hours <= 168 ? Math.floor(hours) : 24;
  const cacheKey = String(windowHours);
  if (vpnHistoryCache && vpnHistoryCacheKey === cacheKey && Date.now() - vpnHistoryCacheAt < VPN_HISTORY_CACHE_MS) return vpnHistoryCache;
  const now = Date.now();
  const cutoff = now - windowHours * 3600 * 1000;
  let lines: string[] = [];
  try {
    const { stdout } = await execAsync('grep -h -E "COMMAND=.*(vpnapp-setup|wg-quick)" /var/log/auth.log /var/log/auth.log.1 2>/dev/null | tail -n 800', { timeout: 5000, encoding: 'utf-8', maxBuffer: 2 * 1024 * 1024 });
    lines = stdout.split('\n').filter(l => l.trim());
  } catch { lines = []; }
  const events: VpnRawEvent[] = [];
  for (const line of lines) {
    const ev = parseVpnHistoryLine(line);
    if (ev) events.push(ev);
  }
  // Truncation check: oldest available auth evidence vs window start
  let truncated = false;
  try {
    const { stdout } = await execAsync('head -n1 /var/log/auth.log.1 2>/dev/null || head -n1 /var/log/auth.log 2>/dev/null', { timeout: 2000, encoding: 'utf-8' });
    const oldest = new Date((stdout || '').split(/\s+/)[0]).getTime();
    if (isFinite(oldest) && oldest > 0 && oldest > cutoff) truncated = true;
  } catch {}
  const result = {
    generatedAt: new Date(now).toISOString(),
    windowHours,
    truncated,
    namespace: buildVpnSegments(events.filter(e => e.scope === 'ns'), cutoff, now),
    host: buildVpnSegments(events.filter(e => e.scope === 'host'), cutoff, now),
  };
  vpnHistoryCache = result;
  vpnHistoryCacheAt = Date.now();
  vpnHistoryCacheKey = cacheKey;
  return result;
};
