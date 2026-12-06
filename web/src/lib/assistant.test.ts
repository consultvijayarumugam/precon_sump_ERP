import assert from "node:assert/strict";
import { test } from "node:test";
import { meaningOptions, pickVoice, questionToSend, recognitionProblem, stripWakeWord } from "./assistant.ts";

test('"Hey Precon" is dropped from the start, in English and Tamil', () => {
  assert.equal(stripWakeWord("Hey Precon, how many calls today?"), "how many calls today?");
  assert.equal(stripWakeWord("ஹே ப்ரீகான் இன்று எத்தனை கால்கள்"), "இன்று எத்தனை கால்கள்");
  assert.equal(stripWakeWord("is precon open"), "is precon open");
  assert.equal(questionToSend("hey precon"), null);
  assert.equal(questionToSend("  my   calls "), "my calls");
});

test("speech voice: Tamil if the browser has one, Indian English first", () => {
  const voices = [
    { lang: "en-US", name: "Google US English" },
    { lang: "en-IN", name: "Google हिन्दी English (India)" },
    { lang: "ta-IN", name: "Google தமிழ்" },
  ];
  assert.equal(pickVoice(voices, "ta")?.name, "Google தமிழ்");
  assert.equal(pickVoice(voices, "en")?.lang, "en-IN");
  assert.equal(pickVoice(voices.slice(0, 2), "ta"), null);
  assert.equal(pickVoice([], "en"), null);
});

test("recognition problems always offer typing", () => {
  assert.equal(recognitionProblem("aborted", "en"), null);
  for (const code of ["not-allowed", "no-speech", "audio-capture", "network", "language-not-supported", "unsupported", "other"]) {
    assert.match(recognitionProblem(code, "ta")!, /[Tt]ype/, code);
  }
});

test("meanings offered to the admin: today's reading first, then the choices, then what was offered when asked; no repeats", () => {
  const opts = meaningOptions({
    now: { decision: "choices", understood: null, choices: [{ intent: "site_visits", text: "Site visits by Prasath today" }, { intent: "calls", text: "Calls by Prasath today" }], tokens: [] },
    understood: { decision: "unknown", tokens: [], choices: [{ intent: "calls", score: 2.4, en: "Calls by Prasath today" }, { intent: "x", score: 2, en: "Sales summary by Prasath today" }] },
  });
  assert.deepEqual(opts, ["Site visits by Prasath today", "Calls by Prasath today", "Sales summary by Prasath today"]);
  assert.deepEqual(meaningOptions({ now: { decision: "unknown", understood: null, choices: [], tokens: [] }, understood: null }), []);
});
