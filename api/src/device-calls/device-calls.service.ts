import { linkCalls } from '../workflow/call-link.js';
import { leadLabel } from '../crm/lead-label.js';
import { callbackNote, callbacksToMake, isMissed, type SyncedCall } from './missed-calls.js';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { leadScope } from '../crm/lead-scope.js';
import type { DeviceCallDirection, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { businessPeriods } from '../workflow/business-periods.js';
import type { DeviceCallDto, SyncDeviceCallsDto } from './dto/device-calls.dto.js';
import { buildTalkTime, callSummary, outcomePrompts, phoneKey, PROMPT_WINDOW_MS, TALK_PERIODS } from './talk-time.js';
import type { PeriodTotal, TalkPeriod } from './talk-time.js';

/** Phones with a wrong clock: anything further ahead than this is dropped, not counted. */
const MAX_FUTURE_MS = 24 * 60 * 60 * 1000;
const MAX_LEAD_NUMBERS = 5000;

/** Real calls read from telecallers' phones by the mobile app, and the talk-time built from them. */
@Injectable()
export class DeviceCallsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The numbers the app may look for in the call log: only leads this user can see. */
  async leadNumbers(user: AuthenticatedUser) {
    // The app asks for these on every sync, and only while call tracking is on: a heartbeat
    // for "Last synced", so a quiet day with no calls doesn't look like a phone gone silent.
    await this.prisma.user.update({ where: { id: user.id }, data: { callSyncSeenAt: new Date() }, select: { id: true } });
    const leads = await this.prisma.lead.findMany({
      where: leadScope(user),
      orderBy: { createdAt: 'desc' },
      take: MAX_LEAD_NUMBERS,
      select: { id: true, phone: true },
    });
    return { leads };
  }

  /**
   * Stores calls against the logged-in user. Safe to send the same call again:
   * the database refuses a repeat, and only newly stored calls reach the lead's history.
   */
  async sync(user: AuthenticatedUser, dto: SyncDeviceCallsDto) {
    const latest = Date.now() + MAX_FUTURE_MS;
    const calls = dto.calls.filter((c) => new Date(c.startedAt).getTime() <= latest);
    const leadFor = await this.matchLeads(user, calls);

    const result = await this.prisma.$transaction(async (tx) => {
      const stored = await tx.deviceCall.createManyAndReturn({
        data: calls.map((c) => ({
          userId: user.id,
          leadId: leadFor(c),
          phone: c.phone,
          direction: c.direction,
          startedAt: new Date(c.startedAt),
          durationSeconds: c.durationSeconds,
          deviceCallId: c.deviceCallId,
        })),
        skipDuplicates: true,
        select: { id: true, leadId: true, direction: true, durationSeconds: true, startedAt: true },
      });

      const onLeads = stored.flatMap((c) => (c.leadId ? [{ ...c, leadId: c.leadId }] : []));
      if (onLeads.length > 0) {
        await tx.leadActivity.createMany({
          data: onLeads.map((c) => ({
            leadId: c.leadId,
            userId: user.id,
            type: 'CALL_SYNCED' as const,
            message: callSummary(c.direction, c.durationSeconds),
            createdAt: c.startedAt, // so it sits at the time of the call, not the time of the sync
          })),
        });
      }
      // Outcomes already saved from the after-call sheet get the real call (and its duration).
      await linkCalls(tx, user.id, [...new Set(onLeads.map((c) => c.leadId))]);
      return {
        received: dto.calls.length,
        stored: stored.length,
        duplicates: calls.length - stored.length,
        rejected: dto.calls.length - calls.length,
        matchedToLeads: onLeads.length,
        storedCalls: stored,
      };
    });
    const { storedCalls, ...counts } = result;
    const callbacks = await this.missedCalls(user, storedCalls);
    return { ...counts, callbacks, toLog: await this.toLog(user, storedCalls) };
  }

  /**
   * Missed calls from leads. A call back by the lead's owner closes their open missed-call
   * callbacks on that lead; a missed or rejected call from a lead makes a callback follow-up for
   * the owner, due now, with a notification, unless the owner already called back since or a
   * missed-call callback is already open on the lead. Never fails the sync.
   */
  private async missedCalls(user: AuthenticatedUser, stored: SyncedCall[], now = new Date()) {
    try {
      await this.closeAnsweredCallbacks(user, stored, now);
      const missed = stored.filter((c) => c.leadId && isMissed(c.direction));
      if (missed.length === 0) return 0;
      const leadIds = [...new Set(missed.map((c) => c.leadId!))];
      const leads = await this.prisma.lead.findMany({
        where: { id: { in: leadIds } },
        select: { id: true, name: true, phone: true, status: true, assignedToId: true },
      });
      const owners = [...new Set(leads.flatMap((l) => (l.assignedToId ? [l.assignedToId] : [])))];
      const [outgoing, logged, open] = await Promise.all([
        this.prisma.deviceCall.groupBy({ by: ['leadId', 'userId'], where: { leadId: { in: leadIds }, userId: { in: owners }, direction: 'OUTGOING' }, _max: { startedAt: true } }),
        this.prisma.callLog.groupBy({ by: ['leadId', 'callerId'], where: { leadId: { in: leadIds }, callerId: { in: owners } }, _max: { calledAt: true } }),
        this.prisma.followUp.findMany({ where: { leadId: { in: leadIds }, completedAt: null, missedCallId: { not: null } }, select: { leadId: true } }),
      ]);
      const ownerOf = new Map(leads.map((l) => [l.id, l.assignedToId]));
      const lastOwnerCall = new Map<string, Date>();
      const keep = (leadId: string | null, who: string, at: Date | null) => {
        if (!leadId || !at || ownerOf.get(leadId) !== who) return;
        if (!lastOwnerCall.has(leadId) || lastOwnerCall.get(leadId)! < at) lastOwnerCall.set(leadId, at);
      };
      for (const o of outgoing) keep(o.leadId, o.userId, o._max.startedAt);
      for (const l of logged) keep(l.leadId, l.callerId, l._max.calledAt);

      const todo = callbacksToMake(
        missed,
        new Map(leads.map((l) => [l.id, { name: l.name, phone: l.phone, ownerId: l.assignedToId, open: l.status !== 'WON' && l.status !== 'LOST' }])),
        lastOwnerCall,
        new Set(open.map((f) => f.leadId)),
        now,
      );
      if (todo.length === 0) return 0;
      const byLead = new Map(leads.map((l) => [l.id, l]));
      return await this.prisma.$transaction(async (tx) => {
        const made = await tx.followUp.createManyAndReturn({
          data: todo.map((t) => ({ leadId: t.leadId, scheduledAt: now, note: callbackNote(t.startedAt, t.rejected), createdById: user.id, missedCallId: t.missedCallId })),
          skipDuplicates: true, // the same missed call synced again
          select: { id: true, leadId: true, missedCallId: true },
        });
        const ownerFor = new Map(todo.map((t) => [t.missedCallId, t]));
        await tx.notification.createMany({
          data: made.map((f) => {
            const t = ownerFor.get(f.missedCallId!)!;
            return {
              userId: t.ownerId,
              type: 'MISSED_CALL' as const,
              leadId: f.leadId,
              followUpId: f.id,
              title: `Missed call from ${leadLabel(byLead.get(f.leadId)!)}`,
              body: callbackNote(t.startedAt, t.rejected),
            };
          }),
          skipDuplicates: true,
        });
        await tx.leadActivity.createMany({
          data: made.map((f) => ({ leadId: f.leadId, userId: user.id, type: 'FOLLOW_UP_CREATED' as const, message: 'Callback added for a missed call from the lead' })),
        });
        return made.length;
      });
    } catch {
      return 0; // the calls are stored; a callback that failed is not worth failing the sync for
    }
  }

  /** The owner called the lead back (answered or not): their open missed-call callbacks on it are done. */
  private async closeAnsweredCallbacks(user: AuthenticatedUser, stored: SyncedCall[], now: Date) {
    const latest = new Map<string, SyncedCall>();
    for (const c of stored) {
      if (!c.leadId || c.direction !== 'OUTGOING') continue;
      const seen = latest.get(c.leadId);
      if (!seen || seen.startedAt < c.startedAt) latest.set(c.leadId, c);
    }
    for (const [leadId, call] of latest) {
      await this.prisma.followUp.updateMany({
        where: { leadId, completedAt: null, missedCall: { startedAt: { lte: call.startedAt } }, lead: { assignedToId: user.id } },
        data: { completedAt: now, outcome: call.durationSeconds > 0 ? 'CONNECTED' : 'NO_ANSWER' },
      });
    }
  }

  /** Open callbacks for missed calls on your leads: the "Missed calls" count on the home screens. */
  async missedSummary(user: AuthenticatedUser) {
    const where = { completedAt: null, missedCallId: { not: null }, lead: { assignedToId: user.id } } satisfies Prisma.FollowUpWhereInput;
    const [count, items] = await Promise.all([
      this.prisma.followUp.count({ where }),
      this.prisma.followUp.findMany({
        where,
        orderBy: { scheduledAt: 'desc' },
        take: 20,
        select: { id: true, scheduledAt: true, note: true, missedCall: { select: { startedAt: true, direction: true } }, lead: { select: { id: true, name: true, phone: true } } },
      }),
    ]);
    return {
      count,
      items: items.map((f) => ({ followUpId: f.id, lead: f.lead, missedAt: f.missedCall?.startedAt ?? f.scheduledAt, rejected: f.missedCall?.direction === 'REJECTED', note: f.note })),
    };
  }

  /**
   * Answered incoming calls that still need an outcome: the phone asks
   * "How did the call go?" for each (see outcomePrompts). Only open leads,
   * only calls this person hasn't logged since.
   */
  private async toLog(user: AuthenticatedUser, stored: { leadId: string | null; direction: DeviceCallDirection; durationSeconds: number; startedAt: Date }[]) {
    const now = new Date();
    const recent = stored.filter((c) => c.leadId && c.direction === 'INCOMING' && c.durationSeconds > 0 && now.getTime() - c.startedAt.getTime() <= PROMPT_WINDOW_MS);
    if (recent.length === 0) return [];
    const leadIds = [...new Set(recent.map((c) => c.leadId!))];
    const since = new Date(Math.min(...recent.map((c) => c.startedAt.getTime())));
    const [leads, logged] = await Promise.all([
      this.prisma.lead.findMany({
        where: { AND: [leadScope(user), { id: { in: leadIds } }, { status: { notIn: ['WON', 'LOST'] } }] },
        select: { id: true, name: true, phone: true },
      }),
      this.prisma.callLog.groupBy({ by: ['leadId'], where: { callerId: user.id, leadId: { in: leadIds }, calledAt: { gte: since } }, _max: { calledAt: true } }),
    ]);
    return outcomePrompts(
      stored,
      new Map(leads.map((l) => [l.id, { name: l.name, phone: l.phone }])),
      new Map(logged.flatMap((g) => (g._max.calledAt ? [[g.leadId, g._max.calledAt] as const] : []))),
      now,
    );
  }

  /**
   * Which lead each call belongs to. The server decides: a lead id from the app
   * only counts if this user can see that lead and the number is on it;
   * otherwise the number is looked up among the leads they can see.
   */
  private async matchLeads(user: AuthenticatedUser, calls: DeviceCallDto[]) {
    const keys = [...new Set(calls.map((c) => phoneKey(c.phone)))].filter((k) => k.length >= 3);
    const leads = keys.length
      ? await this.prisma.lead.findMany({
          where: { AND: [leadScope(user), { OR: keys.map((key) => ({ phone: { endsWith: key } })) }] },
          orderBy: { createdAt: 'asc' }, // the newest lead with a number wins below
          select: { id: true, phone: true },
        })
      : [];
    const byKey = new Map(leads.map((l) => [phoneKey(l.phone), l.id]));
    const allowed = new Map(leads.map((l) => [l.id, phoneKey(l.phone)]));

    return (call: DeviceCallDto): string | null => {
      const key = phoneKey(call.phone);
      if (call.leadId && allowed.get(call.leadId) === key) return call.leadId;
      return byKey.get(key) ?? null;
    };
  }

  /** A lead's real calls, newest first, for people who can see the lead. */
  async forLead(user: AuthenticatedUser, leadId: string) {
    const lead = await this.prisma.lead.findFirst({ where: { AND: [{ id: leadId }, leadScope(user)] }, select: { id: true } });
    if (!lead) throw new NotFoundException('Lead not found');
    return this.prisma.deviceCall.findMany({
      where: { leadId },
      orderBy: { startedAt: 'desc' },
      take: 100,
      select: { id: true, direction: true, startedAt: true, durationSeconds: true, user: { select: { id: true, fullName: true } } },
    });
  }

  /**
   * Talk-time per person for today, this week and this month. `people` are
   * always listed; anyone else with synced calls this month is added.
   */
  async talkTime(people: { id: string; fullName: string }[], p: ReturnType<typeof businessPeriods>) {
    const starts: Record<TalkPeriod, Date> = { today: p.todayStart, week: p.weekStart, month: p.monthStart };
    const totals = await Promise.all(TALK_PERIODS.map((period) => this.totalsSince(starts[period], p.todayEnd)));
    const byPeriod = { today: totals[0], week: totals[1], month: totals[2] };

    const known = new Set(people.map((person) => person.id));
    const otherIds = byPeriod.month.map((t) => t.userId).filter((id) => !known.has(id));
    const [others, latest] = await Promise.all([
      otherIds.length ? this.prisma.user.findMany({ where: { id: { in: otherIds } }, select: { id: true, fullName: true } }) : [],
      this.prisma.deviceCall.groupBy({ by: ['userId'], _max: { createdAt: true } }),
    ]);
    const lastSync = new Map(latest.flatMap((l) => (l._max.createdAt ? [[l.userId, l._max.createdAt] as const] : [])));
    // The sync heartbeat (see leadNumbers) counts too.
    const seen = await this.prisma.user.findMany({ where: { callSyncSeenAt: { not: null } }, select: { id: true, callSyncSeenAt: true } });
    for (const u of seen) if (u.callSyncSeenAt && !(lastSync.get(u.id)! >= u.callSyncSeenAt)) lastSync.set(u.id, u.callSyncSeenAt);
    return buildTalkTime([...people.map(({ id, fullName }) => ({ id, fullName })), ...others], byPeriod, lastSync);
  }

  private async totalsSince(from: Date, until: Date): Promise<PeriodTotal[]> {
    const startedAt = { gte: from, lt: until };
    const [all, connected] = await Promise.all([
      this.prisma.deviceCall.groupBy({ by: ['userId'], where: { startedAt }, _count: { _all: true }, _sum: { durationSeconds: true } }),
      this.prisma.deviceCall.groupBy({ by: ['userId'], where: { startedAt, durationSeconds: { gt: 0 } }, _count: { _all: true } }),
    ]);
    return all.map((row) => ({
      userId: row.userId,
      calls: row._count._all,
      connected: connected.find((c) => c.userId === row.userId)?._count._all ?? 0,
      talkSeconds: row._sum.durationSeconds ?? 0,
    }));
  }
}
