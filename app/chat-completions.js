const { conversation } = require("./conversation");
const { Speech, noTranscript } = require("./speech");
const { readMessage, IncompleteResponseError } = require("./chat-stream");
const { instructions } = require("./realtime");
const {
  redactText,
  summarizeSteps,
  RECOVERY_LIMIT,
  MAX_TASK_ROUNDS,
  TASK_ROUND_LIMIT_MESSAGE,
} = require("./task-log");
const { recoverableFailure } = require("./task-recovery");
const {
  tool,
  validate,
  maxSteps,
  InvalidStepCount,
  LocalCommands,
} = require("./commands");
const { View, desktopTool } = require("./zoom");

// This check only adds a hint to the displayed answer. Some gateways leave
// a closing tool tag and an extra brace after the JSON. Never dispatch it.
function desktopAsText(content) {
  const text = content.trim();
  if (!text.startsWith("{") && !text.startsWith("<tool_call>")) return false;
  try {
    const plan = JSON.parse(
      text.replace(/^<tool_call>/, "").replace(/}}?\s*<\/tool_call>$/, "}"),
    );
    if (Object.keys(plan).length !== 1) return false;
    validate(plan.steps);
    return true;
  } catch {
    return false;
  }
}

// A rejected request can quote the Authorization header, for example when the
// key contains a line break. Match only known causes. Never show the raw error.
function requestFailure(error) {
  if (error?.name === "TimeoutError") return "{provider} timed out. Try again.";
  if (error instanceof IncompleteResponseError)
    return "The response from {provider} ended early. Check your connection.";
  switch (error?.cause?.code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return "Could not resolve {provider}. Check your network and DNS.";
    case "ECONNREFUSED":
      return "The {provider} connection was refused. Check your network or proxy settings.";
    case "ENETUNREACH":
    case "EHOSTUNREACH":
    case "ENETDOWN":
    case "ETIMEDOUT":
    case "UND_ERR_CONNECT_TIMEOUT":
      return "Could not reach {provider}. Check your network or proxy settings.";
    case "CERT_NOT_YET_VALID":
    case "CERT_HAS_EXPIRED":
    case "CERT_REVOKED":
    case "CERT_UNTRUSTED":
    case "CERT_REJECTED":
    case "CERT_SIGNATURE_FAILURE":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_GET_ISSUER_CERT":
    case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "ERR_TLS_CERT_ALTNAME_INVALID":
      return "Could not verify the {provider} server certificate. Check your device clock or contact your network administrator.";
    default:
      return "{provider} request failed. Check your network and API key.";
  }
}

class ChatCompletions {
  constructor(key, callbacks, request = fetch) {
    Object.assign(this, callbacks);
    this.shortcuts ??= new LocalCommands();
    this.key = key;
    this.request = request;
    this.history = [];
    this.rate = this.constructor.rate;
    this.speech = new Speech(
      () => {
        this.interrupt();
        this.status("Listening…");
      },
      (audio, pending) => this.ask(null, audio, pending),
      this.prepare,
      this.rate,
    );
  }
  audio(data) {
    if (this.closed) return;
    this.speech.push(data);
  }
  async ask(text, audio, pending) {
    if (this.closed) return;
    this.turn?.abort();
    const { label } = this.constructor;
    const endpoint = this.constructor.endpoint ?? this.endpoint;
    const turn = pending?.controller ?? new AbortController();
    this.turn = turn;
    try {
      if (audio && this.speech.recognize) {
        this.arm();
        this.status("Transcribing locally…");
        text = await this.speech.transcript(audio, turn.signal, pending);
        if (turn.signal.aborted) return;
        if (!text) return noTranscript(this);
        this.partial?.(text);
        const workflow = this.workflow?.(text);
        if (workflow) {
          const result = await workflow;
          if (!turn.signal.aborted) this.done(result);
          return;
        }
        const step = this.shortcuts.match(text, this.language);
        const numbered = this.numbers?.(text);
        if (numbered) {
          const result = await numbered;
          if (!turn.signal.aborted) this.done(result);
          return;
        }
        if (step) {
          const result = await this.act(validate([step]), true);
          if (turn.signal.aborted) return;
          this.shortcuts.completed(step);
          this.done(result || "Done · " + text);
          return;
        }
        if (this.point && (await this.point(text))) {
          if (!turn.signal.aborted) this.done("Marked");
          return;
        }
        if (turn.signal.aborted) return;
        audio = null;
      }
      const dialogue =
        !audio && conversation(text, this.history, this.preferences);
      const messages = dialogue || [
        { role: "system", content: instructions + "\n" + this.preferences },
        ...this.history,
      ];
      const prompt = audio
        ? {
            type: "input_audio",
            input_audio: { format: "wav", data: audio.split(",")[1] },
          }
        : { type: "text", text };
      const seen = new Set();
      const view = new View(this);
      let box, correctionRound;
      let verificationPrompt,
        verificationRounds = 0,
        tookAction = false;
      let recoveries = 0,
        repairs = 0;
      // A rejected plan ran no input. Ask for a corrected call on the same
      // screenshot, using the bounded recovery budget rather than dropping
      // the whole task after one malformed model response.
      const retryValidation = (round, reason, message, steps) => {
        this.taskEvent?.("validation_error", {
          round,
          message: redactText(message, 200),
          ...summarizeSteps(steps),
        });
        if (repairs >= RECOVERY_LIMIT) {
          this.taskEvent?.("limit", {
            kind: "repairs",
            round,
            limit: RECOVERY_LIMIT,
          });
          return false;
        }
        repairs++;
        correctionRound = round;
        this.taskState?.("RECOVERING", {
          round,
          reason,
          attempt: repairs,
        });
        this.taskEvent?.("recovery", {
          round,
          reason,
          attempt: repairs,
          limit: RECOVERY_LIMIT,
        });
        this.taskEvent?.("replan", { round, reason });
        this.taskEvent?.("next_round", {
          round: round + 1,
          reason: "correction",
          scheduled: round < MAX_TASK_ROUNDS,
        });
        return true;
      };
      for (let i = 0; i < MAX_TASK_ROUNDS; i++) {
        this.taskEvent?.("model_round", {
          round: i + 1,
          reason: verificationPrompt
            ? "verification"
            : correctionRound === i
              ? "correction"
              : i > 0
                ? "continue"
                : "initial",
        });
        this.taskState?.("RUNNING", { round: i + 1 });
        // A correction keeps the original screen binding and input baseline.
        if (i !== correctionRound) this.arm();
        if (!dialogue && i !== correctionRound) {
          this.status("Looking…");
          let shot;
          try {
            shot = await view.read(() => !turn.signal.aborted, box);
          } catch (error) {
            if (turn.signal.aborted) return;
            const failure = recoverableFailure(error);
            this.taskEvent?.("observation_error", {
              round: i + 1,
              recoverable: Boolean(failure),
              reason: failure?.code || redactText(error?.message, 300),
            });
            if (!failure || recoveries >= RECOVERY_LIMIT) {
              this.taskEvent?.("limit", {
                kind: failure ? "recoveries" : "observation_error",
                round: i + 1,
                limit: failure ? RECOVERY_LIMIT : undefined,
              });
              throw error;
            }
            recoveries++;
            if (box) view.retryZoom?.();
            this.taskState?.("RECOVERING", {
              round: i + 1,
              reason: failure.code,
              attempt: recoveries,
            });
            this.taskEvent?.("recovery", {
              round: i + 1,
              reason: failure.code,
              attempt: recoveries,
              limit: RECOVERY_LIMIT,
            });
            this.taskEvent?.("replan", {
              round: i + 1,
              reason: failure.code,
            });
            this.taskEvent?.("next_round", {
              round: i + 2,
              reason: "recovery",
              scheduled: i + 1 < MAX_TASK_ROUNDS,
            });
            box = undefined;
            continue;
          }
          if (turn.signal.aborted) return;
          const { image: url, hint, prompt: mode } = shot;
          this.taskEvent?.("observation", {
            round: i + 1,
            kind: box ? "detail" : "full",
          });
          const content = [
            i
              ? {
                  type: "text",
                  text:
                    verificationPrompt ||
                    mode ||
                    "Updated screen after your actions.",
                }
              : prompt,
            ...(hint ? [{ type: "text", text: hint }] : []),
            { type: "image_url", image_url: { url } },
          ];
          messages.push({ role: "user", content });
          verificationPrompt = undefined;
        }
        this.status("Thinking…");
        this.taskEvent?.("model_request", {
          round: i + 1,
          kind: dialogue ? "text" : "vision",
          messages: messages.length,
        });
        const requestSignal = AbortSignal.any([
          turn.signal,
          AbortSignal.timeout(90000),
        ]);
        const res = await this.request(endpoint, {
          method: "POST",
          redirect: "error",
          signal: requestSignal,
          headers: {
            ...(this.key ? { Authorization: "Bearer " + this.key } : {}),
            "Content-Type": "application/json",
            ...this.constructor.headers,
          },
          body: JSON.stringify(this.payload(messages, dialogue)),
        }).catch((e) => {
          throw Error(this.failure(e));
        });
        if (!res.ok)
          throw Error(
            {
              401: "Check your " + label + " API key.",
              402: label + " needs more credits.",
              429: label + " rate limit reached. Try again shortly.",
            }[res.status] ||
              label + " returned " + res.status + ". Check model availability.",
          );
        const message = await this.read(
          res,
          requestSignal,
          (partial) => {
            if (!turn.signal.aborted) this.status(partial);
          },
          label,
        );
        if (turn.signal.aborted) return;
        if (!message) throw Error("No response from " + label + ".");
        this.taskEvent?.("model_response", {
          round: i + 1,
          kind: message.tool_calls?.length ? "tool_call" : "text",
          toolCalls: message.tool_calls?.length ?? 0,
        });
        if (!message.tool_calls?.length) {
          if (typeof message.content !== "string" || !message.content.trim())
            throw Error("No answer from this model.");
          const pending =
            !dialogue && tookAction ? this.needsVerification?.() : "";
          if (pending && verificationRounds < 2) {
            verificationRounds++;
            this.taskEvent?.("replan", {
              round: i + 1,
              reason: "verification_pending",
              attempt: verificationRounds,
            });
            this.status("Checking…");
            messages.push({ role: "assistant", content: message.content });
            verificationPrompt =
              "Verification check before ending. " +
              pending +
              " Look at the new screenshot. If the original request is not fully done, use the desktop tool to continue. Do not repeat an action that was already sent. If you cannot verify it, say what remains uncertain; do not claim success.";
            box = undefined;
            this.taskEvent?.("next_round", {
              round: i + 2,
              reason: "verification",
              scheduled: i + 1 < MAX_TASK_ROUNDS,
            });
            continue;
          }
          this.history = [
            ...this.history,
            { role: "user", content: text || "Previous spoken request" },
            { role: "assistant", content: message.content },
          ].slice(-8);
          let answer = message.content;
          if (!dialogue && desktopAsText(answer)) {
            const hint =
              "These steps came back as text and didn’t run. Choose a model that supports native tool calls.";
            answer += "\n\n" + (this.tr?.(hint) ?? hint);
          }
          this.taskEvent?.("final_answer", {
            round: i + 1,
            verificationPending: Boolean(pending),
          });
          this.done(answer);
          return;
        }
        if (
          !dialogue &&
          message.tool_calls.length > 1 &&
          message.tool_calls.every(
            (part) =>
              typeof part.id === "string" &&
              part.id &&
              !seen.has(part.id) &&
              part.function?.name === tool.name,
          )
        ) {
          // Parallel calls cannot share one screenshot. Run none of them, tell
          // the model why for each call, then look again for one fresh plan.
          if (recoveries < RECOVERY_LIMIT) {
            recoveries++;
            this.taskState?.("RECOVERING", {
              round: i + 1,
              reason: "multiple_tool_calls",
              attempt: recoveries,
            });
            this.taskEvent?.("recovery", {
              round: i + 1,
              reason: "multiple_tool_calls",
              attempt: recoveries,
              limit: RECOVERY_LIMIT,
            });
            this.taskEvent?.("replan", {
              round: i + 1,
              reason: "multiple_tool_calls",
            });
            for (const part of message.tool_calls) seen.add(part.id);
            messages.push(message);
            for (const part of message.tool_calls)
              messages.push({
                role: "tool",
                tool_call_id: part.id,
                content:
                  "No action was run. Only one desktop call can use a screenshot. Look at the fresh screenshot and make one new desktop call with the next safe step.",
              });
            this.taskEvent?.("next_round", {
              round: i + 2,
              reason: "recovery",
              scheduled: i + 1 < MAX_TASK_ROUNDS,
            });
            continue;
          }
          this.taskEvent?.("limit", {
            kind: "recoveries",
            round: i + 1,
            limit: RECOVERY_LIMIT,
          });
        }
        if (
          dialogue ||
          message.tool_calls.length !== 1 ||
          !message.tool_calls[0]?.id ||
          message.tool_calls[0].function?.name !== tool.name
        )
          throw Error("Unsupported tool request.");
        const call = message.tool_calls[0];
        if (typeof call.id !== "string" || seen.has(call.id))
          throw Error("Paused · Duplicate tool request.");
        seen.add(call.id);
        let parsed;
        try {
          parsed = JSON.parse(call.function.arguments);
        } catch {
          throw Error("Invalid tool arguments from " + label + ".");
        }
        if (
          this.constructor.correctMissingEffect &&
          Array.isArray(parsed?.steps) &&
          parsed.steps.some((step) => step && step.effect == null)
        ) {
          if (
            !retryValidation(
              i + 1,
              "missing_effect",
              "Each step must declare its effect using the tool schema.",
              parsed?.steps,
            )
          )
            throw Error("The model sent an invalid response.");
          messages.at(-1).content.push({
            type: "text",
            text: "Nothing ran in your last call. Each step must declare its effect using the tool schema. Include the correct effect in a fresh desktop call or answer in text.",
          });
          continue;
        }
        let next;
        try {
          next = view.resolve(parsed?.steps);
        } catch (error) {
          if (
            !retryValidation(
              i + 1,
              "validation_error",
              error.message,
              parsed?.steps,
            )
          )
            throw error;
          const size = box ? "one step" : `1 to ${maxSteps} steps`;
          const guidance =
            error instanceof InvalidStepCount
              ? `Send a steps array with ${size} in the next desktop call.`
              : error?.hint || error.message;
          messages.at(-1).content.push({
            type: "text",
            text:
              "Nothing ran in your last call. Do not repeat earlier actions. " +
              guidance +
              " Answer in text if no safe action is possible.",
          });
          continue;
        }
        box = next.box;
        this.taskEvent?.("tool_call", {
          round: i + 1,
          ...summarizeSteps(parsed?.steps),
          readOnly: Boolean(box),
        });
        let result;
        if (box) {
          result = "Read only. No input sent.";
        } else {
          tookAction = true;
          try {
            result = await view.act(next.steps);
          } catch (error) {
            if (turn.signal.aborted) return;
            const failure = recoverableFailure(error);
            this.taskEvent?.("tool_result", {
              round: i + 1,
              ok: false,
              recoverable: Boolean(failure),
              reason: failure?.code || redactText(error?.message, 300),
            });
            if (!failure || recoveries >= RECOVERY_LIMIT) {
              this.taskEvent?.("limit", {
                kind: failure ? "recoveries" : "tool_error",
                round: i + 1,
                limit: failure ? RECOVERY_LIMIT : undefined,
              });
              throw error;
            }
            recoveries++;
            this.taskState?.("RECOVERING", {
              round: i + 1,
              reason: failure.code,
              attempt: recoveries,
            });
            this.taskEvent?.("recovery", {
              round: i + 1,
              reason: failure.code,
              attempt: recoveries,
              limit: RECOVERY_LIMIT,
            });
            this.taskEvent?.("replan", {
              round: i + 1,
              reason: failure.code,
            });
            // The call was stopped by Guard before the failed step. Earlier
            // steps in the same batch may already have run: never replay them.
            messages.at(-1).content.splice(1);
            messages.push(message, {
              role: "tool",
              tool_call_id: call.id,
              content:
                failure.feedback +
                " The previous tool call was stopped safely and will not be replayed.",
            });
            this.taskEvent?.("next_round", {
              round: i + 2,
              reason: "recovery",
              scheduled: i + 1 < MAX_TASK_ROUNDS,
            });
            continue;
          }
        }
        if (turn.signal.aborted) return;
        const pending = this.needsVerification?.();
        if (!box) {
          this.taskEvent?.("tool_result", { round: i + 1, ok: true });
          this.taskEvent?.("guard_verification", {
            round: i + 1,
            ok: !pending,
            reason: pending || null,
          });
          if (pending) this.taskState?.("VERIFYING", { round: i + 1 });
        }
        messages.at(-1).content.splice(1);
        messages.push(message, {
          role: "tool",
          tool_call_id: call.id,
          content: result || "Executed",
        });
        this.taskEvent?.("next_round", {
          round: i + 2,
          reason: "continue",
          scheduled: i + 1 < MAX_TASK_ROUNDS,
        });
      }
      this.taskEvent?.("limit", {
        kind: "rounds",
        rounds: MAX_TASK_ROUNDS,
      });
      throw Error(TASK_ROUND_LIMIT_MESSAGE);
    } catch (e) {
      if (turn.signal.aborted) return;
      this.taskEvent?.("task_error", {
        message: redactText(e?.message || String(e), 500),
      });
      try {
        require("node:fs").appendFileSync(
          require("node:path").join(
            require("node:os").tmpdir(),
            "opensky-target-debug.log",
          ),
          JSON.stringify({
            at: new Date().toISOString(),
            what: "ask-error",
            message: e.message,
            stack: e.stack,
          }) + "\n",
        );
      } catch {}
      this.fail(
        e?.name === "TimeoutError" || e instanceof IncompleteResponseError
          ? this.failure(e)
          : e.message,
      );
    }
  }
  // Services with another request format replace these two.
  payload(messages, dialogue) {
    const { name, description, parameters } = desktopTool(this);
    return {
      model: this.model,
      ...(this.constructor.stream ? { stream: true } : {}),
      messages,
      tools: dialogue
        ? undefined
        : [{ type: "function", function: { name, description, parameters } }],
      ...this.options?.(),
    };
  }
  read(...args) {
    return readMessage(...args);
  }
  failure(error) {
    const text = requestFailure(error);
    const values = { provider: this.constructor.label };
    return (
      this.tr?.(text, values) ?? text.replace("{provider}", values.provider)
    );
  }
  interrupt() {
    this.turn?.abort();
    this.speech.reset();
    this.cancel();
  }
  close() {
    this.closed = true;
    this.turn?.abort();
    this.speech.reset();
    this.history = [];
  }
  fail(message) {
    if (this.closed) return;
    this.close();
    this.error(message);
  }
}
module.exports = ChatCompletions;
