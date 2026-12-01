// Pairs a logged call outcome (made from the after-call sheet, which knows when the dialer
// opened) with the phone's own record of that call (found later, or earlier, by call sync),
// so the outcome carries the real duration. Pure, so it is tested on its own.
import type { Prisma } from '../generated/prisma/client.js';

/** The call starts after the dialer opens; allow for the phone's clock being a little off. */
export const LINK_EARLY_MS = 60_000;
/** Dialling, ringing and getting through take a while; beyond this it's another call. */
export const LINK_LATE_MS = 10 * 60_000;
/** Only recent calls are paired. */
export const LINK_LOOKBACK_MS = 24 * 60 * 60_000;

export interface LoggedCall {
  id: string;
  leadId: string;
  placedAt: Date;
}

export interface PhoneCall {
  id: string;
  leadId: string;
  startedAt: Date;
}

/**
 * Each logged call gets at most one phone call and each phone call one log: the outgoing
 * call on the same lead that started closest after the dialer opened, within the window.
 * Earliest logs pick first, so two calls to the same lead pair in order.
 */
export function pairCalls(logs: LoggedCall[], calls: PhoneCall[]): { callLogId: string; deviceCallId: string }[] {
  const taken = new Set<string>();
  const pairs: { callLogId: string; deviceCallId: string }[] = [];
  for (const log of [...logs].sort((a, b) => a.placedAt.getTime() - b.placedAt.getTime())) {
    const start = log.placedAt.getTime() - LINK_EARLY_MS;
    const end = log.placedAt.getTime() + LINK_LATE_MS;
    const match = calls
      .filter((c) => c.leadId === log.leadId && !taken.has(c.id) && c.startedAt.getTime() >= start && c.startedAt.getTime() <= end)
      .sort((a, b) => Math.abs(a.startedAt.getTime() - log.placedAt.getTime()) - Math.abs(b.startedAt.getTime() - log.placedAt.getTime()))[0];
    if (match) {
      taken.add(match.id);
      pairs.push({ callLogId: log.id, deviceCallId: match.id });
    }
  }
  return pairs;
}

/** Links whatever can be linked now for this person on these leads (safe to call any time, any order). */
export async function linkCalls(tx: Prisma.TransactionClient, userId: string, leadIds: string[]) {
  if (leadIds.length === 0) return [];
  const since = new Date(Date.now() - LINK_LOOKBACK_MS);
  const [logs, calls] = await Promise.all([
    tx.callLog.findMany({
      where: { callerId: userId, leadId: { in: leadIds }, syncedCallId: null, placedAt: { not: null, gte: since } },
      select: { id: true, leadId: true, placedAt: true },
    }),
    tx.deviceCall.findMany({
      where: { userId, leadId: { in: leadIds }, direction: 'OUTGOING', callLog: null, startedAt: { gte: new Date(since.getTime() - LINK_EARLY_MS) } },
      select: { id: true, leadId: true, startedAt: true },
    }),
  ]);
  const pairs = pairCalls(
    logs.map((l) => ({ id: l.id, leadId: l.leadId, placedAt: l.placedAt! })),
    calls.map((c) => ({ id: c.id, leadId: c.leadId!, startedAt: c.startedAt })),
  );
  for (const p of pairs) await tx.callLog.update({ where: { id: p.callLogId }, data: { syncedCallId: p.deviceCallId } });
  return pairs;
}
