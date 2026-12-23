const childProcess = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { existsSync } = require("node:fs");
const { createServer } = require("node:net");
const { join } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { wave } = require("./speech");

// scripts/whisper.js builds these files for the installer.
const model = "ggml-base-q5_1.bin";
const modelDigest =
  "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898";
function programs(platform) {
  return platform === "win32"
    ? ["whisper-server.exe", "whisper-server-compat.exe"]
    : ["whisper-server"];
}
const files = (platform) => [...programs(platform), model, "LICENSE"];
const illegalInstruction = 0xc000001d;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// Runs a packaged server for as long as Opensky is open. It starts on first
// use, and a later request restarts it if it has stopped.
class PackagedServer {
  constructor(
    dir,
    {
      platform = process.platform,
      list = programs(platform),
      spawn = childProcess.spawn,
      request = fetch,
      timeout = 60000,
    } = {},
  ) {
    Object.assign(this, { dir, platform, spawn, request, timeout });
    this.programs = list;
  }
  // The folder it runs in.
  folder() {
    return this.dir;
  }
  // Resolves to the address of a server that has already proved it works.
  start() {
    if (this.closed) return Promise.reject(Error("Opensky is closing."));
    if (this.url) return Promise.resolve(this.url);
    this.starting ??= this.launch().finally(() => (this.starting = null));
    return this.starting;
  }
  async launch() {
    let failure;
    for (let attempt = 0; attempt < 3 && !this.closed; attempt++) {
      try {
        return await this.open(this.programs[0]);
      } catch (error) {
        failure = error;
        // It already had a full minute. Don't keep someone waiting for three.
        if (error.name === "TimeoutError") break;
        // This PC can't run the faster build. Stay on the compatible one.
        if (error.code === illegalInstruction && this.programs.length > 1)
          this.programs = this.programs.slice(1);
      }
    }
    throw failure ?? Error("Opensky is closing.");
  }
  async open(program) {
    const port = await freePort();
    if (this.closed) throw Error("Opensky is closing.");
    // Web pages can send requests to a local port, so the path is a secret.
    const path = "/" + randomBytes(16).toString("hex");
    const url = "http://127.0.0.1:" + port + path;
    const child = this.spawn(join(this.dir, program), this.args(port, path), {
      cwd: this.folder(),
      windowsHide: true,
      // The server exits when this pipe closes, even if Opensky crashes.
      stdio: ["pipe", "ignore", "ignore"],
    });
    this.child = child;
    const controller = new AbortController();
    const exited = new Promise((_, reject) => {
      const end = (error) => {
        if (this.child === child) this.child = this.url = null;
        reject(error);
        controller.abort();
      };
      child.once("error", end);
      child.once("exit", (code) =>
        end(
          Object.assign(Error(program + " exited with " + code + "."), {
            code,
          }),
        ),
      );
    });
    exited.catch(() => {});
    child.stdin?.on("error", () => {});
    try {
      await Promise.race([exited, this.check(url, controller.signal)]);
    } catch (error) {
      // A crash can break the connection before its exit code arrives. Wait a
      // moment for the code, since it decides which build to try next.
      let cause = error;
      if (this.child === child && error.name !== "TimeoutError")
        await Promise.race([
          exited.catch((exit) => (cause = exit)),
          delay(500, undefined, { signal: controller.signal }).catch(() => {}),
        ]);
      controller.abort();
      child.kill();
      if (this.child === child) this.child = null;
      throw cause;
    }
    if (this.child !== child) throw Error("The server stopped.");
    return (this.url = url);
  }
  async check(url, stopped) {
    const signal = AbortSignal.any([
      stopped,
      AbortSignal.timeout(this.timeout),
    ]);
    const options = { redirect: "error", signal };
    for (;;) {
      const res = await this.request(url + "/health", options).catch(() => {});
      signal.throwIfAborted();
      if (res?.ok && (await res.json().catch(() => {}))?.status === "ok") break;
      await delay(50, undefined, { signal }).catch(() =>
        signal.throwIfAborted(),
      );
    }
    await this.warm(url, options);
  }
  close() {
    this.closed = true;
    this.url = null;
    this.child?.stdin?.end();
    this.child?.kill();
    this.child = null;
  }
}

// Windows backends that live next to the original Whisper files. Each is a
// loopback server with the same /health and /inference protocol. SenseVoice is
// the default Chinese recogniser; the old X-ASR and Whisper remain switchable.
const extras = {
  sensevoice: {
    files: [
      "sensevoice/server.py",
      "sensevoice/model.int8.onnx",
      "sensevoice/tokens.txt",
    ],
    program: "sensevoice/venv/Scripts/python.exe",
    args: (dir, port, path) => [
      join(dir, "sensevoice", "server.py"),
      "--port",
      String(port),
      "--request-path",
      path,
      "--threads",
      "4",
    ],
  },
  xasr: {
    files: [
      "xasr/server.py",
      "xasr/model/encoder-480ms.onnx",
      "xasr/model/decoder-480ms.onnx",
      "xasr/model/joiner-480ms.onnx",
      "xasr/model/tokens.txt",
    ],
    program: "xasr/venv/Scripts/python.exe",
    args: (dir, port, path) => [
      join(dir, "xasr", "server.py"),
      "--port",
      String(port),
      "--request-path",
      path,
    ],
  },
};
const backendOrder = ["sensevoice", "xasr", "whisper"];

function backendAvailable(dir, platform, name) {
  if (name === "whisper")
    return files(platform).every((file) => existsSync(join(dir, file)));
  if (platform !== "win32" || !Object.hasOwn(extras, name)) return false;
  return extras[name].files.every((file) => existsSync(join(dir, file))) && !!speechProgram(dir, name);
}

// The packaged runtime is relocatable. Existing local venv installs still work.
function speechProgram(dir, name) {
  const portable = `${name}/python/python.exe`;
  const suffix = name === "xasr" ? "314" : "312";
  if ([portable, `${name}/python/python${suffix}.dll`, `${name}/python/python${suffix}._pth`,
    `${name}/python/Lib/site-packages/numpy`, `${name}/python/Lib/site-packages/sherpa_onnx`].every(file => existsSync(join(dir, file)))) return portable;
  const legacy = extras[name].program;
  if (existsSync(join(dir, legacy))) return legacy;
}

// options.backend: "auto" (default), "sensevoice", "xasr" or "whisper".
// Auto prefers the new Chinese model and falls back to the older installs.
class WhisperServer extends PackagedServer {
  constructor(dir, options = {}) {
    super(dir, options);
    this.requested = options.backend || "auto";
    this.backend =
      this.requested === "auto"
        ? backendOrder.find((name) => backendAvailable(dir, this.platform, name)) ||
          "whisper"
        : this.requested;
    if (this.backend !== "whisper" && !Object.hasOwn(extras, this.backend))
      throw Error("Unknown speech backend: " + this.backend);
    if (extras[this.backend]) this.programs = [speechProgram(dir, this.backend) ?? extras[this.backend].program];
  }
  available() {
    return backendAvailable(this.dir, this.platform, this.backend);
  }
  args(port, path) {
    if (extras[this.backend])
      return extras[this.backend].args(this.dir, port, path);
    // Use a relative model path. The server can't open one that contains
    // characters outside the Windows code page, like some account names.
    return [
      ["--host", "127.0.0.1", "--port", String(port)],
      ["--request-path", path, "--model", model],
    ].flat();
  }
  async warm(url, options) {
    // Transcribe silence once. This loads the graphics code on a Mac and finds
    // an unsupported processor on Windows before anyone speaks.
    const form = new FormData();
    const silence = wave(Buffer.alloc(32000), 16000).split(",")[1];
    form.append(
      "file",
      new Blob([Buffer.from(silence, "base64")], { type: "audio/wav" }),
      "silence.wav",
    );
    form.append("response_format", "json");
    const res = await this.request(url + "/inference", {
      ...options,
      method: "POST",
      body: form,
    });
    if (!res.ok) throw Error("Whisper returned " + res.status + ".");
    await res.arrayBuffer();
  }
}
module.exports = {
  PackagedServer,
  WhisperServer,
  backendAvailable,
  backendOrder,
  extras,
  files,
  programs,
  model,
  modelDigest,
};
