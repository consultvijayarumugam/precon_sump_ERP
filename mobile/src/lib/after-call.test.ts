import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AFTER_CALL_MAX_AGE_MS, callUpdateBody, closesLead, notUpdatedLabel, shouldOpenAfterCall } from './after-call.ts';

const NOW = Date.parse('2026-12-01T10:00:00Z');
const placed = (minutesAgo: number) => ({ leadId: 'L1', leadName: 'Ravi', placedAt: new Date(NOW - minutesAgo * 60_000).toISOString() });

test('the sheet opens on return for a recent call only', () => {
  assert.equal(shouldOpenAfterCall(placed(3), NOW), true);
  assert.equal(shouldOpenAfterCall(placed(0), NOW), true);
  assert.equal(shouldOpenAfterCall(placed(AFTER_CALL_MAX_AGE_MS / 60_000 + 1), NOW), false);
  assert.equal(shouldOpenAfterCall(placed(-10), NOW), false); // clock moved
  assert.equal(shouldOpenAfterCall(null, NOW), false);
  assert.equal(shouldOpenAfterCall({ leadId: 'L', leadName: 'x', placedAt: 'garbage' }, NOW), false);
});

test('one Save: status and construction only when changed; placedAt pairs the phone call', () => {
  const cb = new Date('2026-12-02T05:30:00Z');
  assert.deepEqual(
    callUpdateBody({ outcome: 'CALL_BACK', note: '  call after 6  ', callback: cb, stage: { current: 's-new', picked: 's-fu' }, construction: { current: null, picked: 'c-roof' }, placedAt: '2026-12-01T09:58:00Z' }),
    { outcome: 'CALL_BACK', note: 'call after 6', nextCallbackAt: cb.toISOString(), stageId: 's-fu', constructionStageId: 'c-roof', placedAt: '2026-12-01T09:58:00Z' },
  );
  // Nothing changed: just the outcome.
  assert.deepEqual(callUpdateBody({ outcome: 'NO_ANSWER', note: '', callback: null, stage: { current: 's1', picked: 's1' }, construction: { current: 'c1', picked: 'c1' } }), { outcome: 'NO_ANSWER' });
  // Back to Not known is a change (null).
  assert.deepEqual(callUpdateBody({ outcome: 'BUSY', note: '', callback: null, stage: { current: 's1', picked: 's1' }, construction: { current: 'c1', picked: null } }), { outcome: 'BUSY', constructionStageId: null });
});

test('a closing outcome sends no status and no callback (the server makes it Lost)', () => {
  assert.equal(closesLead('NOT_INTERESTED'), true);
  assert.equal(closesLead('INTERESTED'), false);
  assert.equal(closesLead(null), false);
  assert.deepEqual(
    callUpdateBody({ outcome: 'WRONG_NUMBER', note: '', callback: new Date(NOW + 1e6), stage: { current: 's1', picked: 's2' }, construction: { current: null, picked: null } }),
    { outcome: 'WRONG_NUMBER' },
  );
});

test('worklist marker', () => {
  assert.equal(notUpdatedLabel('2026-12-01T09:00:00Z'), 'Call not updated');
  assert.equal(notUpdatedLabel(null), null);
  assert.equal(notUpdatedLabel(undefined), null);
});
