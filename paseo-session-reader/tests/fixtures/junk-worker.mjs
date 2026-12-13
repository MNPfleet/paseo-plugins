/**
 * Worker fixture for ROBUSTNESS tests: behaves like the real worker on the
 * happy path, but can be told (via argv[2], a JSON script) to emit junk before
 * or instead of a valid response.
 *
 * Script shape (passed as JSON in JUNK_WORKER_SCRIPT, following the existing
 * FAKE_WORKER_MODE convention — spawn() passes only [workerPath, voicePath]):
 *   { "junk": ["not json at all", "{\"id\":123}", "{\"ok\":true}"],
 *     "response": { ...override fields merged into the normal response... },
 *     "dropAfterResponse": true }
 *
 * Everything after the voice handshake is driven the same way the real worker
 * is: one JSON line per request, keyed by request id.
 */
import { createInterface } from "node:readline";

const script = process.env.JUNK_WORKER_SCRIPT ? JSON.parse(process.env.JUNK_WORKER_SCRIPT) : {};

function buildWav(text) {
  const data = Buffer.from(String(text), "utf-8");
  const even = data.length % 2 === 0 ? data : Buffer.concat([data, Buffer.from([0])]);
  // Lead-in larger than tts.ts's onset search window so the payload is never ramped.
  const body = Buffer.concat([Buffer.alloc(6615 * 2), even]);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + body.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(body.length, 40);
  return Buffer.concat([header, body]);
}

const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\n");
const raw = (line) => process.stdout.write(line + "\n");

send({ id: "__ready__", ok: true });

let served = 0;
createInterface({ input: process.stdin }).on("line", (line) => {
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  if (!req || req.shutdown) {
    process.exit(0);
  }
  served++;

  // Emit scripted junk BEFORE the real response.
  for (const j of script.junk ?? []) raw(j);

  if (script.dropAfterResponse) {
    send({ id: req.id, ok: true, base64: buildWav(req.text).toString("base64"), durationMs: 1200 });
    process.exit(0); // die right after answering, mid-session
  }

  send({
    id: req.id,
    ok: true,
    base64: buildWav(req.text).toString("base64"),
    durationMs: 1200,
    ...(script.response ?? {}),
  });

});