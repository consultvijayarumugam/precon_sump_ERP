import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addPending, markFailed, MAX_PENDING, pendingForLead, removePending, type PendingVoiceNote } from './pending-voice-notes.ts';
import { badAnswer, noAnswer, voiceNoteFailure } from './request-errors.ts';

const URL = 'https://crm.preconsump.com/api/v1';

test('no answer: offline, timed out, or the app itself failed (not blamed on the network)', () => {
  assert.equal(noAnswer(URL, { error: new TypeError('Network request failed') }).kind, 'offline');
  assert.match(noAnswer(URL, { error: new TypeError('Network request failed') }).message, /Can't reach the server/);
  assert.equal(noAnswer(URL, { timedOut: true, error: new Error('The operation was aborted.') }).kind, 'timeout');
  // The real bug: expo/fetch rejecting React Native's { uri } file part before sending anything.
  const app = noAnswer(URL, { error: new Error('Unsupported FormDataPart implementation') });
  assert.equal(app.kind, 'app');
  assert.doesNotMatch(app.message, /reach the server/);
  assert.match(app.message, /Unsupported FormDataPart implementation/);
});

test('bad answers say what the server said, by status', () => {
  assert.deepEqual(badAnswer(413, 'That recording is too large (over 3 MB).'), { kind: 'too_large', status: 413, message: 'That recording is too large (over 3 MB).' });
  assert.equal(badAnswer(413).kind, 'too_large');
  assert.equal(badAnswer(401).kind, 'signed_out');
  assert.equal(badAnswer(400, "That isn't a supported recording").message, "That isn't a supported recording");
  assert.equal(badAnswer(400).kind, 'rejected');
  assert.equal(badAnswer(504).kind, 'timeout');
  assert.equal(badAnswer(502).kind, 'server');
  assert.equal(badAnswer(403).kind, 'forbidden');
});

test('voice-note failures always say the recording is kept (except a refusal, which says why)', () => {
  for (const kind of ['offline', 'timeout', 'too_large', 'signed_out', 'server', 'app'] as const) {
    assert.match(voiceNoteFailure({ kind, status: 0, message: 'x' }), /kept on this phone/, kind);
  }
  assert.match(voiceNoteFailure({ kind: 'rejected', status: 400, message: 'Voice notes can be up to 2 minutes long.' }), /refused the voice note: Voice notes can be up to 2 minutes/);
});

test('unsent voice notes: kept per lead, oldest first, newest kept when the list is full', () => {
  const note = (id: string, leadId: string, recordedAt: string): PendingVoiceNote => ({ id, leadId, uri: `file:///docs/voice-notes/${id}.m4a`, durationMs: 25_000, recordedAt });
  let list: PendingVoiceNote[] = [];
  list = addPending(list, note('a', 'L1', '2026-12-01T10:00:00Z'));
  list = addPending(list, note('b', 'L2', '2026-12-01T10:05:00Z'));
  list = addPending(list, note('c', 'L1', '2026-12-01T10:10:00Z'));
  assert.deepEqual(pendingForLead(list, 'L1').map((n) => n.id), ['a', 'c']);
  list = markFailed(list, 'a', 'No connection');
  assert.equal(list.find((n) => n.id === 'a')?.lastError, 'No connection');
  assert.deepEqual(removePending(list, 'a').map((n) => n.id), ['c', 'b']);
  let full: PendingVoiceNote[] = [];
  for (let i = 0; i < MAX_PENDING + 5; i++) full = addPending(full, note(`n${i}`, 'L', `2026-12-01T10:${String(i).padStart(2, '0')}:00Z`));
  assert.equal(full.length, MAX_PENDING);
  assert.equal(full[0].id, `n${MAX_PENDING + 4}`);
});
