// Context-aware repair of Chinese computer-control transcripts.
//
// SenseVoice (like most CTC models) has no native hotword biasing.  This module
// only repairs a short, command-shaped transcript when BOTH
//   * its tone-less pinyin is very close to a known computer-control phrase, and
//   * the word appears in a command context (a verb immediately before it).
// Similar pinyin alone is never enough.  Medium-confidence candidates are
// returned as a suggestion that the caller must confirm with the user.
const { pinyin } = require("pinyin-pro");
const vocabulary = require("./asr-terms.json");

const HAN = /[\u3400-\u9FFF\uF900-\uFAFF]/u;
const RUNS = /[\u3400-\u9FFF\uF900-\uFAFF]+|[A-Za-z0-9]+/gu;

// Scores (1 = identical sounds after tones are ignored).
const AUTO = 0.9;
// Only nearly-homophonic candidates are worth interrupting the person for.
// Broader similarity (shared prefixes, polite words) is left exactly as heard.
const ASK = 0.84;
const TERM_AUTO = 0.92;
// When two dictionary entries are almost equally close, never pick automatically.
const MARGIN = 0.02;

const lemma = (text) => text.replace(/[\s，。,.!?！？、；;：:]+/g, "");

function sounds(text) {
  let out = "";
  for (const match of text.matchAll(RUNS)) {
    if (match.index === undefined) continue;
    const run = match[0];
    if (HAN.test(run[0]))
      out += pinyin(run, { toneType: "none", type: "array" })
        .join("")
        .toLowerCase()
        .replace(/ü/g, "v");
    else out += run.toLowerCase();
  }
  return out;
}

function editDistance(a, b) {
  if (a === b) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const row = [i + 1];
    for (let j = 0; j < b.length; j++)
      row.push(
        Math.min(previous[j + 1] + 1, row[j] + 1, previous[j] + (a[i] === b[j] ? 0 : 1)),
      );
    previous = row;
  }
  return previous[b.length];
}

function similarity(a, b) {
  if (!a && !b) return 1;
  return 1 - editDistance(a, b) / Math.max(a.length, b.length);
}

const commands = (() => {
  const seen = new Set();
  const list = [];
  for (const text of vocabulary.commands || []) {
    const word = String(text).trim();
    if (!word || seen.has(word)) continue;
    seen.add(word);
    list.push({ text: word, sound: sounds(word) });
  }
  return list;
})();

const terms = (() => {
  const seen = new Set();
  const list = [];
  for (const text of vocabulary.terms || []) {
    const word = String(text).trim();
    if (!word || seen.has(word) || !HAN.test(word[0])) continue;
    seen.add(word);
    list.push({ text: word, sound: sounds(word) });
  }
  return list;
})();

const verbs = [...new Set(vocabulary.verbs || [])]
  .map((text) => String(text).trim())
  .filter(Boolean)
  .sort((a, b) => b.length - a.length);

function topCommand(text) {
  const heard = sounds(text);
  if (!heard) return null;
  const scored = commands
    .filter((candidate) => candidate.text !== lemma(text))
    .map((candidate) => ({
      text: candidate.text,
      score: similarity(heard, candidate.sound),
    }))
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return null;
  return { ...scored[0], second: scored[1]?.score ?? 0 };
}

// Look for a dictionary term inside a longer utterance.  A replacement needs a
// verb right before it, and the phonetic distance must be tiny.  This keeps
// ordinary prose (for example “浏览记录”) from being rewritten.
function termCandidate(text) {
  const chars = Array.from(text);
  let best = null;
  for (const term of terms) {
    const width = Array.from(term.text).length;
    for (let start = 0; start + width <= chars.length; start++) {
      const span = chars.slice(start, start + width).join("");
      if (span === term.text) continue;
      const before = lemma(chars.slice(0, start).join(""));
      if (!verbs.some((verb) => before.endsWith(verb))) continue;
      const score = similarity(sounds(span), term.sound);
      if (!best || score > best.score) best = { text: term.text, score, start, width };
    }
  }
  if (!best) return null;
  return best;
}

function confidence(score, second, auto, ask) {
  if (score >= auto && score - second >= MARGIN) return "high";
  if (score >= ask) return "low";
  return null;
}

/**
 * @param {string} transcript text after OpenSky's cleanTranscript()
 * @param {string} language e.g. "zh-Hans"
 * @returns {{text:string, changed:boolean, confidence:"high"|"low"|null,
 *            suggestion:string|null, score:number}}
 */
function correctTranscript(transcript, language) {
  const text = typeof transcript === "string" ? transcript : "";
  const none = { text, changed: false, confidence: null, suggestion: null, score: 0 };
  if (language !== "zh-Hans") return none;
  if (!text || !HAN.test(text) || Array.from(text).length > 60) return none;
  // Already exactly what the vocabulary says: no repair and, importantly, no
  // “did you mean” prompt for a different command that merely sounds alike.
  if (commands.some((candidate) => lemma(candidate.text) === lemma(text))) return none;
  if (terms.some((candidate) => candidate.text === text.trim())) return none;

  const command = topCommand(text);
  const level = command
    ? confidence(command.score, command.second, AUTO, ASK)
    : null;
  if (level === "high")
    return {
      text: command.text,
      changed: true,
      confidence: "high",
      suggestion: command.text,
      score: command.score,
    };

  // A high-confidence term-level repair is more precise than a whole-command
  // suggestion, so it runs first.
  const term = termCandidate(text);
  if (term && term.score >= TERM_AUTO) {
    const chars = Array.from(text);
    const fixed = [...chars.slice(0, term.start), term.text, ...chars.slice(term.start + term.width)].join("");
    return { text: fixed, changed: true, confidence: "high", suggestion: fixed, score: term.score };
  }
  if (level === "low" && !terms.some((candidate) => text.includes(candidate.text)))
    return { text, changed: false, confidence: "low", suggestion: command.text, score: command.score };
  return none;
}

module.exports = { correctTranscript, sounds, similarity, confidence, commands, terms, AUTO, ASK, TERM_AUTO };
