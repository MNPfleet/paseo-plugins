#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PLUGIN_ID = "agent-relay-fleet";
const BASELINE =
  process.env.ARF_PLUGIN_LS_BASELINE ??
  "/home/x/2BFD-AF42-command/review-harness/snapshots/plugin-ls-before.txt";

function fail(message) {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

const baseline = readFileSync(BASELINE, "utf8");
for (const line of baseline.split(/\r?\n/)) {
  if (new RegExp(`^${PLUGIN_ID}\\s`).test(line)) {
    fail(`baseline snapshot already contains ${PLUGIN_ID}`);
  }
}

const raw = execFileSync("paseo", ["plugin", "ls", "--json"], {
  encoding: "utf8",
  timeout: 30_000,
  maxBuffer: 4 * 1024 * 1024,
});
let plugins;
try {
  plugins = JSON.parse(raw);
} catch {
  fail("paseo plugin ls --json did not return valid JSON");
}
if (!Array.isArray(plugins)) fail("paseo plugin ls --json did not return an array");

const installed = plugins.find((plugin) => plugin?.id === PLUGIN_ID);
if (installed) {
  fail(`${PLUGIN_ID} is configured (enabled=${String(installed.enabled)})`);
}

console.log(
  `PASS: ${plugins.length} configured plugins; ${PLUGIN_ID} absent from live list and baseline snapshot`,
);
