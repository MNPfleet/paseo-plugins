#!/usr/bin/env python3
"""
Warm piper worker: loads the voice ONCE, then serves one JSON request per
line on stdin, writing one JSON response per line on stdout.

Why: the CLI path pays ~0.9-1.1s of python + 63MB onnx load per chunk. This
process amortizes that cost across every chunk in a read.

Protocol (one JSON object per line, both directions; stdout carries NOTHING
but these lines -- piper's own logging is redirected to stderr):

  handshake  -> {"id":"__ready__","ok":true,"ready":true,"durationMs":<load ms>}
  handshake  -> {"id":"__ready__","ok":false,"error":"<msg>"}   then exit 1
  request    <- {"id":"<str>","text":"<str>","lengthScale":<num, optional>}
  success    -> {"id":"<same>","ok":true,"base64":"<b64 wav>","durationMs":<int>}
  failure    -> {"id":"<same>","ok":false,"error":"<msg>"}
  shutdown   <- {"id":"<str>","shutdown":true}                 then exit 0

`durationMs` is the AUDIO duration decoded from the WAV header (how long the
clip plays), not synthesis wall time; `elapsedMs` carries the wall time.

The `__ready__` line is additive: a consumer keyed by request id simply ignores
ids it is not waiting on, so the request/response shape above is unchanged.
It exists so the supervisor can tell "voice loaded" from "piper API missing"
deterministically instead of guessing with a timeout.
"""

import base64
import io
import json
import sys
import time
import wave

DEFAULT_LENGTH_SCALE = 0.8
READY_ID = "__ready__"


def log(msg):
    """Diagnostics to stderr only -- stdout is the protocol channel."""
    print(msg, file=sys.stderr, flush=True)


def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


def fail_unknown(error):
    """Protocol error reply when the request has no usable id."""
    emit({"id": "unknown", "ok": False, "error": error})


def wav_duration_ms(buf):
    """Audio duration in ms from a WAV header; None if unparseable."""
    try:
        with wave.open(io.BytesIO(buf), "rb") as wf:
            rate = wf.getframerate()
            if not rate:
                return None
            return int(round(wf.getnframes() * 1000.0 / rate))
    except Exception:
        return None


def load_voice(voice_path):
    """Load PiperVoice once. Raises if the piper python API is unavailable."""
    from piper import PiperVoice  # noqa: F401  - fail fast if the API moved

    t0 = time.perf_counter()
    voice = PiperVoice.load(voice_path)
    load_ms = int((time.perf_counter() - t0) * 1000)
    log("piper_worker: loaded voice %s in %dms" % (voice_path, load_ms))
    return voice, load_ms


def synth(voice, text, length_scale):
    """Synthesize into an in-memory WAV; returns (wav_bytes, duration_ms)."""
    from piper import SynthesisConfig

    cfg = SynthesisConfig(length_scale=length_scale)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        voice.synthesize_wav(text, wf, cfg, set_wav_format=True)
    data = buf.getvalue()
    return data, wav_duration_ms(data)


def main():
    voice = None
    load_ms = 0
    voice_path = sys.argv[1] if len(sys.argv) > 1 else ""

    # Load BEFORE reading any request so the first caller pays the cost, not
    # the supervisor's handshake timeout.
    try:
        voice, load_ms = load_voice(voice_path)
    except Exception as exc:  # noqa: BLE001 - report and exit, never traceback to stdout
        log("piper_worker: voice load failed: %s" % (exc,))
        emit({"id": READY_ID, "ok": False, "error": str(exc)})
        return 1

    emit({"id": READY_ID, "ok": True, "ready": True, "durationMs": load_ms})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except Exception as exc:  # noqa: BLE001
            fail_unknown("bad json: %s" % (exc,))
            continue

        req_id = msg.get("id")
        if not isinstance(req_id, str):
            fail_unknown("missing string id")
            continue

        if msg.get("shutdown") is True:
            log("piper_worker: shutdown requested")
            return 0

        text = msg.get("text")
        if not isinstance(text, str) or not text.strip():
            emit({"id": req_id, "ok": False, "error": "empty text"})
            continue

        ls = msg.get("lengthScale", DEFAULT_LENGTH_SCALE)
        try:
            ls = float(ls)
        except (TypeError, ValueError):
            ls = DEFAULT_LENGTH_SCALE

        t0 = time.perf_counter()
        try:
            data, dur_ms = synth(voice, text, ls)
        except Exception as exc:  # noqa: BLE001 - per-request isolation
            log("piper_worker: synthesis failed: %s" % (exc,))
            emit({"id": req_id, "ok": False, "error": str(exc)})
            continue

        elapsed = int((time.perf_counter() - t0) * 1000)
        emit(
            {
                "id": req_id,
                "ok": True,
                "base64": base64.b64encode(data).decode("ascii"),
                "durationMs": dur_ms if dur_ms is not None else elapsed,
                "elapsedMs": elapsed,
            }
        )

    log("piper_worker: stdin EOF, exiting")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(130)
