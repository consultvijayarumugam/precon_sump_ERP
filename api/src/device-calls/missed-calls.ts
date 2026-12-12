// Missed calls from leads: which ones become a callback for the lead's owner. Pure, so tested.
import type { DeviceCallDirection } from '../generated/prisma/client.js';

/** A missed call synced this long after it happened still gets a callback; older ones are history. */
export const MISSED_CALLBACK_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

export interface SyncedCall {
  id: string;
  leadId: string | null;
  direction: DeviceCallDirection;
  startedAt: Date;
  durationSeconds: number;
}

export interface LeadOwner {
  name: string | null;
  phone: string;
  ownerId: string | null;
  open: boolean;
}

export interface CallbackToMake {
  missedCallId: string;
  leadId: string;
  ownerId: string;
  startedAt: Date;
  /** "Rejected" calls were declined on the phone; both need a call back. */
  rejected: boolean;
}

export const isMissed = (d: DeviceCallDirection) => d === 'MISSED' || d === 'REJECTED';

/**
 * The missed or rejected calls from leads that need a callback follow-up:
 *   - the lead is open and has an owner (the person it is assigned to);
 *   - the owner hasn't called the lead since the missed call (`lastOwnerCall`);
 *   - the lead has no open missed-call callback already (`openCallback`);
 *   - only the latest missed call per lead, and not older than MISSED_CALLBACK_WINDOW_MS.
 */
export function callbacksToMake(
  calls: SyncedCall[],
  leads: Map<string, LeadOwner>,
  lastOwnerCall: Map<string, Date>,
  openCallback: Set<string>,
  now: Date,
): CallbackToMake[] {
  const latest = new Map<string, SyncedCall>();
  for (const c of calls) {
    if (!c.leadId || !isMissed(c.direction)) continue;
    if (now.getTime() - c.startedAt.getTime() > MISSED_CALLBACK_WINDOW_MS) continue;
    const seen = latest.get(c.leadId);
    if (!seen || seen.startedAt < c.startedAt) latest.set(c.leadId, c);
  }
  const out: CallbackToMake[] = [];
  for (const [leadId, call] of latest) {
    const lead = leads.get(leadId);
    if (!lead?.open || !lead.ownerId) continue;
    if (openCallback.has(leadId)) continue;
    const called = lastOwnerCall.get(leadId);
    if (called && called >= call.startedAt) continue;
    out.push({ missedCallId: call.id, leadId, ownerId: lead.ownerId, startedAt: call.startedAt, rejected: call.direction === 'REJECTED' });
  }
  return out.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
}

/** The note on the callback follow-up: "Missed call at 3:40 pm, 12 Dec. Call back." */
export function callbackNote(startedAt: Date, rejected: boolean, timeZone = process.env.BUSINESS_TIMEZONE ?? 'Asia/Kolkata'): string {
  const at = startedAt
    .toLocaleString('en-IN', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true, day: 'numeric', month: 'short' })
    .replace(/\b(AM|PM)\b/gi, (m) => m.toLowerCase());
  return `${rejected ? 'Rejected' : 'Missed'} call from the lead at ${at}. Call back.`;
}
