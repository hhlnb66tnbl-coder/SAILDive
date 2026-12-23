// Guard errors that mean "the previous step is stale; look again", not "stop
// the task". Nothing in this list is used to grant consent or skip a check:
// the next plan still goes through the same Guard from a fresh screenshot.
const RECOVERY_GUIDANCE = {
  target_changed:
    "The target changed before the next input was sent, so that step did not run. Some earlier steps in this call may already have run. Look at the new screenshot and plan the next safe step; do not repeat an action that may have run.",
  waiting_for_screen:
    "The previous step needs a fresh observation before any more input. Look at the new screenshot. Do not repeat an action that already ran.",
  no_visible_effect:
    'The last action was not repeated because an earlier attempt had no visible effect. Look at the new screenshot; choose a different safe next step, or explain what is blocked. Never resend the same ineffective action. If the blocked step was a click meant to focus a text field, do not click it again. After the fresh screenshot send only the keyboard step: press text "primary+a", then press text "backspace" (or type the replacement). For a word, send one press text "backspace" step per character (up to eight per call), then inspect the screen and continue until the requested characters are gone. If the request is to edit text in a field, do not click unrelated tabs, tags, bookmarks, search results or page items that contain the same words.',
  no_current_screen:
    "The screen could not be read for a moment. Look again and continue from the new screenshot. Do not repeat an action that may already have run.",
};

// Only exact messages from our own Guard/executor belong here. Never classify
// a provider error, a consent refusal, a takeover or a repeated-plan block as
// a harmless retry: those need the existing stop or user decision path.
const RECOVERABLE = new Map([
  ["Paused · The target changed. Ask again.", "target_changed"],
  ["Paused · Waiting for a new screen.", "waiting_for_screen"],
  ["Paused · That action had no visible effect.", "no_visible_effect"],
  ["No current screen. Paused.", "no_current_screen"],
]);

function recoverableFailure(error) {
  const message = typeof error === "string" ? error : error?.message;
  if (typeof message !== "string") return null;
  const code = RECOVERABLE.get(message);
  if (!code) return null;
  return { code, message, feedback: RECOVERY_GUIDANCE[code] };
}

// Map an error that ends a task to one of the outcomes the log understands.
// The wording is our own fixed UI text; provider/HTTP detail is classified
// by a few known shapes, never echoed into the result.
function classifyStopMessage(message, { blocked = false } = {}) {
  const text = typeof message === "string" ? message.trim() : "";
  if (!text) return { outcome: "user_cancelled", reason: "user_stop" };
  if (
    /^(?:Cancelled|Paused · You took control|Paused\. You took over\.)$/i.test(
      text,
    )
  )
    return {
      outcome: "user_cancelled",
      reason: /took/i.test(text) ? "user_took_control" : "cancelled",
    };
  if (/^Task timed out\b/i.test(text))
    return { outcome: "timeout", reason: "task_time_limit" };
  if (
    /(?:Paused after \d+ (?:steps|rounds)|Paused\. Ask to continue|after \d+ rounds|Gemini Live timed out)/i.test(
      text,
    )
  )
    return { outcome: "timeout", reason: "round_limit" };
  if (/(?:timed out|took more than|timeout)/i.test(text))
    return { outcome: "timeout", reason: "provider_timeout" };
  if (
    /(?:target changed|Waiting for a new screen|no visible effect|No current screen|Display changed|Click the window on the shared screen)/i.test(
      text,
    )
  )
    return {
      outcome: "recoverable_error",
      reason: blocked ? "guard_blocked" : "guard_recoverable",
    };
  if (
    /(?:Couldn.t confirm this button|Action cancelled|Unsupported (?:app|action|shortcut)|Unsupported tool request|Invalid (?:region|scroll|position|step|response|tool)|Duplicate (?:or overlapping )?(?:tool )?request|did not match|repeated action|can only draw|The model sent an invalid response|No (?:answer|response) from)/i.test(
      text,
    )
  )
    return { outcome: "safety_blocked", reason: "safety_check" };
  if (
    /(?:rate limit|more credits|returned \d{3}|request failed|Could not (?:reach|resolve|verify)|ended early|connection|network|credits|API key|model availability|local model)/i.test(
      text,
    )
  )
    return { outcome: "recoverable_error", reason: "provider_error" };
  if (blocked) return { outcome: "safety_blocked", reason: "guard_blocked" };
  return { outcome: "unrecoverable_error", reason: "error" };
}

// A failure that already passed its own safe recovery budget can start one
// fresh attempt of the same request. The retry is a new task: it observes the
// screen again and goes through Guard/approval normally. User control, consent
// refusals and credential problems never enter this path.
function autoRetryAllowed(message, outcome) {
  const text = typeof message === "string" ? message.trim() : "";
  if (!text) return false;
  if (
    ![
      "recoverable_error",
      "unrecoverable_error",
      "timeout",
      "safety_blocked",
    ].includes(outcome)
  )
    return false;
  if (
    /(?:Action cancelled|You took control|user cancelled|microphone|credits|quota|rate limit)/i.test(
      text,
    )
  )
    return false;
  // Network failures often end with advice to check the API key; only a
  // key-only error is terminal without the automatic retry.
  if (/API key/i.test(text) && !/network/i.test(text)) return false;
  if (outcome !== "safety_blocked") return true;
  return (
    /^(?:Invalid |Unsupported (?:app|action|shortcut|tool request)|The model sent an invalid response|Invalid tool arguments|No (?:answer|response) from)/i.test(
      text,
    ) || /(?:did not match|repeated action|can only draw)/i.test(text)
  );
}

module.exports = {
  recoverableFailure,
  classifyStopMessage,
  autoRetryAllowed,
  RECOVERABLE,
  RECOVERY_GUIDANCE,
};
