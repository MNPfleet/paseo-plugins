import fs from "node:fs";
import path from "node:path";
import { homedir } from "node:os";
import { warmCache, pinnedMismatch } from './registry.js';
import { safeLog } from './security.js';
function paseoHome() {
    return process.env.PASEO_HOME ?? path.join(homedir(), ".paseo");
}
function configPath() {
    return path.join(paseoHome(), "config.json");
}
export function isProviderRegistered() {
    try {
        const raw = fs.readFileSync(configPath(), "utf-8");
        const cfg = JSON.parse(raw);
        const providers = cfg?.agents?.providers ?? {};
        return Object.prototype.hasOwnProperty.call(providers, "model-gate");
    }
    catch {
        return false;
    }
}
export function registerGateProvider(server) {
    warmCache();
    if (!isProviderRegistered()) {
        console.warn("[model-gate] provider 'model-gate' not found in config.json agents.providers; provider unavailable until operator adds it.");
    }
    else {
        safeLog("[model-gate] provider 'model-gate' registered (extends opencode).");
    }
    if (pinnedMismatch()) {
        console.warn("[model-gate] PINNED_MODELS mismatch with registry pinnedModels keys.");
    }
    // server param retained for future use
    void server;
}
