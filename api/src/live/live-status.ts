// The live status board's rules, apart from the database so they are unit tested.
import { createHash, randomBytes } from 'node:crypto';
import type { LiveCallState } from '../generated/prisma/client.js';

/** No check-in for this long = "Offline / not reporting". The phone checks in every minute. */
export const OFFLINE_AFTER_MS = 5 * 60 * 1000;
/** A phone's clock can be a little off: a start time this far ahead of the server is clamped. */
const MAX_CLOCK_AHEAD_MS = 2 * 60 * 1000;
/** A call longer than this is not believed (a stuck state): it shows as started this long ago at most. */
const MAX_STATE_AGE_MS = 12 * 60 * 60 * 1000;

export type LiveShown = 'on_call' | 'ringing' | 'idle' | 'offline' | 'off';

export const LIVE_WORDS: Record<LiveShown, string> = {
  on_call: 'On a call',
  ringing: 'Ringing',
  idle: 'Idle',
  offline: 'Offline / not reporting',
  off: 'Live status off',
};

export interface LiveRow {
  state: LiveCallState;
  stateSince: Date;
  lastReportAt: Date | null;
  lastCallEndedAt: Date | null;
  enabled: boolean;
}

/**
 * What the board shows for one person:
 *   off      = never turned on, or they logged out;
 *   offline  = turned on, but no check-in for OFFLINE_AFTER_MS (phone off, no signal, app killed);
 *   on_call / ringing / idle = as reported.
 */
export function shownStatus(row: LiveRow | null, now: Date): LiveShown {
  if (!row || !row.enabled) return 'off';
  if (!row.lastReportAt || now.getTime() - row.lastReportAt.getTime() > OFFLINE_AFTER_MS) return 'offline';
  if (row.state === 'ON_CALL') return 'on_call';
  if (row.state === 'RINGING') return 'ringing';
  return 'idle';
}

/** The start time to store for a report: the phone's own time, kept sane. */
export function cleanSince(reported: Date | null | undefined, now: Date): Date {
  if (!reported || Number.isNaN(reported.getTime())) return now;
  if (reported.getTime() > now.getTime() + MAX_CLOCK_AHEAD_MS) return now;
  if (now.getTime() - reported.getTime() > MAX_STATE_AGE_MS) return new Date(now.getTime() - MAX_STATE_AGE_MS);
  return reported > now ? now : reported;
}

/** When a call just ended: the phone went from ringing or a call back to idle. */
export const callEnded = (before: LiveCallState | null, after: LiveCallState) => after === 'IDLE' && (before === 'ON_CALL' || before === 'RINGING');

/** A new device token (given once to the phone) and what is stored (its hash). */
export function newDeviceToken() {
  const token = `lst_${randomBytes(32).toString('base64url')}`;
  return { token, hash: hashDeviceToken(token) };
}

export const hashDeviceToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Board order: on a call first, then ringing, idle, offline, off; then by name. */
const ORDER: Record<LiveShown, number> = { on_call: 0, ringing: 1, idle: 2, offline: 3, off: 4 };
export const boardOrder = (a: { status: LiveShown; fullName: string }, b: { status: LiveShown; fullName: string }) =>
  ORDER[a.status] - ORDER[b.status] || a.fullName.localeCompare(b.fullName);
