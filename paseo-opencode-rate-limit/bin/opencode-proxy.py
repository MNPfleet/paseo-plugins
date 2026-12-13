#!/usr/bin/env python3
"""OpenAI-compatible SSE proxy that forwards chat/completions to `opencode run`.

Advertises all known OpenCode free models so Hermes's model picker shows them all.
"""
import json
import os
import subprocess
import sys
from http.server import HTTPServer, BaseHTTPRequestHandler

MODEL = os.environ.get("OPENAI_PROXY_MODEL", "opencode/nemotron-3.5-lightning-free")
OPENCODE_BIN = os.environ.get("OPENAI_PROXY_OPCODE", "opencode")
PORT = int(os.environ.get("OPENAI_PROXY_PORT", "49500"))
BIND_IP = os.environ.get("OPENAI_PROXY_IP", "127.0.0.1")
OPENAI_PROXY_API_KEY = os.environ.get("OPENAI_PROXY_API_KEY")
OPENAI_PROXY_SECRET_NAME = os.environ.get("OPENAI_PROXY_SECRET_NAME")

# Secrets-plugin delivery: the Paseo secrets plugin injects one-use grant values
# into the environment as SECRET_<NAME>. If the proxy was launched with a secret
# name but no explicit key, resolve the key from that variable so the API key is
# never stored plainly in rate-limit state.
if not OPENAI_PROXY_API_KEY and OPENAI_PROXY_SECRET_NAME:
    OPENAI_PROXY_API_KEY = os.environ.get(f"SECRET_{OPENAI_PROXY_SECRET_NAME}")
OPENAI_PROXY_SECRET_NAME = os.environ.get("OPENAI_PROXY_SECRET_NAME")


# All known OpenCode free models from provider cache + opencode-free-acp plugin
FREE_MODELS = [
    "opencode/nemotron-3.5-lightning-free",
    "opencode/nemotron-3.5-super-vl-free",
    "opencode/mimo-v2.6-flash-free",
    "opencode/deepseek-v4.1-flash-free",
    "opencode/longcat-2.5-free",
    "opencode/iceman-free",
    "opencode/inkling-2-small-free",
    "opencode/beam-free",
    "opencode/flint-40b-free",
    "opencode/hy4-flash-free",
    "opencode/glm-5.3-flash-free",
    "opencode/big-pickle",
]


def sse_chunk(data):
    return f"data: {json.dumps(data)}\n\n"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), format % args))

    def do_POST(self):
        path = self.path.rstrip("/")
        if path not in ("/v1/chat/completions", "/chat/completions"):
            self.send_response(404)
            self.end_headers()
            return

        length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(length)
        try:
            data = json.loads(body)
        except json.JSONDecodeError:
            self.send_response(400)
            self.end_headers()
            return

        messages = data.get("messages", [])
        model = data.get("model", MODEL)
        stream = data.get("stream", True)

        prompt_parts = []
        for msg in messages:
            role = msg.get("role", "user")
            content = msg.get("content", "")
            prompt_parts.append(f"{role}: {content}")
        prompt_parts.append("assistant:")
        prompt = "\n".join(prompt_parts)

        sys.stderr.write(f"DEBUG: Starting opencode run with model={model}\n")
        sys.stderr.flush()
        try:
            proxy_env = os.environ.copy()
            if OPENAI_PROXY_API_KEY:
                proxy_env["OPENCODE_API_KEY"] = OPENAI_PROXY_API_KEY
            result = subprocess.run(
                [OPENCODE_BIN, "run", "--model", model, prompt],
                capture_output=True, text=True, timeout=120,
                env=proxy_env,
            )
            output = result.stdout.strip()
            lines = output.split("\n")
            if lines and "·" in lines[0]:
                lines = lines[1:]
            text = "\n".join(lines).strip()
            sys.stderr.write(f"DEBUG: opencode run completed, output length={len(text)}\n")
            sys.stderr.flush()
        except subprocess.TimeoutExpired:
            text = "Error: opencode run timed out"
        except Exception as exc:
            text = f"Error: {exc}"

        if not stream:
            response = {
                "id": "chatcmpl-opencode-local",
                "object": "chat.completion",
                "created": 0,
                "model": model,
                "choices": [{
                    "index": 0,
                    "message": {"role": "assistant", "content": text},
                    "finish_reason": "stop",
                }],
            }
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(response).encode())
            return

        chunk_id = "chatcmpl-opencode-local"
        delta = {
            "id": chunk_id,
            "object": "chat.completion.chunk",
            "created": 0,
            "model": model,
            "choices": [{
                "index": 0,
                "delta": {"role": "assistant", "content": text},
                "finish_reason": None,
            }],
        }
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(sse_chunk(delta).encode())
        done = {
            "id": chunk_id,
            "object": "chat.completion.chunk",
            "created": 0,
            "model": model,
            "choices": [{
                "index": 0,
                "delta": {},
                "finish_reason": "stop",
            }],
        }
        self.wfile.write(sse_chunk(done).encode())
        self.wfile.write(b"data: [DONE]\n\n")

    def do_GET(self):
        path = self.path.rstrip("/")
        if path in ("/v1/models", "/models"):
            response = {
                "object": "list",
                "data": [
                    {"id": m, "object": "model", "owned_by": "opencode-free"}
                    for m in FREE_MODELS
                ],
            }
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(response).encode())
        else:
            self.send_response(404)
            self.end_headers()


if __name__ == "__main__":
    server = HTTPServer((BIND_IP, PORT), Handler)
    print(f"OpenCode proxy listening on http://{BIND_IP}:{PORT}", flush=True)
    print(f"Models: {', '.join(FREE_MODELS)}", flush=True)
    server.serve_forever()
