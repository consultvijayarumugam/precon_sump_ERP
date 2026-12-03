// Day-by-day reports (site visits per salesperson, talk-time per caller): the date range, the
// person x day grids with daily and per-person totals, and the "is this zero real?" flags.
// Pure, so it's unit tested; the services only fetch rows. All days are India (business) time.
import { BadRequestException } from '@nestjs/common';
import { businessDayRange } from '../intake/lead-assignment.service.js';
import { businessDate } from '../workflow/business-periods.js';

/** A grid wider than this stops being readable; pick a shorter range or export. */
export const MAX_GRID_DAYS = 93;

const timeZone = () => process.env.BUSINESS_TIMEZONE ?? 'Asia/Kolkata';
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export interface DayRange {
  from: string;
  to: string;
  /** Every day from `from` to `to`, oldest first. */
  days: string[];
  /** First instant of `from`, and the first instant after `to` (India time). */
  start: Date;
  end: Date;
  /** The range asked for ran past today; it stops at today (the future has nothing yet). */
  cappedAtToday: boolean;
}

/**
 * The days a report covers, both ends inclusive. Default: this month so far. A range that
 * runs into the future stops at today, so a day grid never shows empty days to come.
 */
export function dayRange(from?: string, to?: string, now = new Date()): DayRange {
  const today = businessDate(now);
  const f = from ?? `${(to ?? today).slice(0, 7)}-01`;
  let t = to ?? today;
  if (t < f) throw new BadRequestException('The end date is before the start date');
  if (f > today) throw new BadRequestException('That range is in the future; pick days up to today');
  const cappedAtToday = t > today;
  if (cappedAtToday) t = today;
  const count = (Date.parse(`${t}T00:00:00Z`) - Date.parse(`${f}T00:00:00Z`)) / 86_400_000 + 1;
  if (count > MAX_GRID_DAYS) throw new BadRequestException(`Pick ${MAX_GRID_DAYS} days or fewer for a day-by-day view`);
  const days = Array.from({ length: count }, (_, i) => addDays(f, i));
  return { from: f, to: t, days, start: businessDayRange(f).start, end: businessDayRange(t).end, cappedAtToday };
}

/** "9:05 am" in India time. */
export const indiaTime = (at: Date | null | undefined) =>
  at ? new Intl.DateTimeFormat('en-IN', { timeZone: timeZone(), hour: 'numeric', minute: '2-digit', hour12: true }).format(at) : null;

/** "3 Dec 2026, 9:05 am" in India time. */
export const indiaDateTime = (at: Date | null | undefined) =>
  at
    ? new Intl.DateTimeFormat('en-IN', { timeZone: timeZone(), day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(at)
    : null;

/** "Wed 3 Dec 2026" for a YYYY-MM-DD day. */
export const dayLabel = (day: string) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${day}T00:00:00Z`));

const earlier = (a: Date | null, b: Date | null) => (!a ? b : !b ? a : a <= b ? a : b);
const later = (a: Date | null, b: Date | null) => (!a ? b : !b ? a : a >= b ? a : b);

// --- Site visits ------------------------------------------------------------------------

export interface VisitFact {
  personId: string;
  personName: string;
  /** The visit's day (YYYY-MM-DD, India time: check-ins are stored on their India date). */
  visitDate: string;
  leadId: string | null;
  hasGps: boolean;
  checkedInAt: Date | null;
}

export interface VisitPersonRow {
  id: string;
  fullName: string;
  total: number;
  withGps: number;
  distinctLeads: number;
  firstCheckInAt: Date | null;
  lastCheckInAt: Date | null;
  /** Visits per day, in the order of `days`; 0 on a day with none. */
  byDay: number[];
}

/**
 * One row per person (everyone listed shows, even with no visits, so a missed day reads as 0),
 * plus anyone else who has visits in the range. Most visits first.
 */
export function buildVisitReport(days: string[], people: { id: string; fullName: string }[], visits: VisitFact[]) {
  const index = new Map(days.map((d, i) => [d, i]));
  const rows = new Map<string, VisitPersonRow & { leads: Set<string> }>();
  const row = (id: string, fullName: string) => {
    let r = rows.get(id);
    if (!r) {
      r = { id, fullName, total: 0, withGps: 0, distinctLeads: 0, firstCheckInAt: null, lastCheckInAt: null, byDay: days.map(() => 0), leads: new Set() };
      rows.set(id, r);
    }
    return r;
  };
  for (const p of people) row(p.id, p.fullName);

  const allLeads = new Set<string>();
  for (const v of visits) {
    const i = index.get(v.visitDate);
    if (i === undefined) continue;
    const r = row(v.personId, v.personName);
    r.total += 1;
    r.byDay[i] += 1;
    if (v.hasGps) r.withGps += 1;
    if (v.leadId) {
      r.leads.add(v.leadId);
      allLeads.add(v.leadId);
    }
    r.firstCheckInAt = earlier(r.firstCheckInAt, v.checkedInAt);
    r.lastCheckInAt = later(r.lastCheckInAt, v.checkedInAt);
  }

  const list: VisitPersonRow[] = [...rows.values()]
    .map(({ leads, ...r }) => ({ ...r, distinctLeads: leads.size }))
    .sort((a, b) => b.total - a.total || a.fullName.localeCompare(b.fullName));
  const dayTotals = days.map((_, i) => list.reduce((n, r) => n + r.byDay[i], 0));
  return {
    days,
    people: list,
    dayTotals,
    total: list.reduce((n, r) => n + r.total, 0),
    withGps: list.reduce((n, r) => n + r.withGps, 0),
    // A lead two people both visited counts once for the team.
    distinctLeads: allLeads.size,
  };
}

// --- Talk-time ----------------------------------------------------------------------------

export type CallerRole = 'telecaller' | 'sales' | 'other';

/** One person's synced calls on one day (from a GROUP BY on the India date). */
export interface TalkDayFact {
  userId: string;
  day: string;
  calls: number;
  connected: number;
  talkSeconds: number;
  firstAt: Date | null;
  lastAt: Date | null;
}

export interface TalkStats {
  calls: number;
  connected: number;
  talkSeconds: number;
  /** Talk-time per connected call, in whole seconds (null with no connected call). */
  avgConnectedSeconds: number | null;
  firstCallAt: Date | null;
  lastCallAt: Date | null;
}

/**
 * Why a zero might not mean "no work":
 * - tracking_off: calls were placed from the app today, but the phone hasn't synced today
 *   (call-log permission off, so the app reads nothing);
 * - never: the phone has never synced (call tracking never turned on);
 * - not_today: the phone hasn't synced today (app not opened, or no data).
 */
export type SyncFlag = 'tracking_off' | 'never' | 'not_today';

export const SYNC_FLAG_WORDS: Record<SyncFlag, string> = {
  tracking_off: 'Call tracking looks off: calls placed from the app today, but the phone has not synced',
  never: 'Phone has never synced (call tracking not turned on)',
  not_today: 'Phone has not synced today',
};

export function syncFlag(lastSyncAt: Date | null, todayStart: Date, placedFromAppToday: boolean): SyncFlag | null {
  const syncedToday = lastSyncAt !== null && lastSyncAt >= todayStart;
  if (syncedToday) return null;
  if (placedFromAppToday) return 'tracking_off';
  return lastSyncAt === null ? 'never' : 'not_today';
}

const emptyStats = (): TalkStats => ({ calls: 0, connected: 0, talkSeconds: 0, avgConnectedSeconds: null, firstCallAt: null, lastCallAt: null });

function addStats(into: TalkStats, f: { calls: number; connected: number; talkSeconds: number; firstAt?: Date | null; lastAt?: Date | null; firstCallAt?: Date | null; lastCallAt?: Date | null }) {
  into.calls += f.calls;
  into.connected += f.connected;
  into.talkSeconds += f.talkSeconds;
  into.firstCallAt = earlier(into.firstCallAt, f.firstAt ?? f.firstCallAt ?? null);
  into.lastCallAt = later(into.lastCallAt, f.lastAt ?? f.lastCallAt ?? null);
  into.avgConnectedSeconds = into.connected ? Math.round(into.talkSeconds / into.connected) : null;
}

export interface TalkPersonRow {
  id: string;
  fullName: string;
  role: CallerRole;
  lastSyncAt: Date | null;
  flag: SyncFlag | null;
  totals: TalkStats;
  /** Per day, in the order of `days`; zeros on a day with no calls. */
  byDay: TalkStats[];
  /**
   * Per day: true when the phone hadn't synced since that day began, so that day's calls
   * may simply not have arrived yet (its zero isn't proof of no calls).
   */
  pendingByDay: boolean[];
}

export function buildTalkReport(
  range: { days: string[] },
  people: { id: string; fullName: string; role: CallerRole }[],
  facts: TalkDayFact[],
  sync: { lastSyncAt: Map<string, Date>; placedFromAppToday: Set<string>; todayStart: Date },
) {
  const index = new Map(range.days.map((d, i) => [d, i]));
  const dayStarts = range.days.map((d) => businessDayRange(d).start);
  const rows: TalkPersonRow[] = people.map((p) => {
    const lastSyncAt = sync.lastSyncAt.get(p.id) ?? null;
    return {
      id: p.id,
      fullName: p.fullName,
      role: p.role,
      lastSyncAt,
      flag: syncFlag(lastSyncAt, sync.todayStart, sync.placedFromAppToday.has(p.id)),
      totals: emptyStats(),
      byDay: range.days.map(emptyStats),
      pendingByDay: dayStarts.map((start) => lastSyncAt === null || lastSyncAt < start),
    };
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const f of facts) {
    const r = byId.get(f.userId);
    const i = index.get(f.day);
    if (!r || i === undefined) continue;
    addStats(r.byDay[i], f);
    addStats(r.totals, f);
    // Calls arrived for that day, so it isn't waiting on a sync.
    r.pendingByDay[i] = false;
  }
  rows.sort((a, b) => b.totals.talkSeconds - a.totals.talkSeconds || b.totals.calls - a.totals.calls || a.fullName.localeCompare(b.fullName));

  const dayTotals = range.days.map((_, i) => {
    const t = emptyStats();
    for (const r of rows) addStats(t, r.byDay[i]);
    return t;
  });
  const totals = emptyStats();
  for (const r of rows) addStats(totals, r.totals);
  return { days: range.days, people: rows, dayTotals, totals };
}

/** "3m 12s", "45s", "1h 02m", "0s" for an export cell. */
export function talkWords(seconds: number | null): string | null {
  if (seconds === null) return null;
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}
