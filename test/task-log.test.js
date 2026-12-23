const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  TaskLog,
  OUTCOMES,
  TASK_TIMEOUT_MS,
  redactText,
  summarizeSteps,
  pruneTaskLogs,
} = require("../app/task-log");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "saildive-task-log-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function lines(file) {
  return fs
    .readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

test("every task gets a unique id and the required six outcomes exist", (t) => {
  assert.deepEqual(OUTCOMES, [
    "completed",
    "user_cancelled",
    "safety_blocked",
    "recoverable_error",
    "unrecoverable_error",
    "model_stopped",
    "timeout",
  ]);
  assert.ok(TASK_TIMEOUT_MS > 0);
  const dir = fixture(t);
  const now = () => new Date(1700000000000);
  const one = new TaskLog({
    instruction: "one",
    directory: dir,
    now,
    random: () => "aaaa",
  });
  const two = new TaskLog({
    instruction: "two",
    directory: dir,
    now,
    random: () => "bbbb",
  });
  assert.notEqual(one.id, two.id);
  assert.notEqual(one.file, two.file);
  assert.equal(one.id.startsWith("task-"), true);
});

test("the journal records instructions, states, events and a single final outcome", (t) => {
  const dir = fixture(t);
  let tick = 0;
  const now = () => new Date(1700000000000 + tick++ * 1000);
  const journal = new TaskLog({
    instruction: "Open Notepad. password=hunter22 key sk-1234567890abcdef",
    input: "voice",
    provider: "deepseek",
    model: "deepseek-flash",
    directory: dir,
    now,
    random: () => "abcd1234",
  });
  journal.setState("RECOVERING", { reason: "target_changed" });
  journal.recovery("target_changed", { attempt: 1 });
  journal.setState("RUNNING", { reason: "replanned" });
  journal.record("model_request", { round: 2, hasImage: true });
  journal.record("model_response", { round: 2, kind: "tool_call" });
  assert.equal(journal.end("completed", { reason: "final_answer" }), true);
  const before = lines(journal.file);
  assert.equal(journal.record("late", {}), false);
  assert.equal(journal.end("timeout", {}), false);
  assert.deepEqual(lines(journal.file), before);
  assert.equal(before[0].event, "task_started");
  assert.equal(before[0].taskId, journal.id);
  assert.match(before[0].instruction, /Open Notepad/);
  assert.doesNotMatch(JSON.stringify(before), /hunter22|sk-1234567890abcdef/);
  assert.equal(before.at(-1).event, "task_ended");
  assert.equal(before.at(-1).outcome, "completed");
  assert.equal(before.at(-1).state, "COMPLETED");
  assert.equal(before.at(-1).reason, "final_answer");
  assert.equal(before.at(-1).recoveries, 1);
  assert.ok(
    before.some(
      (entry) => entry.event === "state_changed" && entry.to === "RECOVERING",
    ),
  );
  assert.ok(before.every((entry) => entry.taskId === journal.id && entry.at));
});

test("failure outcomes become FAILED or CANCELLED and always carry a reason", (t) => {
  const dir = fixture(t);
  for (const [outcome, state] of [
    ["user_cancelled", "CANCELLED"],
    ["timeout", "FAILED"],
    ["safety_blocked", "FAILED"],
    ["model_stopped", "FAILED"],
  ]) {
    const journal = new TaskLog({ instruction: outcome, directory: dir });
    assert.equal(journal.end(outcome, { reason: "why" }), true);
    const ended = lines(journal.file).at(-1);
    assert.equal(ended.outcome, outcome);
    assert.equal(ended.state, state);
    assert.equal(ended.reason, "why");
  }
});

test("redaction and step summaries never store typed values or image data", () => {
  const raw = [
    "Authorization: Bearer abcdef1234567890",
    "api_key=abc123456",
    "sk-1234567890abcdef",
    "AIzaExample123456",
    "data:image/png;base64," + "A".repeat(100),
    "密码是hunter22",
  ].join(" ");
  const clean = redactText(raw);
  assert.doesNotMatch(
    clean,
    /abcdef1234567890|abc123456|1234567890abcdef|Example123456|hunter22/,
  );
  assert.match(clean, /\[image omitted\]/);
  const summary = summarizeSteps([
    { action: "type", text: "my secret private text", effect: "none" },
    { action: "click", x: 10.4, y: 20.6, effect: "none" },
  ]);
  assert.equal(summary.count, 2);
  assert.deepEqual(summary.actions[0], {
    action: "type",
    effect: "none",
    characters: 22,
  });
  assert.equal(summary.actions[1].x, 10);
  assert.doesNotMatch(JSON.stringify(summary), /secret|private/);
});

test("old task logs are pruned without touching other files", (t) => {
  const dir = fixture(t);
  const old = path.join(dir, "task-old.jsonl");
  const note = path.join(dir, "notes.txt");
  fs.writeFileSync(old, "{}");
  fs.writeFileSync(note, "keep");
  const oldTime = new Date(2000, 0, 1);
  fs.utimesSync(old, oldTime, oldTime);
  pruneTaskLogs(dir, { now: () => Date.now() });
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(note), true);
});

test("a task caught between states reports WAITING_APPROVAL and VERIFYING", (t) => {
  const dir = fixture(t);
  const journal = new TaskLog({ instruction: "approval", directory: dir });
  journal.setState("WAITING_APPROVAL", { kind: "send" });
  journal.setState("RUNNING", { reason: "approval_resolved" });
  journal.setState("VERIFYING", { round: 2 });
  journal.setState("RECOVERING", { reason: "target_changed" });
  journal.end("model_stopped", { reason: "result_unverified" });
  const states = lines(journal.file)
    .filter((entry) => entry.event === "state_changed")
    .map((entry) => entry.to);
  assert.deepEqual(states, [
    "WAITING_APPROVAL",
    "RUNNING",
    "VERIFYING",
    "RECOVERING",
  ]);
  assert.equal(lines(journal.file).at(-1).state, "FAILED");
});
