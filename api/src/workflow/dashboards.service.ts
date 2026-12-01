import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS } from '../access-control/permission-catalog.js';
import { DeviceCallsService } from '../device-calls/device-calls.service.js';
import { money } from '../finance/finance-utils.js';
import { LeadStatus, Prisma, SalesOrderStatus } from '../generated/prisma/client.js';
import { LeadAssignmentService, ROTATIONS } from '../intake/lead-assignment.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StagesService } from '../pipeline/stages.service.js';
import { businessDate, businessPeriods } from './business-periods.js';
import { CheckInsService } from './check-ins.service.js';
import { OPEN_STATUSES } from './lead-actions.service.js';
import { ConstructionStagesService, NOT_KNOWN } from '../pipeline/construction-stages.service.js';

// A salesperson's open leads are the ones assigned to them and not closed, in any stage
// (the stage is only a label; a lead can be with sales while marked Interested).
const SALES_OPEN: LeadStatus[] = OPEN_STATUSES;
/** Stages always shown on the sales board, even when empty (the rest only when they hold a lead). */
const SALES_HEADLINE: LeadStatus[] = ['QUALIFIED', 'QUOTED'];

/** How long a skipped after-call update keeps the "call not updated" marker on the lead. */
export const CALL_UPDATE_WINDOW_DAYS = 7;

/** Worklist order: who to call first. */
export const WORKLIST_BUCKETS = ['overdue', 'today', 'new', 'no_next_step', 'later'] as const;
export type WorklistBucket = (typeof WORKLIST_BUCKETS)[number];

const WORKLIST_SELECT = {
  id: true,
  name: true,
  phone: true,
  city: true,
  status: true,
  stage: { select: { id: true, name: true, phase: true, isActive: true } },
  constructionStage: { select: { id: true, name: true } },
  source: true,
  sourceDetail: true,
  productInterest: true,
  sumpSizeLitres: true,
  notes: true,
  createdAt: true,
  followUps: {
    where: { completedAt: null },
    orderBy: { scheduledAt: 'asc' },
    take: 1,
    select: { id: true, scheduledAt: true, note: true },
  },
  calls: { orderBy: { calledAt: 'desc' }, take: 1, select: { outcome: true, note: true, calledAt: true } },
  _count: { select: { calls: true } },
} satisfies Prisma.LeadSelect;

const SALES_LEAD_SELECT = {
  id: true,
  name: true,
  phone: true,
  city: true,
  source: true, // WhatsApp leads open their chat in one tap (mobile)
  status: true,
  stage: { select: { id: true, name: true, phase: true, isActive: true } },
  constructionStage: { select: { id: true, name: true } },
  productInterest: true,
  sumpSizeLitres: true,
  qualifiedAt: true,
  closedAt: true,
  qualifiedBy: { select: { id: true, fullName: true } },
  followUps: {
    where: { completedAt: null },
    orderBy: { scheduledAt: 'asc' },
    take: 1,
    select: { id: true, scheduledAt: true, note: true },
  },
} satisfies Prisma.LeadSelect;

/** Data for the three role landing pages: telecaller workbench, sales, and master (admin). */
@Injectable()
export class DashboardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assignment: LeadAssignmentService,
    private readonly checkIns: CheckInsService,
    private readonly stages: StagesService,
    private readonly deviceCalls: DeviceCallsService,
    private readonly construction: ConstructionStagesService,
  ) {}

  /**
   * Open leads per construction stage, in admin order ("how many at Foundation / Roof"),
   * with Not known first. Switched-off stages only show while they hold a lead.
   */
  async constructionBreakdown(where: Prisma.LeadWhereInput) {
    const [rows, list] = await Promise.all([
      this.prisma.lead.groupBy({
        by: ['constructionStageId'],
        where: { AND: [where, { status: { in: OPEN_STATUSES } }] },
        orderBy: { constructionStageId: 'asc' },
        _count: { _all: true },
      }),
      this.construction.all(),
    ]);
    const n = (id: string | null) => (rows.find((r) => r.constructionStageId === id)?._count as { _all: number } | undefined)?._all ?? 0;
    return {
      notKnown: { name: NOT_KNOWN, leads: n(null) },
      stages: list.filter((c) => c.isActive || n(c.id) > 0).map((c) => ({ id: c.id, name: c.name, isActive: c.isActive, leads: n(c.id) })),
    };
  }

  // --- Telecaller workbench ------------------------------------------------------

  async telecaller(user: AuthenticatedUser) {
    const p = businessPeriods();
    const leads = await this.prisma.lead.findMany({
      // Everything assigned to them and still open, whatever its stage: a lead marked
      // Quote Shared stays here until it's handed over or reassigned.
      where: { assignedToId: user.id, status: { in: OPEN_STATUSES } },
      orderBy: { createdAt: 'asc' },
      take: 500,
      select: WORKLIST_SELECT,
    });

    const items = leads.map(({ followUps, calls, _count, ...lead }) => {
      const next = followUps[0] ?? null;
      const bucket: WorklistBucket = next
        ? next.scheduledAt < p.now
          ? 'overdue'
          : next.scheduledAt < p.todayEnd
            ? 'today'
            : 'later'
        : _count.calls === 0
          ? 'new'
          : 'no_next_step';
      return { ...lead, bucket, nextCallback: next, lastCall: calls[0] ?? null, callCount: _count.calls };
    });
    const pending = await this.callsNotUpdated(user.id, items.map((i) => i.id));
    const rank = (b: WorklistBucket) => WORKLIST_BUCKETS.indexOf(b);
    const when = (i: (typeof items)[number]) =>
      i.nextCallback?.scheduledAt.getTime() ?? i.lastCall?.calledAt.getTime() ?? i.createdAt.getTime();
    items.sort((a, b) => rank(a.bucket) - rank(b.bucket) || when(a) - when(b));

    const mine: Prisma.LeadWhereInput = { OR: [{ telecallerId: user.id }, { assignedToId: user.id }] };
    const [newToday, callsToday, callsThisWeek, qualifiedToday, qualifiedThisWeek] = await Promise.all([
      this.prisma.lead.count({ where: { AND: [mine, { createdAt: { gte: p.todayStart, lt: p.todayEnd } }] } }),
      this.prisma.callLog.count({ where: { callerId: user.id, calledAt: { gte: p.todayStart } } }),
      this.prisma.callLog.count({ where: { callerId: user.id, calledAt: { gte: p.weekStart } } }),
      this.prisma.lead.count({ where: { qualifiedById: user.id, qualifiedAt: { gte: p.todayStart } } }),
      this.prisma.lead.count({ where: { qualifiedById: user.id, qualifiedAt: { gte: p.weekStart } } }),
    ]);
    const count = (b: WorklistBucket) => items.filter((i) => i.bucket === b).length;
    const construction = await this.constructionBreakdown({ assignedToId: user.id });
    return {
      construction,
      counts: {
        newToday,
        callbacksDueToday: count('today'),
        overdue: count('overdue'),
        callsToday,
        callsThisWeek,
        qualifiedToday,
        qualifiedThisWeek,
        notCalledYet: count('new'),
      },
      // "Call not updated": they tapped Call (in the last week) and saved no outcome after it.
      items: items.map((i) => ({ ...i, callNotUpdatedAt: pending.get(i.id) ?? null })),
    };
  }

  /**
   * Leads where this person tapped Call (within CALL_UPDATE_WINDOW_DAYS) and hasn't saved an
   * outcome since: they skipped the after-call sheet. Lead id -> when they tapped Call.
   */
  async callsNotUpdated(userId: string, leadIds: string[]): Promise<Map<string, Date>> {
    if (leadIds.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<{ lead_id: string; at: Date }[]>`
      SELECT a.lead_id::text AS lead_id, a.at
      FROM (
        SELECT lead_id, max(created_at) AS at
        FROM lead_activities
        WHERE user_id = ${userId}::uuid AND type = 'CALL_ATTEMPT' AND lead_id = ANY(${leadIds}::uuid[])
          AND created_at > now() - make_interval(days => ${CALL_UPDATE_WINDOW_DAYS})
        GROUP BY lead_id
      ) a
      WHERE NOT EXISTS (
        SELECT 1 FROM call_logs c
        WHERE c.lead_id = a.lead_id AND c.caller_id = ${userId}::uuid
          AND (c.called_at >= a.at OR c.placed_at >= a.at - interval '2 minutes')
      )`;
    return new Map(rows.map((r) => [r.lead_id, r.at]));
  }

  // --- Sales ---------------------------------------------------------------------

  async sales(user: AuthenticatedUser) {
    const p = businessPeriods();
    const mine = { assignedToId: user.id };
    const [byStatus, wonThisMonth, lostThisMonth, open, closedThisMonth, followUps, handedToday, revenue, visits, byStage, stageList] = await Promise.all([
      this.prisma.lead.groupBy({ by: ['status'], where: mine, _count: { _all: true } }),
      this.prisma.lead.count({ where: { ...mine, status: 'WON', closedAt: { gte: p.monthStart } } }),
      this.prisma.lead.count({ where: { ...mine, status: 'LOST', closedAt: { gte: p.monthStart } } }),
      this.prisma.lead.findMany({
        where: { ...mine, status: { in: SALES_OPEN } },
        orderBy: [{ qualifiedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
        take: 100,
        select: SALES_LEAD_SELECT,
      }),
      this.prisma.lead.findMany({
        where: { ...mine, status: { in: ['WON', 'LOST'] }, closedAt: { gte: p.monthStart } },
        orderBy: { closedAt: 'desc' },
        take: 20,
        select: SALES_LEAD_SELECT,
      }),
      this.prisma.followUp.findMany({
        where: { completedAt: null, scheduledAt: { lt: p.todayEnd }, lead: mine },
        orderBy: { scheduledAt: 'asc' },
        take: 50,
        select: {
          id: true,
          scheduledAt: true,
          note: true,
          lead: { select: { id: true, name: true, phone: true, status: true, city: true } },
        },
      }),
      this.prisma.lead.count({ where: { ...mine, qualifiedAt: { gte: p.todayStart } } }),
      user.permissions.includes(PERMISSIONS.SALES_READ) ? this.revenueSince(p.monthStartDate, user.id) : Promise.resolve(null),
      this.checkIns.recent({ personId: user.id, take: 20 }),
      this.prisma.lead.groupBy({ by: ['stageId'], where: { ...mine, status: { in: SALES_OPEN } }, _count: { _all: true } }),
      this.stages.all(),
    ]);

    const stageCount = (s: LeadStatus) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
    const inStage = (id: string) => byStage.find((g) => g.stageId === id)?._count._all ?? 0;
    const construction = await this.constructionBreakdown(mine);
    const notUpdated = await this.callsNotUpdated(user.id, open.map((l) => l.id));
    return {
      // Your open leads per construction stage (a second, independent label).
      construction,
      pipeline: {
        // Every open lead assigned to you, whatever its stage (Interested, Quote Shared, ...).
        OPEN: SALES_OPEN.reduce((sum, st) => sum + stageCount(st), 0),
        QUALIFIED: stageCount('QUALIFIED'),
        QUOTED: stageCount('QUOTED'),
        WON: stageCount('WON'),
        LOST: stageCount('LOST'),
        wonThisMonth,
        lostThisMonth,
      },
      // Your open leads in each stage (admin-defined, in order), from New on: the stage is a label,
      // so a lead with you can be in any of them. Empty early stages are left out to keep it short;
      // switched-off stages only show while they still hold some of your leads.
      stages: stageList
        .filter((st) => (st.kind === 'ENTRY' || st.kind === 'MIDDLE') && (inStage(st.id) > 0 || (st.isActive && SALES_HEADLINE.includes(st.phase))))
        .map((st) => ({ id: st.id, name: st.name, isActive: st.isActive, isHandover: st.isHandover, leads: inStage(st.id) })),
      revenueThisMonth: revenue,
      handedToday,
      open: open.map((l) => ({ ...this.withNextFollowUp(l), callNotUpdatedAt: notUpdated.get(l.id) ?? null })),
      closedThisMonth: closedThisMonth.map(this.withNextFollowUp),
      followUps: followUps.map((f) => ({ ...f, overdue: f.scheduledAt < p.now })),
      visits,
    };
  }

  // --- Master (admin) --------------------------------------------------------------

  async master() {
    const p = businessPeriods();
    const [distribution, telecallers, salesTeam] = await Promise.all([
      this.assignment.distribution(p.today),
      this.assignment.members(ROTATIONS.telecallers),
      this.assignment.members(ROTATIONS.sales),
    ]);

    const telecallerRows = await Promise.all(
      telecallers.map(async (t) => {
        const assigned = { assignedToId: t.id, status: { in: OPEN_STATUSES } };
        const [active, notCalled, oldestNotCalled, overdueCallbacks, callsToday, callsWeek, receivedMonth, convertedMonth, qualifiedMonth] =
          await Promise.all([
            this.prisma.lead.count({ where: assigned }),
            this.prisma.lead.count({ where: { assignedToId: t.id, status: 'NEW', calls: { none: {} } } }),
            this.prisma.lead.findFirst({
              where: { assignedToId: t.id, status: 'NEW', calls: { none: {} } },
              orderBy: { createdAt: 'asc' },
              select: { createdAt: true },
            }),
            this.prisma.lead.count({ where: { ...assigned, followUps: { some: { completedAt: null, scheduledAt: { lt: p.now } } } } }),
            this.prisma.callLog.count({ where: { callerId: t.id, calledAt: { gte: p.todayStart } } }),
            this.prisma.callLog.count({ where: { callerId: t.id, calledAt: { gte: p.weekStart } } }),
            this.prisma.lead.count({ where: { telecallerId: t.id, createdAt: { gte: p.monthStart } } }),
            this.prisma.lead.count({ where: { telecallerId: t.id, createdAt: { gte: p.monthStart }, qualifiedAt: { not: null } } }),
            this.prisma.lead.count({ where: { qualifiedById: t.id, qualifiedAt: { gte: p.monthStart } } }),
          ]);
        return {
          id: t.id,
          fullName: t.fullName,
          inRotation: t.autoAssignEnabled,
          receivedToday: distribution.members.find((m) => m.id === t.id)?.leads ?? 0,
          active,
          notCalled,
          oldestNotCalledAt: oldestNotCalled?.createdAt ?? null,
          overdueCallbacks,
          callsToday,
          callsWeek,
          receivedMonth,
          qualifiedMonth,
          // Of the leads this telecaller received this month, the share qualified so far.
          conversionRate: receivedMonth ? convertedMonth / receivedMonth : null,
        };
      }),
    );

    const salesRows = await Promise.all(
      salesTeam.map(async (s) => {
        const mine = { assignedToId: s.id };
        const dueSoFar = { lead: mine, scheduledAt: { gte: p.monthStart, lt: p.now } };
        const [receivedMonth, open, wonMonth, revenueMonth, followUpsOverdue, dueMonth, doneMonth, noNextStep] = await Promise.all([
          this.prisma.lead.count({ where: { ...mine, qualifiedAt: { gte: p.monthStart } } }),
          this.prisma.lead.count({ where: { ...mine, status: { in: SALES_OPEN } } }),
          this.prisma.lead.count({ where: { ...mine, status: 'WON', closedAt: { gte: p.monthStart } } }),
          this.revenueSince(p.monthStartDate, s.id),
          this.prisma.followUp.count({ where: { lead: mine, completedAt: null, scheduledAt: { lt: p.now } } }),
          this.prisma.followUp.count({ where: dueSoFar }),
          this.prisma.followUp.count({ where: { ...dueSoFar, completedAt: { not: null } } }),
          this.prisma.lead.count({ where: { ...mine, status: { in: SALES_OPEN }, followUps: { none: { completedAt: null } } } }),
        ]);
        return {
          id: s.id,
          fullName: s.fullName,
          inRotation: s.autoAssignEnabled,
          receivedMonth,
          open,
          wonMonth,
          revenueMonth,
          followUpsOverdue,
          noNextStep,
          // Follow-ups that came due this month (up to now) that have been done.
          followUpCompliance: dueMonth ? doneMonth / dueMonth : null,
        };
      }),
    );

    const flags = this.accountabilityFlags(telecallerRows, salesRows, p.now);
    const [qualifiedToday, visits] = await Promise.all([
      this.prisma.lead.count({ where: { qualifiedAt: { gte: p.todayStart } } }),
      this.checkIns.recent({ since: new Date(p.now.getTime() - 30 * 86_400_000), take: 100 }),
    ]);
    const revenueMonth = salesRows.reduce((sum, r) => sum + Number(r.revenueMonth), 0);
    return {
      today: distribution,
      team: {
        incomingToday: distribution.total,
        callsToday: telecallerRows.reduce((n, r) => n + r.callsToday, 0),
        notCalled: telecallerRows.reduce((n, r) => n + r.notCalled, 0),
        overdue:
          telecallerRows.reduce((n, r) => n + r.overdueCallbacks, 0) + salesRows.reduce((n, r) => n + r.followUpsOverdue, 0),
        qualifiedToday,
        wonMonth: salesRows.reduce((n, r) => n + r.wonMonth, 0),
        revenueMonth: revenueMonth.toFixed(2),
      },
      telecallers: telecallerRows,
      sales: salesRows,
      flags,
      visits,
      talkTime: await this.deviceCalls.talkTime(telecallers, p),
      overview: await this.ceoOverview(p, {
        callsToday: telecallerRows.reduce((n, r) => n + r.callsToday, 0),
        revenueMonth,
        wonMonth: salesRows.reduce((n, r) => n + r.wonMonth, 0),
      }),
    };
  }

  /**
   * The owner's morning view: lead flow (today / week vs last week, by source,
   * last 14 days), team activity (vs yesterday), pipeline by stage and revenue
   * (month to date vs the same days last month). Read-only counts.
   */
  private async ceoOverview(p: ReturnType<typeof businessPeriods>, already: { callsToday: number; revenueMonth: number; wonMonth: number }) {
    const DAY = 86_400_000;
    const sinceYesterday = { gte: p.yesterdayStart, lt: p.todayStart };
    // Yesterday up to this time of day: a fair comparison for a day still in progress.
    const yesterdaySoFar = { gte: p.yesterdayStart, lte: new Date(p.now.getTime() - DAY) };
    const weekSoFar = { gte: p.weekStart, lte: p.now };
    // Last week up to the same moment, so a Tuesday morning compares with last Tuesday morning.
    const lastWeekSoFar = { gte: p.prevWeekStart, lte: new Date(p.now.getTime() - 7 * DAY) };
    const trendFrom = new Date(p.todayStart.getTime() - 13 * DAY);
    const lastMonthSameSpan = { gte: p.prevMonthStart, lte: new Date(p.prevMonthStart.getTime() + (p.now.getTime() - p.monthStart.getTime())) };

    const [
      todayLeads, yesterdayLeads, weekLeads, lastWeekLeads, sourcesWeek, sourcesLastWeek, recent,
      callsYesterday, callsYesterdaySoFar, workedToday, workedYesterday, dueMonth, doneMonth,
      byStage, qualifiedYesterday, wonLastMonth, revenueLastMonth, revenueLastMonthFull,
    ] = await Promise.all([
      this.prisma.lead.count({ where: { createdAt: { gte: p.todayStart, lt: p.todayEnd } } }),
      this.prisma.lead.count({ where: { createdAt: sinceYesterday } }),
      this.prisma.lead.count({ where: { createdAt: weekSoFar } }),
      this.prisma.lead.count({ where: { createdAt: lastWeekSoFar } }),
      this.prisma.lead.groupBy({ by: ['source'], where: { createdAt: weekSoFar }, _count: { _all: true } }),
      this.prisma.lead.groupBy({ by: ['source'], where: { createdAt: lastWeekSoFar }, _count: { _all: true } }),
      this.prisma.lead.findMany({ where: { createdAt: { gte: trendFrom, lt: p.todayEnd } }, select: { createdAt: true } }),
      this.prisma.callLog.count({ where: { calledAt: sinceYesterday } }),
      this.prisma.callLog.count({ where: { calledAt: yesterdaySoFar } }),
      this.prisma.callLog.groupBy({ by: ['leadId'], where: { calledAt: { gte: p.todayStart } } }),
      this.prisma.callLog.groupBy({ by: ['leadId'], where: { calledAt: sinceYesterday } }),
      this.prisma.followUp.count({ where: { scheduledAt: { gte: p.monthStart, lt: p.now }, lead: { assignedToId: { not: null } } } }),
      this.prisma.followUp.count({ where: { scheduledAt: { gte: p.monthStart, lt: p.now }, completedAt: { not: null }, lead: { assignedToId: { not: null } } } }),
      this.prisma.lead.groupBy({ by: ['stageId'], where: { status: { in: ['NEW', 'CONTACTED', 'QUALIFIED', 'QUOTED'] } }, _count: { _all: true } }),
      this.prisma.lead.count({ where: { qualifiedAt: sinceYesterday } }),
      this.prisma.lead.count({ where: { status: 'WON', closedAt: lastMonthSameSpan } }),
      this.prisma.salesOrder.aggregate({
        where: { status: { not: SalesOrderStatus.CANCELLED }, orderDate: { gte: p.prevMonthStartDate, lte: p.prevMonthSameDayDate } },
        _sum: { totalAmount: true },
      }),
      this.prisma.salesOrder.aggregate({
        where: { status: { not: SalesOrderStatus.CANCELLED }, orderDate: { gte: p.prevMonthStartDate, lt: p.monthStartDate } },
        _sum: { totalAmount: true },
      }),
    ]);

    // Leads per business day for the last 14 days (oldest first), zero-filled.
    const days = Array.from({ length: 14 }, (_, i) => businessDate(new Date(p.todayStart.getTime() - (13 - i) * DAY + 12 * 3_600_000)));
    const perDay = new Map(days.map((d) => [d, 0]));
    for (const l of recent) {
      const d = businessDate(l.createdAt);
      if (perDay.has(d)) perDay.set(d, perDay.get(d)! + 1);
    }
    const count = (rows: { source: string; _count: { _all: number } }[], source: string) => rows.find((r) => r.source === source)?._count._all ?? 0;
    const sources = [...new Set([...sourcesWeek, ...sourcesLastWeek].map((r) => r.source))]
      .map((source) => ({ source, thisWeek: count(sourcesWeek, source), lastWeek: count(sourcesLastWeek, source) }))
      .sort((a, b) => b.thisWeek - a.thisWeek || b.lastWeek - a.lastWeek);
    const stageList = await this.stages.all();
    const inStage = (id: string) => byStage.find((g) => g.stageId === id)?._count._all ?? 0;
    // Open stages (New + middle) in admin order; a switched-off stage shows only while it has leads.
    const openStages = stageList
      .filter((st) => (st.kind === 'ENTRY' || st.kind === 'MIDDLE') && (st.isActive || inStage(st.id) > 0))
      .map((st) => ({ id: st.id, key: st.key, name: st.name, phase: st.phase, isActive: st.isActive, isHandover: st.isHandover, leads: inStage(st.id) }));

    return {
      leadFlow: {
        today: todayLeads,
        yesterday: yesterdayLeads,
        thisWeek: weekLeads,
        lastWeekSameTime: lastWeekLeads,
        bySource: sources,
        daily: days.map((date) => ({ date, leads: perDay.get(date) ?? 0 })),
      },
      activity: {
        callsToday: already.callsToday,
        callsYesterday,
        callsYesterdaySoFar,
        leadsWorkedToday: workedToday.length,
        leadsWorkedYesterday: workedYesterday.length,
        followUpsDueMonth: dueMonth,
        followUpsDoneMonth: doneMonth,
        followUpCompliance: dueMonth ? doneMonth / dueMonth : null,
      },
      pipeline: {
        active: byStage.reduce((n, g) => n + g._count._all, 0),
        stages: openStages,
        qualifiedYesterday,
        // All open leads per construction stage, beside the lead-status funnel.
        construction: await this.constructionBreakdown({}),
      },
      revenue: {
        monthToDate: already.revenueMonth.toFixed(2),
        lastMonthSameDays: money(revenueLastMonth._sum.totalAmount),
        lastMonthTotal: money(revenueLastMonthFull._sum.totalAmount),
        wonMonthToDate: already.wonMonth,
        wonLastMonthSameDays: wonLastMonth,
      },
    };
  }

  /** Who is slipping, worst first: the manager's daily reminder list. */
  private accountabilityFlags(
    telecallers: { id: string; fullName: string; notCalled: number; oldestNotCalledAt: Date | null; overdueCallbacks: number }[],
    sales: { id: string; fullName: string; followUpsOverdue: number; noNextStep: number }[],
    now: Date,
  ) {
    type Flag = { severity: 'high' | 'medium'; personId: string; person: string; role: 'Telecaller' | 'Sales'; message: string; count: number; href: string };
    const flags: Flag[] = [];
    const hours = (d: Date) => Math.floor((now.getTime() - d.getTime()) / 3_600_000);
    for (const t of telecallers) {
      if (t.notCalled > 0) {
        const age = t.oldestNotCalledAt ? hours(t.oldestNotCalledAt) : 0;
        flags.push({
          severity: age >= 4 ? 'high' : 'medium',
          personId: t.id,
          person: t.fullName,
          role: 'Telecaller',
          count: t.notCalled,
          message: `${t.notCalled} new lead${t.notCalled === 1 ? '' : 's'} not called yet${age >= 1 ? ` (oldest waiting ${age >= 24 ? `${Math.floor(age / 24)}d` : `${age}h`})` : ''}`,
          href: `/leads?assignedToId=${t.id}&status=NEW`,
        });
      }
      if (t.overdueCallbacks > 0) {
        flags.push({
          severity: t.overdueCallbacks >= 3 ? 'high' : 'medium',
          personId: t.id,
          person: t.fullName,
          role: 'Telecaller',
          count: t.overdueCallbacks,
          message: `${t.overdueCallbacks} callback${t.overdueCallbacks === 1 ? '' : 's'} overdue`,
          href: `/leads?assignedToId=${t.id}`,
        });
      }
    }
    for (const s of sales) {
      if (s.followUpsOverdue > 0) {
        flags.push({
          severity: 'high',
          personId: s.id,
          person: s.fullName,
          role: 'Sales',
          count: s.followUpsOverdue,
          message: `${s.followUpsOverdue} follow-up${s.followUpsOverdue === 1 ? '' : 's'} overdue`,
          href: `/leads?assignedToId=${s.id}`,
        });
      }
      if (s.noNextStep > 0) {
        flags.push({
          severity: 'medium',
          personId: s.id,
          person: s.fullName,
          role: 'Sales',
          count: s.noNextStep,
          message: `${s.noNextStep} open lead${s.noNextStep === 1 ? '' : 's'} with no follow-up planned`,
          href: `/leads?assignedToId=${s.id}`,
        });
      }
    }
    return flags.sort((a, b) => (a.severity === b.severity ? b.count - a.count : a.severity === 'high' ? -1 : 1));
  }

  /** Order value (not cancelled) credited to a salesperson since a date, as a money string. */
  private async revenueSince(fromDate: Date, salespersonId: string) {
    const sum = await this.prisma.salesOrder.aggregate({
      where: { salespersonId, status: { not: SalesOrderStatus.CANCELLED }, orderDate: { gte: fromDate } },
      _sum: { totalAmount: true },
    });
    return money(sum._sum.totalAmount);
  }

  private withNextFollowUp = <T extends { followUps: { id: string; scheduledAt: Date; note: string | null }[] }>({ followUps, ...lead }: T) => ({
    ...lead,
    nextFollowUp: followUps[0] ?? null,
  });
}
