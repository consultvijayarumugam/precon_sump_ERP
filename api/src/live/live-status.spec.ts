import { boardOrder, callEnded, cleanSince, hashDeviceToken, newDeviceToken, OFFLINE_AFTER_MS, shownStatus, type LiveRow } from './live-status.js';

const NOW = new Date('2026-12-12T10:00:00Z');
const row = (over: Partial<LiveRow> = {}): LiveRow => ({ state: 'IDLE', stateSince: NOW, lastReportAt: NOW, lastCallEndedAt: null, enabled: true, ...over });

describe('live status shown on the board', () => {
  it('as reported while the phone keeps checking in', () => {
    expect(shownStatus(row({ state: 'ON_CALL' }), NOW)).toBe('on_call');
    expect(shownStatus(row({ state: 'RINGING' }), NOW)).toBe('ringing');
    expect(shownStatus(row(), NOW)).toBe('idle');
  });

  it('offline / not reporting after 5 minutes without a check-in, whatever it last said', () => {
    const late = new Date(NOW.getTime() - OFFLINE_AFTER_MS - 1000);
    expect(shownStatus(row({ state: 'ON_CALL', lastReportAt: late }), NOW)).toBe('offline');
    expect(shownStatus(row({ lastReportAt: new Date(NOW.getTime() - OFFLINE_AFTER_MS + 1000) }), NOW)).toBe('idle');
    expect(shownStatus(row({ lastReportAt: null }), NOW)).toBe('offline');
  });

  it('off when never turned on or logged out', () => {
    expect(shownStatus(null, NOW)).toBe('off');
    expect(shownStatus(row({ enabled: false, state: 'ON_CALL' }), NOW)).toBe('off');
  });

  it("keeps the phone's start time sane", () => {
    expect(cleanSince(new Date(NOW.getTime() - 30_000), NOW)).toEqual(new Date(NOW.getTime() - 30_000));
    expect(cleanSince(new Date(NOW.getTime() + 10 * 60_000), NOW)).toEqual(NOW);
    expect(cleanSince(new Date(NOW.getTime() + 60_000), NOW)).toEqual(NOW);
    expect(cleanSince(new Date('2026-12-01T00:00:00Z'), NOW)).toEqual(new Date(NOW.getTime() - 12 * 3_600_000));
    expect(cleanSince(new Date('nope'), NOW)).toEqual(NOW);
  });

  it('a call ended when the phone goes back to idle from a call or ringing', () => {
    expect(callEnded('ON_CALL', 'IDLE')).toBe(true);
    expect(callEnded('RINGING', 'IDLE')).toBe(true);
    expect(callEnded('IDLE', 'IDLE')).toBe(false);
    expect(callEnded('RINGING', 'ON_CALL')).toBe(false);
  });

  it('device tokens are random and only their hash is kept', () => {
    const a = newDeviceToken();
    const b = newDeviceToken();
    expect(a.token).not.toBe(b.token);
    expect(a.token).toMatch(/^lst_[\w-]{40,}$/);
    expect(a.hash).toBe(hashDeviceToken(a.token));
    expect(a.hash).not.toContain(a.token);
  });

  it('board order: on a call, ringing, idle, offline, off; then by name', () => {
    const people = [
      { status: 'off' as const, fullName: 'A' },
      { status: 'idle' as const, fullName: 'Z' },
      { status: 'on_call' as const, fullName: 'M' },
      { status: 'idle' as const, fullName: 'B' },
      { status: 'offline' as const, fullName: 'C' },
      { status: 'ringing' as const, fullName: 'D' },
    ];
    expect(people.sort(boardOrder).map((p) => p.fullName)).toEqual(['M', 'D', 'B', 'Z', 'C', 'A']);
  });
});
