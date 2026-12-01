// A lead's remarks: the shared notes thread plus the notes typed when logging a call.
// Used by the "Handed over" view (latest remark) and the lead export (latest and all).
import type { CallOutcome } from '../generated/prisma/client.js';

export interface Remark {
  at: Date;
  author: string | null;
  text: string;
  kind: 'note' | 'call';
}

const OUTCOME_WORDS: Record<CallOutcome, string> = {
  NO_ANSWER: 'No answer',
  BUSY: 'Busy',
  CALL_BACK: 'Call back',
  INTERESTED: 'Interested',
  NOT_INTERESTED: 'Not interested',
  WRONG_NUMBER: 'Wrong number',
};

export const outcomeWords = (o: CallOutcome) => OUTCOME_WORDS[o];

/** Every remark, newest first. Calls without a typed note aren't remarks. */
export function remarksOf(input: {
  notes?: { body: string; createdAt: Date; author: { fullName: string } | null }[];
  calls?: { note: string | null; outcome: CallOutcome; calledAt: Date; caller: { fullName: string } | null }[];
}): Remark[] {
  const notes: Remark[] = (input.notes ?? [])
    .filter((n) => n.body.trim())
    .map((n) => ({ at: n.createdAt, author: n.author?.fullName ?? null, text: n.body.trim(), kind: 'note' }));
  const calls: Remark[] = (input.calls ?? [])
    .filter((c) => c.note?.trim())
    .map((c) => ({ at: c.calledAt, author: c.caller?.fullName ?? null, text: `Call (${OUTCOME_WORDS[c.outcome]}): ${c.note!.trim()}`, kind: 'call' }));
  return [...notes, ...calls].sort((a, b) => b.at.getTime() - a.at.getTime());
}

const TZ = () => process.env.BUSINESS_TIMEZONE ?? 'Asia/Kolkata';

/** "27 Nov 2026, 2:05 pm" in the business time zone. */
export function formatWhen(at: Date): string {
  return at.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: TZ() });
}

/** "27 Nov 2026" in the business time zone. */
export function formatDay(at: Date): string {
  return at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ() });
}

/** "27 Nov 2026, 2:05 pm · Meena: Customer wants 5,000 L" (one line; newlines flattened). */
export function formatRemark(r: Remark): string {
  return `${formatWhen(r.at)} · ${r.author ?? 'Someone'}: ${r.text.replace(/\s+/g, ' ')}`;
}
