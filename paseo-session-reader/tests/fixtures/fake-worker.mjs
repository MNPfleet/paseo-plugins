#!/usr/bin/env node
/**
 * Fake piper worker for tests/piper-service.test.ts.
 *
 * Implements the EXACT same newline-delimited JSON protocol as
 * server/piper_worker.py so the service's real spawn / parse / queue /
 * id-matching code is exercised without loading a 63MB voice.
 *
 * Run with node by pointing the service at it:
 *   workerPath: tests/fixtures/fake-worker.mjs
 *   pythonBin:  process.execPath
 *
 * Behaviour is selected with env vars (process.env is inherited by spawn):
 *   FAKE_WORKER_MODE  normal | die-once | die-always | hang | slow-first | ghost
 *   FAKE_SLOW_MS      delay before responding, for slow-first (default 500)
 *   FAKE_LOG          append file receiving one line per received text (FIFO proof)
 *   FAKE_LOG_REQ      append file receiving one JSON line per request
 *                     ({text, lengthScale}) -- proves what the supervisor
 *                     actually wrote on the wire, not just what it returned
 */
import fs from "node:fs";

const MODE = process.env.FAKE_WORKER_MODE ?? "normal";
const SLOW_MS = Number(process.env.FAKE_SLOW_MS ?? "500");
const LOG = process.env.FAKE_LOG;
const LOG_REQ = process.env.FAKE_LOG_REQ;

/**
 * Build a real, valid RIFF/WAVE payload whose data section encodes `text`.
 *
 * The text is placed AFTER a LEAD_IN_BYTES pad of zeros. server/tts.ts applies
 * a 15ms raised-cosine fade-in to the first 331 samples (662 bytes) of every
 * real chunk, which scales those bytes; keeping the payload past that window
 * means the assertion helper can still read it verbatim.
 */
// The payload sits past the onset search window (250ms) so applyFadeIn finds no
// onset in the pad and returns the buffer untouched — the ASCII text itself must
// NOT be ramped, or the helpers below could not read it back verbatim.
const LEAD_IN_SAMPLES = 6615; // 300ms at 22050Hz > ONSET_SEARCH_MS (250ms)
const LEAD_IN_BYTES = LEAD_IN_SAMPLES * 2;

function buildWav(text) {
  const data = Buffer.from(String(text), "utf-8");
  const even = data.length % 2 === 0 ? data : Buffer.concat([data, Buffer.from([0])]);
  const body = Buffer.concat([Buffer.alloc(LEAD_IN_BYTES), even]);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + even.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(16000, 24); // sample rate
  header.writeUInt32LE(32000, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write("data", 36, "ascii");
  header.writeUInt32LE(body.length, 40);
  return Buffer.concat([header, body]);
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function log(text) {
  if (!LOG) return;
  try {
    fs.appendFileSync(LOG, String(text) + "\n");
  } catch {
    /* logging is best-effort in the fixture */
  }
}

/** Append the full request as JSON, so tests can assert the wire format. */
function logReq(msg) {
  if (!LOG_REQ) return;
  try {
    fs.appendFileSync(
      LOG_REQ,
      JSON.stringify({ text: msg.text, lengthScale: msg.lengthScale }) + "\n",
    );
  } catch {
    /* best effort */
  }
}

let received = 0;
let buf = "";

// "Load the voice once" handshake, mirroring piper_worker.py.
send({ id: "__ready__", ok: true, ready: true, durationMs: 1 });

process.stdin.setEncoding("utf-8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (line) handle(line);
  }
});

process.stdin.on("end", () => process.exit(0));

function handle(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    send({ id: "unknown", ok: false, error: "fake worker: unparseable request" });
    return;
  }

  if (msg.shutdown === true) {
    process.exit(0);
  }

  received += 1;
  log(msg.text);
  logReq(msg);
  const id = msg.id;
  const order = received;

  // die-once must fire only for the very FIRST request across every spawn,
  // otherwise a restarted worker dies again and the restart path never heals.
  let everSeen = order;
  if (LOG) {
    try {
      const counter = LOG + ".count";
      const prior = fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf-8")) : 0;
      fs.writeFileSync(counter, String(prior + 1));
      everSeen = prior + 1;
    } catch {
      /* best effort */
    }
  }

  if (MODE === "die-always" || (MODE === "die-once" && everSeen === 1)) {
    process.stderr.write("fake worker: dying on request\n");
    process.exit(3);
  }
  if (MODE === "hang") return; // never respond

  const respond = () => {
    if (MODE === "ghost") {
      // A response for an id nobody is waiting on must be ignored safely.
      send({ id: "ghost-id", ok: true, base64: "Z2hvc3Q=", durationMs: 7 });
    }
    send({
      id,
      ok: true,
      base64: buildWav(msg.text).toString("base64"),
      durationMs: 123,
    });
  };

  if (MODE === "slow-first" && order === 1) setTimeout(respond, SLOW_MS).unref?.();
  else respond();
}
