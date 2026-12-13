import { execSync } from "child_process";
import crypto from "crypto";
import fs from "fs";
import http from "http";
import path from "path";
import os from "os";
import type { RpcInput } from "@getpaseo/plugin";
import type { decryptLinkRpc, encryptLinkRpc } from "../shared/link";

const KEY_DIR = path.join(os.homedir(), ".config", "paseo-paperclip-encrypted-link");
const KEY_PATH = path.join(KEY_DIR, "key");
const PORT = 8787;

let httpServer: http.Server | null = null;

function ensureKey(): Buffer {
  try {
    fs.mkdirSync(KEY_DIR, { recursive: true });
    if (fs.existsSync(KEY_PATH)) {
      const hex = fs.readFileSync(KEY_PATH, "utf-8").trim();
      if (/^[a-f0-9]{64}$/.test(hex)) return Buffer.from(hex, "hex");
    }
    const key = crypto.randomBytes(32);
    fs.writeFileSync(KEY_PATH, key.toString("hex"), { mode: 0o600 });
    try { fs.chmodSync(KEY_PATH, 0o600); } catch {}
    return key;
  } catch (e: any) {
    console.error("[paperclip.link] ensureKey failed", e?.message);
    return crypto.randomBytes(32);
  }
}

function getKey(): Buffer {
  return ensureKey();
}

function getPaperclipBase(): string | undefined {
  // Try PAPERCLIP_API_URL env, fallback to https://app.paperclip.ing
  const env = process.env.PAPERCLIP_API_URL?.trim();
  if (env) {
    try {
      const u = new URL(env);
      return `${u.protocol}//${u.host}`;
    } catch {}
  }
  // Try to read from adapter config if present
  return "https://app.paperclip.ing";
}

function getLocalIp(): string | undefined {
  try {
    const ip = execSync(`hostname -I 2>&1 | awk '{print $1}'`, { encoding: "utf-8", timeout: 2000 }).trim();
    if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return ip;
  } catch {}
  return undefined;
}

function encryptPayload(payload: object, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plain = JSON.stringify(payload);
  const enc = Buffer.concat([cipher.update(plain, "utf-8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  // token = base64url(iv + tag + enc)
  const buf = Buffer.concat([iv, tag, enc]);
  return buf.toString("base64url");
}

function decryptPayload(token: string, key: Buffer): any {
  const buf = Buffer.from(token, "base64url");
  if (buf.length < 28) throw new Error("token too short");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const enc = buf.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf-8");
  return JSON.parse(plain);
}

function startHttpServer() {
  if (httpServer) return;
  const key = getKey();
  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url || "/", `http://localhost:${PORT}`);
      // Health
      if (url.pathname === "/" || url.pathname === "/health") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("paseo-paperclip-encrypted-link ok - use /p/<token> to decrypt");
        return;
      }
      // Decrypt endpoint: /p/<token> or /decrypt?token=...
      let token: string | null = null;
      if (url.pathname.startsWith("/p/")) token = decodeURIComponent(url.pathname.slice(3));
      else token = url.searchParams.get("token") || url.searchParams.get("t");

      if (!token) {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end("missing token - use /p/<token>");
        return;
      }
      let payload: any;
      try {
        payload = decryptPayload(token, key);
      } catch (e: any) {
        res.writeHead(400, { "Content-Type": "text/html" });
        res.end(`<html><body><h1>Invalid or tampered link</h1><p>${String(e?.message || e).slice(0,200)}</p></body></html>`);
        return;
      }
      if (payload.exp && Date.now() > payload.exp) {
        res.writeHead(410, { "Content-Type": "text/html" });
        res.end(`<html><body><h1>Link expired</h1><p>Expired at ${new Date(payload.exp).toISOString()}</p></body></html>`);
        return;
      }
      const target = String(payload.url || "");
      if (!target) {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end("no url in payload");
        return;
      }
      // Redirect to Paperclip
      res.writeHead(302, { Location: target });
      res.end();
    } catch (e: any) {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("internal error: " + String(e?.message || e).slice(0,200));
    }
  });
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[paperclip.link] http decrypt server listening on 0.0.0.0:${PORT} (/p/<token>)`);
  });
  server.on("error", (e: any) => {
    if (e.code === "EADDRINUSE") console.error(`[paperclip.link] port ${PORT} in use - decrypt http disabled`);
    else console.error("[paperclip.link] http error", e?.message);
  });
  httpServer = server;
}

export function getLinkConfig() {
  const keyExists = fs.existsSync(KEY_PATH);
  const base = getPaperclipBase();
  const ip = getLocalIp();
  return {
    keyExists,
    paperclipBase: base,
    localUrl: `http://127.0.0.1:${PORT}/p/`,
    lanUrl: ip ? `http://${ip}:${PORT}/p/` : undefined,
    port: PORT,
  };
}

export function encryptLink({ url, expiryHours }: RpcInput<typeof encryptLinkRpc>) {
  const raw = String(url || "").trim();
  if (!raw) return { token: "", encryptedUrl: "", lanUrl: undefined, expiresAt: new Date().toISOString() } as any;
  // Normalize: if url is like /PAP/issues/PAP-224, prefix with base
  let full = raw;
  if (raw.startsWith("/")) {
    const base = getPaperclipBase() || "https://app.paperclip.ing";
    full = base.replace(/\/$/, "") + raw;
  } else if (!/^https?:\/\//.test(raw)) {
    const base = getPaperclipBase() || "https://app.paperclip.ing";
    full = base.replace(/\/$/, "") + "/" + raw.replace(/^\//, "");
  }
  const hours = expiryHours || 24;
  const exp = Date.now() + hours * 3600 * 1000;
  const key = getKey();
  const token = encryptPayload({ url: full, exp, iat: Date.now() }, key);
  const cfg = getLinkConfig();
  // Start server lazily
  startHttpServer();
  return {
    token,
    encryptedUrl: `http://127.0.0.1:${PORT}/p/${encodeURIComponent(token)}`,
    lanUrl: cfg.lanUrl ? `${cfg.lanUrl}${encodeURIComponent(token)}` : undefined,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function decryptLink({ token }: RpcInput<typeof decryptLinkRpc>) {
  try {
    const key = getKey();
    const payload = decryptPayload(String(token || "").trim(), key);
    if (payload.exp && Date.now() > payload.exp) {
      return { url: String(payload.url || ""), valid: false, expiresAt: new Date(payload.exp).toISOString(), message: "expired" };
    }
    return { url: String(payload.url || ""), valid: true, expiresAt: payload.exp ? new Date(payload.exp).toISOString() : undefined };
  } catch (e: any) {
    return { url: "", valid: false, message: String(e?.message || e).slice(0,200) };
  }
}

// Auto-start http on module load (when server starts)
try { startHttpServer(); } catch {}
