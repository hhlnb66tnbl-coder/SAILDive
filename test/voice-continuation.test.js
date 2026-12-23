const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  vm = require("node:vm");
const main = fs.readFileSync(path.join(__dirname, "../app/main.js"), "utf8");
const bar = fs.readFileSync(path.join(__dirname, "../app/bar.js"), "utf8");
const skip = main.slice(
  main.indexOf("function skipFailedOperation("),
  main.indexOf(
    "function stop(message",
    main.indexOf("function skipFailedOperation("),
  ),
);
const stopBody = main.slice(
  main.indexOf("function stop(message"),
  main.indexOf("function listeningTip("),
);
const finishBody = main.slice(
  main.indexOf('function finish(message, kind = "done")'),
  main.indexOf(
    "// Only monitor physical input",
    main.indexOf('function finish(message, kind = "done")'),
  ),
);
const target = "Paused · The target changed. Ask again.";
function fixture({ voice = true, provider = "deepseek", fail = false } = {}) {
  const events = [];
  const context = {
    voice,
    busy: true,
    request: { text: "test" },
    acted: true,
    candidate: {},
    holding: "interrupted",
    lesson: null,
    setup: null,
    guard: { lost: false, blocked: false },
    originals: new Map([["translated", target]]),
    provider: () => provider,
    live: {
      close() {
        events.push("close-client");
      },
    },
    numbers: {
      clear() {
        events.push("clear-numbers");
      },
    },
    shortcuts: {
      reset() {
        events.push("reset-shortcuts");
      },
    },
    clearTimeout() {},
    idleTimer: 1,
    escapeTimer: 1,
    cancel({ keepWarm }) {
      events.push(["cancel", keepWarm]);
    },
    visibility: {
      cancelFocus() {
        events.push("cancel-focus");
      },
      restore(x) {
        events.push(["restore", x]);
      },
    },
    connect() {
      events.push("connect");
      if (fail) throw Error("API key unavailable");
      context.live = { audio() {} };
    },
    presence: {
      setToolTip() {
        events.push("listening-tip");
      },
    },
    listeningTip: () => "Listening",
    watchEscape() {
      events.push("escape");
    },
    end: (kind, text) => events.push(["end", kind, text]),
    ui: (name, value) => events.push([name, value]),
    stop() {
      events.push("full-stop");
      context.voice = false;
    },
    problem: (message) => events.push(["problem", message]),
    tr: (x, values) => x.replace("{reason}", values?.reason || ""),
  };
  vm.createContext(context);
  vm.runInContext(skip, context);
  return { context, events };
}
test("target change discards the old turn and reconnects the existing microphone session", () => {
  const { context, events } = fixture();
  assert.equal(context.skipFailedOperation("translated"), true);
  assert.equal(context.voice, true);
  assert.equal(context.busy, false);
  assert.equal(context.request, undefined);
  assert.equal(context.acted, false);
  assert.equal(typeof context.live.audio, "function");
  assert(events.some((x) => Array.isArray(x) && x[0] === "cancel" && x[1]));
  assert(events.includes("close-client"));
  assert(events.includes("connect"));
  assert(!events.includes("full-stop"));
  assert(
    events.some(
      (x) => Array.isArray(x) && x[0] === "end" && x[1] === "skipped",
    ),
  );
});
test("a second failed operation still keeps voice live; microphone faults and manual stops take the normal path", () => {
  const { context, events } = fixture();
  assert.equal(
    context.skipFailedOperation("Paused · Waiting for a new screen."),
    true,
  );
  context.live.close = () => events.push("close-client");
  assert.equal(
    context.skipFailedOperation("Display changed. Ask again."),
    true,
  );
  assert.equal(context.voice, true);
  for (const reason of [
    "Unsupported app",
    "Unsupported shortcut",
    "Invalid region",
    "Paused · You took control",
    "Paused · Another action is pending.",
    "Action cancelled",
    "Voice stopped unexpectedly.",
    "Couldn’t confirm the result.",
  ]) {
    context.live.close = () => events.push("close-client");
    assert.equal(context.skipFailedOperation(reason), true);
    assert.equal(context.voice, true);
  }
  for (const reason of [
    "",
    "Voice stopped. Check your microphone and try again.",
  ])
    assert.equal(context.skipFailedOperation(reason), false);
  assert.equal(
    fixture({ provider: "chatgpt" }).context.skipFailedOperation(target),
    false,
  );
});
test("typed target failure skips the command without activating a microphone", () => {
  const { context, events } = fixture({ voice: false });
  assert.equal(context.skipFailedOperation(target), true);
  assert.equal(context.voice, false);
  assert(events.includes("full-stop"));
  assert(!events.includes("connect"));
});
test("if the voice client cannot be recreated, stop rather than falsely showing listening", () => {
  const { context, events } = fixture({ fail: true });
  assert.equal(context.skipFailedOperation(target), true);
  assert.equal(context.voice, false);
  assert(events.includes("full-stop"));
  assert(events.some((x) => Array.isArray(x) && x[0] === "problem"));
});
test("main keeps voice alive for exhausted stop errors but no longer skips verification results", () => {
  assert(stopBody.includes("classifyStopMessage(original"));
  assert(stopBody.includes("endTask(ending.outcome, ending.reason"));
  assert(
    stopBody.includes(
      "if (message && !retryPlanned && skipFailedOperation(message)) return",
    ),
  );
  assert(!finishBody.includes("skipFailedOperation"));
  assert(finishBody.includes("endTask(outcome, reason"));
  const end = bar.slice(
    bar.indexOf("function finish({ kind, text, notice: problem })"),
    bar.indexOf("panel.onmouseenter"),
  );
  const events = [];
  const context = {
    voice: true,
    mode: "working",
    said: "",
    doneTimer: 0,
    startErrorTimer: 1,
    waiting: true,
    clearTimeout() {},
    closeSheet() {
      events.push("close");
    },
    show(next, text = "") {
      events.push([next, text]);
      context.mode = next;
      context.said = text;
    },
    announce() {},
    setTimeout() {
      return 1;
    },
  };
  vm.createContext(context);
  vm.runInContext(end, context);
  context.finish({ kind: "skipped", text: "Skipped, listening." });
  assert.equal(context.voice, true);
  assert.equal(context.mode, "listening");
  assert.deepEqual(events, [
    ["close"].flat()[0],
    ["listening", "Skipped, listening."],
  ]);
});
test("actual DeepSeek validation failure reconnects the voice client and accepts the next audio block", async () => {
  const { DeepSeek } = require("../app/deepseek");
  const { context, events } = fixture();
  let requests = 0,
    actions = 0;
  function client() {
    return new DeepSeek(
      "test-only",
      {
        model: "deepseek-flash",
        preferences: "",
        language: "zh-Hans",
        arm() {},
        cancel() {},
        status() {},
        frame: async () => "data:image/jpeg;base64,AA==",
        act: async () => {
          actions++;
        },
        done() {},
        error: (message) => context.skipFailedOperation(message),
      },
      async () =>
        Response.json({
          choices: [
            {
              message: {
                role: "assistant",
                tool_calls: [
                  {
                    id: "mock_" + ++requests,
                    type: "function",
                    function: {
                      name: "desktop",
                      arguments: JSON.stringify({
                        steps: [
                          {
                            action: "open",
                            text: "fictional unlisted app",
                            effect: "none",
                          },
                        ],
                      }),
                    },
                  },
                ],
              },
            },
          ],
        }),
    );
  }
  context.connect = () => {
    context.live = client();
    events.push("connect");
    return context.live;
  };
  const old = client();
  context.live = old;
  await old.ask("Open the application");
  assert.equal(requests, 4);
  assert.equal(actions, 0);
  assert.equal(old.closed, true);
  assert.notEqual(context.live, old);
  assert.equal(context.voice, true);
  context.live.audio(Buffer.alloc(640));
  assert.equal(context.live.speech.parts.length, 1);
  assert(!events.includes("full-stop"));
  context.live.close();
});
