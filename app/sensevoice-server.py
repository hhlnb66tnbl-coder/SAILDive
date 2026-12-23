#!/usr/bin/env python3
"""Loopback-only SenseVoice Small service for Opensky 0.9.9.

Same little HTTP protocol as the bundled whisper/xasr servers:
  GET  <secret>/health
  POST <secret>/inference  (multipart, field "file" = WAV)
The server exits when its stdin pipe closes (Opensky owns that pipe).
"""
import argparse
import io
import json
import os
import re
import sys
import threading
import time
import wave
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import numpy as np
import sherpa_onnx


def watch_parent():
    try:
        sys.stdin.buffer.read()
    finally:
        os._exit(0)


threading.Thread(target=watch_parent, daemon=True).start()

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, required=True)
parser.add_argument("--request-path", required=True)
parser.add_argument("--threads", type=int, default=4)
parser.add_argument("--model-dir", default=str(Path(__file__).resolve().parent))
args = parser.parse_args()

HERE = Path(args.model_dir)
recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
    model=str(HERE / "model.int8.onnx"),
    tokens=str(HERE / "tokens.txt"),
    num_threads=max(1, args.threads),
    language="zh",
    use_itn=True,
)


def transcribe(wav):
    with wave.open(io.BytesIO(wav), "rb") as audio:
        if audio.getsampwidth() != 2:
            raise ValueError("Expected 16-bit PCM audio")
        channels = audio.getnchannels()
        rate = audio.getframerate()
        if channels not in (1, 2):
            raise ValueError("Expected mono or stereo audio")
        samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype="<i2").astype(np.float32)
    if channels == 2:
        samples = samples.reshape(-1, 2).mean(axis=1)
    samples /= 32768.0
    stream = recognizer.create_stream()
    stream.accept_waveform(rate, samples)
    recognizer.decode_stream(stream)
    text = stream.result.text
    # SenseVoice can put spaces between Chinese characters; the rest of
    # Opensky's transcript path expects a natural Chinese sentence.
    text = re.sub(r"(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])", "", text)
    return text.strip()


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, data):
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.path == args.request_path + "/health":
            self.reply(200, {"status": "ok", "model": "SenseVoiceSmall-int8", "provider": "cpu"})
        else:
            self.reply(404, {"error": "Not found"})

    def do_POST(self):
        if self.path != args.request_path + "/inference":
            self.reply(404, {"error": "Not found"})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 20 * 1024 * 1024:
                raise ValueError("Invalid audio size")
            content_type = self.headers.get("Content-Type", "")
            body = self.rfile.read(size)
            message = BytesParser(policy=default).parsebytes(
                ("Content-Type: " + content_type + "\r\n\r\n").encode() + body
            )
            audio = next(
                part.get_payload(decode=True)
                for part in message.iter_parts()
                if part.get_param("name", header="content-disposition") == "file"
            )
            start = time.perf_counter()
            cpu_start = time.process_time()
            text = transcribe(audio)
            self.reply(
                200,
                {
                    "text": text,
                    "seconds": time.perf_counter() - start,
                    "cpuSeconds": time.process_time() - cpu_start,
                },
            )
        except Exception as exc:  # keep the model process alive after bad input
            self.reply(400, {"error": str(exc)})

    def log_message(self, *_):
        pass


HTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
