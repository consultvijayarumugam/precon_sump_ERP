import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { PERMISSIONS, ROLE_DEFINITIONS } from '../access-control/permission-catalog.js';
import { toCsv, toXlsxSheets } from '../crm/lead-export-columns.js';
import { buildTalkReport, buildVisitReport, dayRange, indiaTime, MAX_GRID_DAYS, syncFlag, talkWords, type TalkDayFact } from './day-reports.js';

// 3 Dec 2026, 10:30 India time (05:00 UTC).
const NOW = new Date('2026-12-03T05:00:00Z');
const RAVI = { id: 'u1', fullName: 'Ravi' };
const MEENA = { id: 'u2', fullName: 'Meena' };

describe('day ranges (India days)', () => {
  it('defaults to this month so far and lists every day', () => {
    const r = dayRange(undefined, undefined, NOW);
    expect(r.from).toBe('2026-12-01');
    expect(r.to).toBe('2026-12-03');
    expect(r.days).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    // Midnight in India is 18:30 UTC the day before.
    expect(r.start.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(r.end.toISOString()).toBe('2026-12-03T18:30:00.000Z');
  });

  it('stops at today, refuses the future, backwards and very long ranges', () => {
    const r = dayRange('2026-12-01', '2026-12-31', NOW);
    expect(r.to).toBe('2026-12-03');
    expect(r.cappedAtToday).toBe(true);
    expect(() => dayRange('2026-12-10', '2026-12-12', NOW)).toThrow(BadRequestException);
    expect(() => dayRange('2026-11-10', '2026-11-01', NOW)).toThrow(BadRequestException);
    expect(() => dayRange('2026-01-01', '2026-12-01', NOW)).toThrow(/93 days/);
    expect(dayRange('2026-09-02', '2026-12-03', NOW).days).toHaveLength(MAX_GRID_DAYS);
  });

  it('a single day (Yesterday or a picked date)', () => {
    const r = dayRange('2026-12-02', '2026-12-02', NOW);
    expect(r.days).toEqual(['2026-12-02']);
    expect(indiaTime(new Date('2026-12-02T03:35:00Z'))).toMatch(/^9:05\s?am$/i);
  });
});

describe('site-visit report', () => {
  const days = ['2026-12-01', '2026-12-02', '2026-12-03'];
  const visit = (personId: string, personName: string, visitDate: string, leadId: string | null, checkedIn: string | null) => ({
    personId,
    personName,
    visitDate,
    leadId,
    hasGps: checkedIn !== null,
    checkedInAt: checkedIn ? new Date(checkedIn) : null,
  });

  it('per person: visits, GPS, distinct leads, first/last check-in; zeros on missed days', () => {
    const r = buildVisitReport(days, [RAVI, MEENA], [
      visit('u1', 'Ravi', '2026-12-01', 'L1', '2026-12-01T04:00:00Z'),
      visit('u1', 'Ravi', '2026-12-01', 'L1', '2026-12-01T09:00:00Z'), // same lead again
      visit('u1', 'Ravi', '2026-12-03', 'L2', '2026-12-03T03:00:00Z'),
      visit('u1', 'Ravi', '2026-12-03', null, null), // recorded without GPS
      visit('u2', 'Meena', '2026-12-03', 'L1', '2026-12-03T05:00:00Z'),
      visit('u2', 'Meena', '2026-11-30', 'L9', '2026-11-30T05:00:00Z'), // outside the range
    ]);
    const ravi = r.people.find((p) => p.id === 'u1')!;
    expect(ravi).toMatchObject({ total: 4, withGps: 3, distinctLeads: 2, byDay: [2, 0, 2] });
    expect(ravi.firstCheckInAt?.toISOString()).toBe('2026-12-01T04:00:00.000Z');
    expect(ravi.lastCheckInAt?.toISOString()).toBe('2026-12-03T03:00:00.000Z');
    expect(r.people.find((p) => p.id === 'u2')).toMatchObject({ total: 1, byDay: [0, 0, 1] });
    expect(r.dayTotals).toEqual([2, 0, 3]);
    expect(r.total).toBe(5);
    expect(r.withGps).toBe(4);
    expect(r.distinctLeads).toBe(2); // L1 visited by both counts once
    expect(r.people.map((p) => p.fullName)).toEqual(['Ravi', 'Meena']); // most visits first
  });

  it('a salesperson with no visits still has a row of zeros; a visitor not listed is added', () => {
    const r = buildVisitReport(days, [MEENA], [visit('u3', 'Kumar', '2026-12-02', 'L5', null)]);
    expect(r.people).toEqual([
      expect.objectContaining({ id: 'u3', total: 1, byDay: [0, 1, 0] }),
      expect.objectContaining({ id: 'u2', total: 0, byDay: [0, 0, 0], firstCheckInAt: null }),
    ]);
  });
});

describe('talk-time by day', () => {
  const days = ['2026-12-01', '2026-12-02', '2026-12-03'];
  const todayStart = new Date('2026-12-02T18:30:00Z');
  const fact = (userId: string, day: string, calls: number, connected: number, talkSeconds: number, first: string, last: string): TalkDayFact => ({
    userId,
    day,
    calls,
    connected,
    talkSeconds,
    firstAt: new Date(first),
    lastAt: new Date(last),
  });

  it('per person per day with daily and per-person totals; average per connected call', () => {
    const r = buildTalkReport(
      { days },
      [
        { ...RAVI, role: 'telecaller' },
        { ...MEENA, role: 'sales' },
      ],
      [
        fact('u1', '2026-12-01', 10, 6, 600, '2026-12-01T04:00:00Z', '2026-12-01T12:00:00Z'),
        fact('u1', '2026-12-03', 4, 2, 125, '2026-12-03T03:00:00Z', '2026-12-03T04:30:00Z'),
        fact('u2', '2026-12-03', 2, 1, 90, '2026-12-03T05:00:00Z', '2026-12-03T05:10:00Z'),
      ],
      { lastSyncAt: new Map([['u1', new Date('2026-12-03T04:40:00Z')], ['u2', new Date('2026-12-01T10:00:00Z')]]), placedFromAppToday: new Set(), todayStart },
    );
    const ravi = r.people[0];
    expect(ravi.id).toBe('u1');
    expect(ravi.byDay.map((d) => d.talkSeconds)).toEqual([600, 0, 125]);
    expect(ravi.byDay[1]).toMatchObject({ calls: 0, connected: 0, avgConnectedSeconds: null, firstCallAt: null });
    expect(ravi.byDay[0].avgConnectedSeconds).toBe(100);
    expect(ravi.totals).toMatchObject({ calls: 14, connected: 8, talkSeconds: 725, avgConnectedSeconds: 91 });
    expect(ravi.totals.firstCallAt?.toISOString()).toBe('2026-12-01T04:00:00.000Z');
    expect(ravi.totals.lastCallAt?.toISOString()).toBe('2026-12-03T04:30:00.000Z');
    expect(ravi.flag).toBeNull();
    expect(r.dayTotals.map((d) => d.calls)).toEqual([10, 0, 6]);
    expect(r.dayTotals[2]).toMatchObject({ connected: 3, talkSeconds: 215, avgConnectedSeconds: 72 });
    expect(r.totals).toMatchObject({ calls: 16, connected: 9, talkSeconds: 815 });

    // Meena last synced on the 1st: the 2nd may just not have arrived yet; the 3rd has calls.
    const meena = r.people[1];
    expect(meena.flag).toBe('not_today');
    expect(meena.pendingByDay).toEqual([false, true, false]);
  });

  it('flags a zero that may not mean no work', () => {
    expect(syncFlag(new Date('2026-12-03T01:00:00Z'), todayStart, true)).toBeNull(); // synced today
    expect(syncFlag(new Date('2026-12-01T10:00:00Z'), todayStart, true)).toBe('tracking_off');
    expect(syncFlag(null, todayStart, true)).toBe('tracking_off');
    expect(syncFlag(null, todayStart, false)).toBe('never');
    expect(syncFlag(new Date('2026-12-01T10:00:00Z'), todayStart, false)).toBe('not_today');
    const never = buildTalkReport({ days }, [{ ...RAVI, role: 'telecaller' }], [], { lastSyncAt: new Map(), placedFromAppToday: new Set(), todayStart });
    expect(never.people[0]).toMatchObject({ flag: 'never', pendingByDay: [true, true, true], totals: { calls: 0, talkSeconds: 0 } });
  });

  it('talk words for exports', () => {
    expect(talkWords(0)).toBe('0s');
    expect(talkWords(750)).toBe('12m 30s');
    expect(talkWords(11100)).toBe('3h 05m');
    expect(talkWords(null)).toBeNull();
  });
});

describe('report exports', () => {
  it('reports.export is an admin-only tag', () => {
    const holders = ROLE_DEFINITIONS.filter((r) => r.defaultPermissions.includes(PERMISSIONS.REPORTS_EXPORT)).map((r) => r.key);
    expect(holders).toEqual(['admin']);
  });

  it('a workbook can hold several sheets; phones stay text', async () => {
    const cols = [
      { key: 'person', label: 'Person', default: true },
      { key: 'phone', label: 'Phone', default: true, kind: 'phone' as const },
    ];
    const xlsx = await toXlsxSheets(
      [
        { name: 'Visits', columns: cols, rows: [{ person: 'Ravi', phone: '+919876543210' }] },
        { name: 'Summary', columns: cols.slice(0, 1), rows: [{ person: 'Total' }] },
      ],
      't',
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Visits', 'Summary']);
    expect(wb.getWorksheet('Visits')!.getCell('B2').value).toBe('+919876543210');
    expect(toCsv(cols, [{ person: '=cmd', phone: '+919876543210' }]).toString('utf8')).toContain(`'=cmd,"=""+919876543210"""`);
  });
});
