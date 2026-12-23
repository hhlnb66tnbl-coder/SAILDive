const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { CustomGateway } = require("../app/vercel");
const {
  recoverableFailure,
  classifyStopMessage,
  autoRetryAllowed,
} = require("../app/task-recovery");
const {
  MAX_TASK_ROUNDS,
  TASK_ROUND_LIMIT_MESSAGE,
  AUTO_RETRY_LIMIT,
} = require("../app/task-log");

const FRAME = "data:image/jpeg;base64,AA==";
const click = { action: "click", x: 100, y: 200, effect: "none" };
const wait = { action: "wait", effect: "none" };

function desktop(id, steps) {
  return Response.json({
    choices: [
      {
        message: {
          role: "assistant",
          tool_calls: [
            {
              id,
              type: "function",
              function: {
                name: "desktop",
                arguments: JSON.stringify({ steps }),
              },
            },
          ],
        },
      },
    ],
  });
}
function answer(content) {
  return Response.json({
    choices: [{ message: { role: "assistant", content } }],
  });
}
function parallel(calls) {
  return Response.json({
    choices: [
      {
        message: {
          role: "assistant",
          tool_calls: calls.map(([id, steps]) => ({
            id,
            type: "function",
            function: { name: "desktop", arguments: JSON.stringify({ steps }) },
          })),
        },
      },
    ],
  });
}

// A fake gateway with the same callbacks main.js gives a real client. It never
// sends input anywhere; only the step list and request count are recorded.
function session(respond, { onAct, needsVerification } = {}) {
  const seen = {
    requests: 0,
    frames: 0,
    actions: [],
    answers: [],
    errors: [],
    events: [],
    states: [],
  };
  const callbacks = {
    baseUrl: "http://127.0.0.1:1/v1",
    model: "test-vision",
    preferences: "",
    arm() {},
    cancel() {},
    status() {},
    tr: (text) => text,
    frame: async () => {
      seen.frames++;
      return FRAME;
    },
    act: async (steps) => {
      seen.actions.push(steps.map((step) => ({ ...step })));
      if (onAct) return await onAct(steps, seen);
      return "Executed";
    },
    done: (text) => seen.answers.push(text),
    error: (message) => seen.errors.push(message),
    taskEvent: (event, data) => seen.events.push({ event, ...data }),
    taskState: (state, data) => seen.states.push({ state, ...data }),
    ...(needsVerification ? { needsVerification } : {}),
  };
  const client = new CustomGateway("test-only", callbacks, async () => {
    seen.requests++;
    return respond(seen.requests, seen);
  });
  return { client, seen };
}

test("a multi-step task keeps planning after each successful tool call", async () => {
  const replies = [
    desktop("step-1", [click]),
    desktop("step-2", [{ action: "type", text: "hello", effect: "none" }]),
    desktop("step-3", [{ action: "press", text: "enter", effect: "none" }]),
    answer("Done"),
  ];
  const { client, seen } = session(() => replies.shift());
  await client.ask("Do the sample three-step task");
  assert.equal(seen.requests, 4);
  assert.equal(seen.frames, 4);
  assert.deepEqual(
    seen.actions.map((steps) => steps.map((step) => step.action)),
    [["click"], ["type"], ["press"]],
  );
  assert.deepEqual(seen.answers, ["Done"]);
  assert.deepEqual(seen.errors, []);
  assert.deepEqual(
    seen.events
      .filter((item) => item.event === "model_round")
      .map((item) => item.round),
    [1, 2, 3, 4],
  );
  assert.ok(
    seen.events.some((item) => item.event === "next_round" && item.round === 2),
    "after step 1 the log must show that model round 2 is scheduled",
  );
  assert.equal(
    seen.events.filter((item) => item.event === "tool_call").length,
    3,
  );
  assert.equal(
    seen.events.filter((item) => item.event === "model_request").length,
    4,
  );
  assert.doesNotMatch(JSON.stringify(seen.events), /data:image/);
});

test("parallel tool calls run nothing and are replanned one at a time", async () => {
  const replies = [
    parallel([
      ["parallel-1", [click]],
      ["parallel-2", [wait]],
    ]),
    desktop("single-1", [wait]),
    answer("Done"),
  ];
  const { client, seen } = session(() => replies.shift());
  await client.ask("Do one safe step from a fresh screen");
  assert.equal(seen.requests, 3);
  assert.deepEqual(seen.actions, [[wait]]);
  assert.deepEqual(seen.answers, ["Done"]);
  assert.deepEqual(seen.errors, []);
  assert.ok(
    seen.events.some(
      (item) =>
        item.event === "recovery" && item.reason === "multiple_tool_calls",
    ),
  );
});
test("an unverified step gets a fresh observation instead of ending the task", async () => {
  let pending = true;
  const replies = [
    desktop("verify-1", [click]),
    answer("Notepad is open."),
    desktop("verify-2", [wait]),
    answer("Done"),
  ];
  const { client, seen } = session(() => replies.shift(), {
    needsVerification: () =>
      pending ? "The last action could not be confirmed from the screen." : "",
    onAct: async (_steps, current) => {
      if (current.requests >= 3) pending = false;
      return "Executed";
    },
  });
  await client.ask("Open the sample document and confirm it is ready");
  assert.equal(seen.requests, 4);
  assert.equal(seen.frames, 4);
  assert.deepEqual(seen.answers, ["Done"]);
  assert.deepEqual(seen.errors, []);
  assert.equal(seen.actions.length, 2);
  assert.equal(
    seen.events.filter(
      (item) =>
        item.event === "replan" && item.reason === "verification_pending",
    ).length,
    1,
  );
  assert.equal(
    seen.events.find((item) => item.event === "model_round" && item.round === 3)
      .reason,
    "verification",
  );
});

test("a recoverable Guard error re-observes and replans without replaying the call", async () => {
  let attempts = 0;
  const replies = [
    desktop("retry-1", [click]),
    desktop("retry-2", [wait]),
    answer("Done"),
  ];
  const { client, seen } = session(() => replies.shift(), {
    onAct: async () => {
      if (++attempts === 1)
        throw Error("Paused · The target changed. Ask again.");
      return "Executed";
    },
  });
  await client.ask("Continue after the page changes");
  assert.equal(seen.requests, 3);
  assert.equal(seen.frames, 3);
  assert.deepEqual(seen.errors, []);
  assert.deepEqual(seen.answers, ["Done"]);
  assert.equal(seen.actions.length, 2);
  assert.deepEqual(seen.actions[0], [click]);
  assert.deepEqual(seen.actions[1], [wait]);
  assert.ok(
    seen.events.some(
      (item) => item.event === "recovery" && item.reason === "target_changed",
    ),
  );
  assert.ok(
    seen.events.some(
      (item) => item.event === "replan" && item.reason === "target_changed",
    ),
  );
  assert.ok(seen.states.some((item) => item.state === "RECOVERING"));
  assert.ok(seen.states.some((item) => item.state === "RUNNING"));
});

test("a non-recoverable Guard refusal stops the task without another request", async () => {
  const { client, seen } = session(() => desktop("blocked-1", [click]), {
    onAct: async () => {
      throw Error("Paused · You took control");
    },
  });
  await client.ask("Do not continue after takeover");
  assert.equal(seen.requests, 1);
  assert.equal(seen.actions.length, 1);
  assert.deepEqual(seen.answers, []);
  assert.deepEqual(seen.errors, ["Paused · You took control"]);
  assert.equal(
    seen.events.filter((item) => item.event === "recovery").length,
    0,
  );
});

test("recoverable failures stop after three recovery attempts and report the limit", async () => {
  const { client, seen } = session(
    (request) => desktop("limit-" + request, [wait]),
    {
      onAct: async () => {
        throw Error("Paused · The target changed. Ask again.");
      },
    },
  );
  await client.ask("Try a screen that keeps changing");
  assert.equal(seen.requests, 4);
  assert.equal(seen.actions.length, 4);
  assert.deepEqual(seen.errors, ["Paused · The target changed. Ask again."]);
  assert.equal(
    seen.events.filter((item) => item.event === "recovery").length,
    3,
  );
  assert.ok(
    seen.events.some(
      (item) => item.event === "limit" && item.kind === "recoveries",
    ),
  );
});

test("verification review is bounded and never replays the completed action", async () => {
  const replies = [
    desktop("once-1", [click]),
    answer("I think that worked."),
    answer("The screen may show it now."),
    answer("I still cannot confirm it."),
  ];
  const { client, seen } = session(() => replies.shift(), {
    needsVerification: () =>
      "The last action could not be confirmed from the screen.",
  });
  await client.ask("Do one thing and verify it");
  assert.equal(seen.actions.length, 1);
  assert.equal(seen.requests, 4);
  assert.equal(
    seen.events.filter(
      (item) =>
        item.event === "replan" && item.reason === "verification_pending",
    ).length,
    2,
  );
  assert.deepEqual(
    seen.events
      .filter((item) => item.event === "model_round")
      .map((item) => item.reason),
    ["initial", "continue", "verification", "verification"],
  );
  assert.deepEqual(seen.answers, ["I still cannot confirm it."]);
  assert.deepEqual(seen.errors, []);
});

test("the configured round limit is logged and reported", async () => {
  const { client, seen } = session((request) =>
    desktop("round-" + request, [wait]),
  );
  await client.ask("Wait forever");
  assert.equal(seen.requests, MAX_TASK_ROUNDS);
  assert.equal(seen.actions.length, MAX_TASK_ROUNDS);
  assert.deepEqual(seen.errors, [TASK_ROUND_LIMIT_MESSAGE]);
  assert.ok(
    seen.events.some(
      (item) => item.event === "limit" && item.kind === "rounds",
    ),
  );
});

test("only exact recoverable Guard messages enter the retry path", () => {
  for (const text of [
    "Paused · The target changed. Ask again.",
    "Paused · Waiting for a new screen.",
    "Paused · That action had no visible effect.",
    "No current screen. Paused.",
  ]) {
    const failure = recoverableFailure(Error(text));
    assert(failure, text);
    assert.ok(failure.feedback.length > 20);
    assert.match(failure.feedback, /new screenshot/i);
  }
  const noVisible = recoverableFailure(
    Error("Paused · That action had no visible effect."),
  );
  assert.match(noVisible.feedback, /keyboard/i);
  assert.match(noVisible.feedback, /backspace/i);
  assert.match(
    noVisible.feedback,
    /one press text "backspace" step per character/i,
  );
  for (const text of [
    "Paused · You took control",
    "Action cancelled",
    "Paused · Another action is pending.",
    "Paused · Duplicate tool request.",
    "Paused after 20 steps. Ask to continue.",
    "DeepSeek rate limit reached. Try again shortly.",
    "",
  ])
    assert.equal(recoverableFailure(Error(text)), null, text);
});

test("stop messages map to the requested final outcomes", () => {
  const cases = [
    ["", "user_cancelled"],
    ["Paused · You took control", "user_cancelled"],
    ["Paused · The target changed. Ask again.", "recoverable_error"],
    ["Paused · That action had no visible effect.", "recoverable_error"],
    ["DeepSeek rate limit reached. Try again shortly.", "recoverable_error"],
    [TASK_ROUND_LIMIT_MESSAGE, "timeout"],
    ["Gemini Live timed out. Start again to retry.", "timeout"],
    ["Task timed out after 10 minutes.", "timeout"],
    ["Action cancelled", "safety_blocked"],
    ["Paused · Duplicate tool request.", "safety_blocked"],
    ["Something unexpected broke.", "unrecoverable_error"],
  ];
  for (const [message, outcome] of cases)
    assert.equal(classifyStopMessage(message).outcome, outcome, message);
  assert.equal(classifyStopMessage("", { blocked: false }).reason, "user_stop");
  assert.equal(
    classifyStopMessage(TASK_ROUND_LIMIT_MESSAGE).reason,
    "round_limit",
  );
});

test("whole-task auto retry excludes user control, consent and credential failures", () => {
  for (const [message, outcome] of [
    ["Invalid text", "unrecoverable_error"],
    ["Paused · The target changed. Ask again.", "recoverable_error"],
    ["Task timed out after 10 minutes.", "timeout"],
    ["Unsupported shortcut", "safety_blocked"],
    ["Invalid text", "safety_blocked"],
    [
      "DeepSeek request failed. Check your network and API key.",
      "recoverable_error",
    ],
  ])
    assert.equal(autoRetryAllowed(message, outcome), true, message);
  for (const [message, outcome] of [
    ["", "user_cancelled"],
    ["Paused · You took control", "user_cancelled"],
    ["Action cancelled", "safety_blocked"],
    ["Check your DeepSeek API key.", "recoverable_error"],
    ["DeepSeek rate limit reached. Try again shortly.", "recoverable_error"],
    [
      "Paused · Couldn’t confirm this button. No second click was sent.",
      "safety_blocked",
    ],
    ["Something unexpected broke.", "model_stopped"],
  ])
    assert.equal(autoRetryAllowed(message, outcome), false, message);
});

function stopRetryFixture({
  message = "Invalid text",
  retries = 0,
  voice = false,
} = {}) {
  const source = fs.readFileSync(
    path.join(__dirname, "../app/main.js"),
    "utf8",
  );
  const start = source.indexOf("function stop(message");
  const stop = source.slice(
    start,
    source.indexOf("function listeningTip(", start),
  );
  const events = { run: [], ended: [], records: [], problems: [] };
  const request = { text: "do the task", autoRetries: retries };
  let scheduled;
  const context = {
    voice,
    busy: true,
    request,
    acted: true,
    candidate: undefined,
    holding: false,
    lesson: null,
    setup: null,
    guard: { blocked: false, reason: null },
    originals: new Map(),
    epoch: 10,
    taskJournal: { record: (name, data) => events.records.push([name, data]) },
    autoRetryAllowed,
    classifyStopMessage,
    redactText: (value) => value,
    AUTO_RETRY_LIMIT,
    AUTO_RETRY_DELAY: 600,
    autoRetryTimer: null,
    clearAutoRetry() {},
    skipFailedOperation() {
      return false;
    },
    windowOnly: { clear() {} },
    forgetLesson() {},
    numbers: { clear() {} },
    shortcuts: { reset() {} },
    clearTimeout() {},
    idleTimer: 1,
    escapeTimer: 1,
    cancel() {
      context.epoch++;
    },
    sharing: { end() {} },
    live: null,
    driver: {},
    closeLabelWorker() {},
    visibility: { cancelFocus() {}, restore() {} },
    presence: { setToolTip() {} },
    globalShortcut: { unregister() {} },
    clearBarCaptureProtection() {},
    ui() {},
    end() {},
    problem: (value) => events.problems.push(value),
    run: (input, number) => events.run.push([input, number]),
    endTask(outcome, reason, detail) {
      events.ended.push([outcome, reason, detail]);
      context.taskJournal = null;
    },
    setTimeout(fn, ms) {
      scheduled = { fn, ms };
      return 1;
    },
  };
  vm.createContext(context);
  vm.runInContext(stop, context);
  context.stop(message);
  return { context, events, scheduled };
}

test("a failed task schedules the same request again without needing the Retry button", () => {
  const { context, events, scheduled } = stopRetryFixture();
  assert.ok(scheduled);
  assert.equal(scheduled.ms, 600);
  assert.equal(context.request.autoRetries, 1);
  assert.ok(events.records.some(([name]) => name === "auto_retry"));
  assert.deepEqual(events.run, []);
  scheduled.fn();
  assert.deepEqual(events.run, [["do the task", undefined]]);
});

test("whole-task auto retry stays bounded and never runs after voice or user control", () => {
  const exhausted = stopRetryFixture({ retries: AUTO_RETRY_LIMIT });
  assert.equal(exhausted.scheduled, undefined);
  assert.deepEqual(exhausted.events.run, []);
  const voice = stopRetryFixture({ voice: true });
  assert.equal(voice.scheduled, undefined);
  const control = stopRetryFixture({ message: "Paused · You took control" });
  assert.equal(control.scheduled, undefined);
});
