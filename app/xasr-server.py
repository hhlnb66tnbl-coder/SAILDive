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
from http.server import HTTPServer, BaseHTTPRequestHandler
from pathlib import Path

import numpy as np
import sherpa_onnx

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, required=True)
parser.add_argument("--request-path", required=True)
args = parser.parse_args()

def watch_parent():
    sys.stdin.buffer.read()
    os._exit(0)

threading.Thread(target=watch_parent, daemon=True).start()
model = Path(__file__).parent / "model"
recognizer = sherpa_onnx.OnlineRecognizer.from_transducer(
    tokens=str(model / "tokens.txt"),
    encoder=str(model / "encoder-480ms.onnx"),
    decoder=str(model / "decoder-480ms.onnx"),
    joiner=str(model / "joiner-480ms.onnx"),
    provider="cpu", num_threads=1, sample_rate=16000,
    feature_dim=80, decoding_method="greedy_search",
    model_type="zipformer2", enable_endpoint_detection=False,
)

def transcribe(wav):
    with wave.open(io.BytesIO(wav), "rb") as audio:
        if audio.getsampwidth() != 2:
            raise ValueError("Expected PCM16 audio")
        rate = audio.getframerate()
        channels = audio.getnchannels()
        samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype="<i2")
    samples = samples.reshape(-1, channels).mean(axis=1, dtype=np.float32) / 32768
    stream = recognizer.create_stream()
    for start in range(0, len(samples), rate // 2):
        stream.accept_waveform(rate, samples[start:start + rate // 2])
        while recognizer.is_ready(stream):
            recognizer.decode_stream(stream)
    stream.accept_waveform(rate, np.zeros(rate, dtype=np.float32))
    stream.input_finished()
    while recognizer.is_ready(stream):
        recognizer.decode_stream(stream)
    text = recognizer.get_result(stream)
    return re.sub(r"(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff，。！？])", "", text).strip()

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
            self.reply(200, {"status": "ok", "model": "X-ASR-zh-en", "provider": "cpu"})
        else:
            self.reply(404, {"error": "Not found"})

    def do_POST(self):
        if self.path != args.request_path + "/inference":
            self.reply(404, {"error": "Not found"})
            return
        try:
            size = int(self.headers["Content-Length"])
            if not 0 < size <= 20 * 1024 * 1024:
                raise ValueError("Invalid audio size")
            content_type = self.headers["Content-Type"]
            body = self.rfile.read(size)
            msg = BytesParser(policy=default).parsebytes(
                ("Content-Type: " + content_type + "\r\n\r\n").encode() + body
            )
            audio = next(p.get_payload(decode=True) for p in msg.iter_parts()
                         if p.get_param("name", header="content-disposition") == "file")
            start = time.perf_counter()
            cpu_start = time.process_time()
            text = transcribe(audio)
            self.reply(200, {"text": text, "seconds": time.perf_counter() - start,
                             "cpuSeconds": time.process_time() - cpu_start})
        except Exception as exc:
            self.reply(400, {"error": str(exc)})

    def log_message(self, *_):
        pass

HTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
