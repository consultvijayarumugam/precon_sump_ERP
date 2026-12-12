import { callbackNote, callbacksToMake, MISSED_CALLBACK_WINDOW_MS, type LeadOwner, type SyncedCall } from './missed-calls.js';

const NOW = new Date('2026-12-12T10:00:00Z');
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);
const call = (id: string, leadId: string | null, direction: SyncedCall['direction'], at: Date, durationSeconds = 0): SyncedCall => ({ id, leadId, direction, startedAt: at, durationSeconds });
const lead = (ownerId: string | null, open = true): LeadOwner => ({ name: 'Ravi', phone: '+919876543210', ownerId, open });

describe('missed calls from leads become a callback for the owner', () => {
  const leads = new Map([
    ['L1', lead('owner-1')],
    ['L2', lead('owner-2')],
    ['L3', lead(null)],
    ['L4', lead('owner-4', false)],
  ]);

  it('a missed or rejected call from a lead with an owner', () => {
    const out = callbacksToMake([call('c1', 'L1', 'MISSED', ago(10)), call('c2', 'L2', 'REJECTED', ago(5))], leads, new Map(), new Set(), NOW);
    expect(out).toEqual([
      { missedCallId: 'c1', leadId: 'L1', ownerId: 'owner-1', startedAt: ago(10), rejected: false },
      { missedCallId: 'c2', leadId: 'L2', ownerId: 'owner-2', startedAt: ago(5), rejected: true },
    ]);
  });

  it('not for answered or outgoing calls, numbers with no lead, unowned or closed leads', () => {
    const calls = [call('a', 'L1', 'INCOMING', ago(5), 30), call('b', 'L1', 'OUTGOING', ago(4)), call('c', null, 'MISSED', ago(3)), call('d', 'L3', 'MISSED', ago(3)), call('e', 'L4', 'MISSED', ago(3))];
    expect(callbacksToMake(calls, leads, new Map(), new Set(), NOW)).toEqual([]);
  });

  it('not when the owner already called back after the missed call; yes when their last call was before it', () => {
    const missed = [call('c1', 'L1', 'MISSED', ago(30))];
    expect(callbacksToMake(missed, leads, new Map([['L1', ago(10)]]), new Set(), NOW)).toEqual([]);
    expect(callbacksToMake(missed, leads, new Map([['L1', ago(60)]]), new Set(), NOW)).toHaveLength(1);
  });

  it('no duplicate: one per lead (the latest missed call), and none while one is still open', () => {
    const calls = [call('c1', 'L1', 'MISSED', ago(30)), call('c2', 'L1', 'MISSED', ago(20)), call('c3', 'L1', 'REJECTED', ago(25))];
    expect(callbacksToMake(calls, leads, new Map(), new Set(), NOW).map((c) => c.missedCallId)).toEqual(['c2']);
    expect(callbacksToMake(calls, leads, new Map(), new Set(['L1']), NOW)).toEqual([]);
  });

  it('a missed call synced days later is history, not a callback', () => {
    const old = new Date(NOW.getTime() - MISSED_CALLBACK_WINDOW_MS - 60_000);
    expect(callbacksToMake([call('c1', 'L1', 'MISSED', old)], leads, new Map(), new Set(), NOW)).toEqual([]);
  });

  it('the note says when, in India time', () => {
    expect(callbackNote(new Date('2026-12-12T10:10:00Z'), false, 'Asia/Kolkata')).toBe('Missed call from the lead at 12 Dec, 3:40 pm. Call back.');
    expect(callbackNote(new Date('2026-12-12T10:10:00Z'), true, 'Asia/Kolkata')).toMatch(/^Rejected call/);
  });
});
