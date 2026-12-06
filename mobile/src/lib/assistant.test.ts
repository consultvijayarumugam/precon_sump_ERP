import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickVoice, questionToSend, recognitionProblem, SPEECH_LOCALE, stripWakeWord } from './assistant.ts';

test('speech locales are Indian English and Tamil', () => {
  assert.equal(SPEECH_LOCALE.en, 'en-IN');
  assert.equal(SPEECH_LOCALE.ta, 'ta-IN');
});

test('"Hey Precon" is dropped from the start of a question, in English and Tamil', () => {
  assert.equal(stripWakeWord('Hey Precon, how many calls today?'), 'how many calls today?');
  assert.equal(stripWakeWord('ok precon my follow ups'), 'my follow ups');
  assert.equal(stripWakeWord('ஹே ப்ரீகான் இன்று எத்தனை கால்கள்'), 'இன்று எத்தனை கால்கள்');
  assert.equal(stripWakeWord('calls today'), 'calls today');
  // Only at the start: a question about Precon itself is left alone.
  assert.equal(stripWakeWord('is precon open on sunday'), 'is precon open on sunday');
});

test('nothing is sent for an empty question or just the wake word', () => {
  assert.equal(questionToSend('Hey Precon'), null);
  assert.equal(questionToSend('   '), null);
  assert.equal(questionToSend('  my   calls  '), 'my calls');
  assert.equal(questionToSend('x'.repeat(600))?.length, 500);
});

test('voice: a Tamil voice if the phone has one; Indian English first', () => {
  const voices = [
    { identifier: 'en-us-x-iob-local', language: 'en-US' },
    { identifier: 'en-in-x-ene-network', language: 'en-IN' },
    { identifier: 'ta-in-x-tag-local', language: 'ta_IN' },
  ];
  assert.equal(pickVoice(voices, 'ta'), 'ta-in-x-tag-local');
  assert.equal(pickVoice(voices, 'en'), 'en-in-x-ene-network');
  assert.equal(pickVoice([{ identifier: 'tam', language: 'tam' }], 'ta'), 'tam');
  assert.equal(pickVoice(voices.slice(0, 2), 'ta'), null);
  assert.equal(pickVoice([{ identifier: 'en-gb', language: 'en-GB' }], 'en'), 'en-gb');
  assert.equal(pickVoice([], 'en'), null);
});

test('recognition problems say what happened, and always offer typing', () => {
  assert.equal(recognitionProblem('aborted', 'en'), null);
  const denied = recognitionProblem('not-allowed', 'en');
  assert.equal(denied?.offerSettings, true);
  assert.match(denied!.message, /type your question/);
  assert.match(recognitionProblem('language-not-supported', 'ta')!.message, /Tamil/);
  assert.match(recognitionProblem('no-speech', 'en')!.message, /didn't catch/);
  for (const code of ['network', 'busy', 'audio-capture', 'service-not-allowed', 'client', 'unknown']) {
    assert.match(recognitionProblem(code, 'en')!.message, /type/i, code);
  }
});
