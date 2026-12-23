// A small, local-only record of what one AI task did. It deliberately keeps
// screenshots, typed values, keys and model prose out of the file. Each line
// is JSON so a report can be read without the rest of the app.
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const OUTCOMES = Object.freeze([
  "completed",
  "user_cancelled",
  "safety_blocked",
  "recoverable_error",
  "unrecoverable_error",
  "model_stopped",
  "timeout",
]);
const STATES = Object.freeze([
  "RUNNING",
  "VERIFYING",
  "RECOVERING",
  "WAITING_APPROVAL",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
]);
const TASK_TIMEOUT_MS = 10 * 60 * 1000;
const RECOVERY_LIMIT = 3;
const AUTO_RETRY_LIMIT = 3;
// The installed SAILDive build already extended the upstream 20-round cap for
// long desktop jobs. Keep that finite budget in one place for every provider.
const MAX_TASK_ROUNDS = 64;
const TASK_ROUND_LIMIT_MESSAGE = `Paused after ${MAX_TASK_ROUNDS} rounds. Ask to continue.`;
const LOG_KEEP = 30;
const LOG_AGE_MS = 14 * 24 * 60 * 60 * 1000;

// Hide the main shapes that can carry a credential or verbatim private text.
// Callers never pass screenshots or typed step values at all.
function redactText(value, limit = 2000) {
  let text = typeof value === "string" ? value : String(value ?? "");
  text = text
    .replace(
      /data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+/gi,
      "[image omitted]",
    )
    .replace(/\b(?:sk|rk|pk)-[a-z0-9_-]{8,}/gi, "[redacted key]")
    .replace(/\bAIza[a-z0-9_-]{8,}/gi, "[redacted key]")
    .replace(/\bvck_[a-z0-9_-]{8,}/gi, "[redacted key]")
    .replace(/\b(?:gh[pousr]_|github_pat_)[a-z0-9_]{8,}/gi, "[redacted key]")
    .replace(/\bxox[baprs]-[a-z0-9-]{8,}/gi, "[redacted key]")
    .replace(/\bBearer\s+[a-z0-9._~+/-]{8,}=*/gi, "Bearer [redacted]")
    .replace(
      /\b(api[ _-]?key|access[ _-]?token|password|passcode|secret)\b\s*(?:is|[:=：])?\s*[^\s,;]{4,}/gi,
      "$1 [redacted]",
    )
    .replace(
      /(密码|密碼|口令|验证码|驗證碼|密钥|密鑰|金钥|金鑰)\s*(?:是|为|為|[:：])?\s*[^\s，。；;]{2,}/g,
      "$1 [redacted]",
    );
  if (text.length > limit) text = text.slice(0, limit) + " … [truncated]";
  return text;
}

// Keep the useful shape of a plan without ever recording a typed value.
function summarizeSteps(steps) {
  if (!Array.isArray(steps)) return { count: 0, actions: [] };
  return {
    count: steps.length,
    actions: steps.slice(0, 8).map((step) => {
      const action =
        typeof step?.action === "string" ? step.action.slice(0, 40) : "invalid";
      const item = { action };
      if (typeof step?.effect === "string")
        item.effect = step.effect.slice(0, 20);
      if (Number.isFinite(step?.x)) item.x = Math.round(step.x);
      if (Number.isFinite(step?.y)) item.y = Math.round(step.y);
      if (Number.isFinite(step?.dy)) item.dy = step.dy;
      if (action === "type") item.characters = String(step.text ?? "").length;
      return item;
    }),
  };
}

function pruneTaskLogs(
  directory,
  { keep = LOG_KEEP, age = LOG_AGE_MS, now = Date.now } = {},
) {
  try {
    const files = fs
      .readdirSync(directory)
      .filter((name) => /^task-.*\.jsonl$/.test(name))
      .map((name) => {
        const file = path.join(directory, name);
        try {
          return { file, at: fs.statSync(file).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.at - a.at);
    for (const [index, entry] of files.entries()) {
      if (index >= keep || now() - entry.at > age) {
        try {
          fs.unlinkSync(entry.file);
        } catch {}
      }
    }
  } catch {}
}

class TaskLog {
  constructor({
    instruction = "",
    input = "typed",
    provider = "unknown",
    model = "",
    directory,
    now = () => new Date(),
    random = randomUUID,
    timeoutMs = TASK_TIMEOUT_MS,
  } = {}) {
    this.now = now;
    this.timeoutMs = timeoutMs;
    this.startedAt = this.now().getTime();
    this.id =
      "task-" +
      new Date(this.startedAt)
        .toISOString()
        .replace(/[-:.TZ]/g, "")
        .slice(0, 14) +
      "-" +
      String(random())
        .replace(/[^a-z0-9]/gi, "")
        .slice(0, 8);
    this.state = "RUNNING";
    this.outcome = null;
    this.ended = false;
    this.recoveries = 0;
    this.directory = directory;
    this.file = directory ? path.join(directory, this.id + ".jsonl") : null;
    if (directory) {
      try {
        fs.mkdirSync(directory, { recursive: true });
        pruneTaskLogs(directory, { now: () => this.now().getTime() });
      } catch {}
    }
    this.record("task_started", {
      instruction: redactText(instruction, 4000),
      input,
      provider,
      model: redactText(model, 120),
      timeoutMs: this.timeoutMs,
      recoveryLimit: RECOVERY_LIMIT,
    });
  }
  // Append one line. Failure to write a diagnostic never changes a task.
  record(event, data = {}) {
    if (this.ended) return false;
    let line;
    try {
      line =
        JSON.stringify({
          taskId: this.id,
          at: this.now().toISOString(),
          event,
          state: this.state,
          ...data,
        }) + "\n";
    } catch {
      return false;
    }
    if (this.file) {
      try {
        fs.appendFileSync(this.file, line, { mode: 0o600 });
      } catch {}
    }
    return true;
  }
  setState(next, detail = {}) {
    if (this.ended || next === this.state) return false;
    if (!STATES.includes(next)) return false;
    const from = this.state;
    this.state = next;
    return this.record("state_changed", { from, to: next, ...detail });
  }
  // A recovery is visible in the log and charged to a bounded budget.
  recovery(reason, detail = {}) {
    if (this.ended) return false;
    this.recoveries++;
    this.setState("RECOVERING", { reason });
    return this.record("recovery", {
      reason: redactText(reason, 200),
      attempt: this.recoveries,
      ...detail,
    });
  }
  end(outcome, detail = {}) {
    if (this.ended || !OUTCOMES.includes(outcome)) return false;
    this.outcome = outcome;
    this.endedAt = this.now().getTime();
    this.state =
      outcome === "completed"
        ? "COMPLETED"
        : outcome === "user_cancelled"
          ? "CANCELLED"
          : "FAILED";
    const written = this.record("task_ended", {
      outcome,
      durationMs: Math.max(0, this.endedAt - this.startedAt),
      recoveries: this.recoveries,
      ...detail,
    });
    this.ended = true;
    return written;
  }
}

module.exports = {
  TaskLog,
  OUTCOMES,
  STATES,
  TASK_TIMEOUT_MS,
  RECOVERY_LIMIT,
  AUTO_RETRY_LIMIT,
  MAX_TASK_ROUNDS,
  TASK_ROUND_LIMIT_MESSAGE,
  LOG_KEEP,
  LOG_AGE_MS,
  redactText,
  summarizeSteps,
  pruneTaskLogs,
};
