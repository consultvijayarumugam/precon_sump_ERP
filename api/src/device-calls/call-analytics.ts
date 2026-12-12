// Rules behind the Calls page, kept apart from the database so they are unit tested.
// Every call here is a real call synced from a staff phone (device_calls). Words used:
//   outbound  = the staff member called (OUTGOING)
//   inbound   = the lead called (INCOMING, MISSED, REJECTED): every attempt, answered or not
//   answered  = connected for at least a second (outbound or inbound)
//   missed    = an inbound call nobody answered (MISSED) or that was declined (REJECTED)
import type { DeviceCallDirection } from '../generated/prisma/client.js';

export const CALL_RESULTS = ['answered', 'not_answered', 'missed', 'rejected'] as const;
export type CallResult = (typeof CALL_RESULTS)[number];
export const CALL_DIRECTIONS = ['inbound', 'outbound'] as const;
export type CallDirectionFilter = (typeof CALL_DIRECTIONS)[number];

export const RESULT_WORDS: Record<CallResult, string> = {
  answered: 'Answered',
  not_answered: 'Not answered',
  missed: 'Missed',
  rejected: 'Rejected',
};

export const DIRECTION_WORDS: Record<CallDirectionFilter, string> = { inbound: 'Inbound', outbound: 'Outbound' };

export const isInbound = (d: DeviceCallDirection) => d !== 'OUTGOING';

/** What happened on a call. */
export function callResult(direction: DeviceCallDirection, durationSeconds: number): CallResult {
  if (direction === 'MISSED') return 'missed';
  if (direction === 'REJECTED') return 'rejected';
  return durationSeconds > 0 ? 'answered' : 'not_answered';
}

/** The phone's directions that a direction filter covers. */
export function directionsFor(filter: CallDirectionFilter | undefined): DeviceCallDirection[] | undefined {
  if (filter === 'outbound') return ['OUTGOING'];
  if (filter === 'inbound') return ['INCOMING', 'MISSED', 'REJECTED'];
  return undefined;
}

/** The (direction, connected) pairs a result filter covers, as a Prisma-ready condition. */
export function resultCondition(result: CallResult | undefined) {
  switch (result) {
    case 'answered':
      return { direction: { in: ['OUTGOING', 'INCOMING'] as DeviceCallDirection[] }, durationSeconds: { gt: 0 } };
    case 'not_answered':
      return { direction: { in: ['OUTGOING', 'INCOMING'] as DeviceCallDirection[] }, durationSeconds: 0 };
    case 'missed':
      return { direction: 'MISSED' as DeviceCallDirection };
    case 'rejected':
      return { direction: 'REJECTED' as DeviceCallDirection };
    default:
      return {};
  }
}

/** "62%" from 5 of 8; null when there were no calls (shown as a dash, not 0%). */
export const percent = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part * 100) / whole) : null);

/** Counts for any group of calls (a day, an hour, a person, the whole range). */
export interface CallCounts {
  calls: number;
  answered: number;
  inbound: number;
  outbound: number;
  missed: number;
  talkSeconds: number;
}

export const EMPTY_COUNTS: CallCounts = { calls: 0, answered: 0, inbound: 0, outbound: 0, missed: 0, talkSeconds: 0 };

/** The figures shown for a group: counts plus answered % and average talk per answered call. */
export function callStats(c: CallCounts) {
  return {
    ...c,
    answeredPct: percent(c.answered, c.calls),
    avgTalkSeconds: c.answered > 0 ? Math.round(c.talkSeconds / c.answered) : null,
  };
}
export type CallStats = ReturnType<typeof callStats>;

export function addCounts(a: CallCounts, b: CallCounts): CallCounts {
  return {
    calls: a.calls + b.calls,
    answered: a.answered + b.answered,
    inbound: a.inbound + b.inbound,
    outbound: a.outbound + b.outbound,
    missed: a.missed + b.missed,
    talkSeconds: a.talkSeconds + b.talkSeconds,
  };
}

/** One row per day of the range, zeros where nothing happened (so the chart has no gaps). */
export function fillDays(days: string[], rows: (CallCounts & { day: string })[]) {
  const byDay = new Map(rows.map((r) => [r.day, r]));
  return days.map((day) => ({ day, ...callStats(byDay.get(day) ?? EMPTY_COUNTS) }));
}

/** 24 rows, hour 0 to 23 (India time), zeros where nothing happened. */
export function fillHours(rows: (CallCounts & { hour: number })[]) {
  const byHour = new Map(rows.map((r) => [r.hour, r]));
  return Array.from({ length: 24 }, (_, hour) => ({ hour, label: hourLabel(hour), ...callStats(byHour.get(hour) ?? EMPTY_COUNTS) }));
}

/** "9 am", "12 pm", "6 pm". */
export function hourLabel(hour: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h} ${hour < 12 ? 'am' : 'pm'}`;
}

/** The answered-calls figures that need care: the busiest hour and the best hour to reach leads. */
export function hourHighlights(hours: ReturnType<typeof fillHours>, minCalls = 5) {
  const busiest = hours.reduce<(typeof hours)[number] | null>((best, h) => (h.calls > 0 && (!best || h.calls > best.calls) ? h : best), null);
  // Only hours with enough calls to mean something.
  const reach = hours.filter((h) => h.calls >= minCalls && h.answeredPct !== null);
  const best = reach.reduce<(typeof hours)[number] | null>((b, h) => (!b || h.answeredPct! > b.answeredPct! ? h : b), null);
  return { busiest: busiest?.hour ?? null, bestToReach: best?.hour ?? null };
}

/** Leads called more than this many times in the range without ever being answered are listed. */
export const UNREACHED_MIN_CALLS = 3;
