import { Injectable } from '@nestjs/common';
import { AccessControlService } from '../access-control/access-control.service.js';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS } from '../access-control/permission-catalog.js';
import { leadLabel } from '../crm/lead-label.js';
import { remarksOf } from '../crm/lead-remarks.js';
import { leadScope } from '../crm/lead-scope.js';
import { operationsEnabled } from '../features/features.js';
import { LeadSource, Prisma, SalesOrderStatus } from '../generated/prisma/client.js';
import { businessDayRange } from '../intake/lead-assignment.service.js';
import { NOT_KNOWN } from '../pipeline/construction-stages.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OPEN_STATUSES } from '../workflow/lead-actions.service.js';
import * as A from './assistant-answers.js';
import { defaultPeriod, type ParsedPeriod } from './assistant-dates.js';
import { parseQuestion, type Intent, type ParsedQuestion, type Person } from './assistant-intents.js';
import { hasTamil, tamilSingular, wordMatchesName, type AssistantLang } from './assistant-text.js';

/** How many rows a list answer shows on screen (the count is always the full number). */
const LIST_LIMIT = 50;
/** How long a skipped after-call update counts as "not updated" (same as the dashboards). */
const NOT_UPDATED_DAYS = 7;

/** Intents whose usual period is this month (the rest default to today, or have no period). */
const MONTHLY: Intent[] = ['won', 'sales_summary'];
const NO_PERIOD: Intent[] = ['followups_overdue', 'not_called', 'calls_not_updated', 'leads_by_status', 'leads_by_construction', 'lead_lookup'];

const SOURCE_WORDS: Record<LeadSource, string> = {
  META: 'Meta (Facebook)',
  MANUAL: 'Manual',
  WEBSITE: 'Website',
  REFERRAL: 'Referral',
  OTHER: 'Other',
  API: 'API',
  WHATSAPP: 'WhatsApp',
};

export interface AssistantReply extends A.Answer {
  lang: AssistantLang;
  intent: Intent | null;
  answered: boolean;
  question: string;
  period: { from: string; to: string; label: string } | null;
}

/** Who the answer is about, and the filters that follow from it. */
interface Target {
  who: A.Subject;
  /** The person's id (self or named), null for the whole team. */
  id: string | null;
  role: string | null;
}

/**
 * The "Precon" assistant's question engine. Read-only: every intent runs a fixed query
 * written here, scoped to what the asker may see (their own numbers and leads, or
 * everything for an admin). The question text is only ever matched against word lists;
 * it never becomes part of a query except as a bound search value for a lead's name/phone.
 */
@Injectable()
export class AssistantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessControlService,
  ) {}

  /** leads.read_all = sees every lead and every person (admin); everyone else sees their own. */
  private isAdmin = (user: AuthenticatedUser) => user.permissions.includes(PERMISSIONS.LEADS_READ_ALL);

  private team(): Promise<Person[]> {
    return this.prisma.user.findMany({ where: { isActive: true }, orderBy: { fullName: 'asc' }, select: { id: true, fullName: true, role: { select: { key: true } } } });
  }

  examples(user: AuthenticatedUser, lang: AssistantLang) {
    return { lang, examples: A.examples(lang, this.isAdmin(user)) };
  }

  async ask(user: AuthenticatedUser, text: string, chosen: AssistantLang, now: Date = new Date()): Promise<AssistantReply> {
    const q = parseQuestion(text, chosen, await this.team(), now);
    const admin = this.isAdmin(user);
    const period = q.intent && !NO_PERIOD.includes(q.intent) ? (q.period ?? defaultPeriod(q.intent && MONTHLY.includes(q.intent) ? 'this_month' : 'today', now)) : null;
    const reply = (answer: A.Answer, answered = true): AssistantReply => ({
      ...answer,
      ...(q.lang === 'ta' ? { text: tamilSingular(answer.text), speech: tamilSingular(answer.speech) } : {}),
      lang: q.lang,
      intent: answered ? q.intent : null,
      answered,
      question: q.text,
      period: period ? { from: period.from, to: period.to, label: period.label[q.lang] } : null,
    });

    if (!q.intent) return reply(await this.unknown(user, q, admin), false);
    if (q.intent === 'lead_lookup') {
      const answer = await this.lookup(user, q);
      return answer ? reply(answer) : reply(await this.unknown(user, q, admin), false);
    }
    if (q.ambiguous) return reply(A.whichPerson(q.lang, q.ambiguous.word, q.ambiguous.people.map((p) => p.fullName)));

    // Whose numbers: a named person (admins only), the asker, or (admins) the whole team.
    const named = q.people[0];
    let target: Target;
    if (named && named.id !== user.id) {
      if (!admin) return reply(A.onlyYourOwn(q.lang));
      target = { who: { kind: 'person', name: named.fullName }, id: named.id, role: named.role.key };
    } else if (named || q.self || !admin) {
      if (!admin && q.team && !q.self) return reply(A.onlyYourOwn(q.lang));
      target = { who: { kind: 'self' }, id: user.id, role: user.role.key };
    } else {
      target = { who: { kind: 'team' }, id: null, role: null };
    }
    if (q.intent === 'top' && !admin) return reply(A.onlyYourOwn(q.lang));

    const p = period!;
    switch (q.intent) {
      case 'leads_created':
        return reply(await this.leadsCreated(user, q, target, p));
      case 'leads_by_status':
        return reply(await this.leadsByStatus(user, q.lang, target));
      case 'leads_by_construction':
        return reply(await this.leadsByConstruction(user, q.lang, target));
      case 'followups_due':
        return reply(await this.followUps(q.lang, target, { kind: 'due', period: p }, now));
      case 'followups_overdue':
        return reply(await this.followUps(q.lang, target, { kind: 'overdue' }, now));
      case 'calls':
        return reply(await this.calls(q.lang, target, p, q.metric ?? 'calls'));
      case 'handed_over':
        return reply(await this.handedOver(q.lang, target, p));
      case 'sales_summary':
        return reply(await this.salesSummary(q.lang, target, p, now));
      case 'site_visits':
        return reply(await this.siteVisits(q.lang, target, p));
      case 'won':
        return reply(await this.won(user, q.lang, target, p));
      case 'not_called':
        return reply(await this.notCalled(q.lang, target));
      case 'calls_not_updated':
        return reply(await this.notUpdated(q.lang, target));
      case 'top':
        return reply(await this.top(q.lang, p, q.top ?? ['calls', 'won']));
    }
  }

  /** Unanswered: say so, offer examples, and keep the question for the admin's review list. */
  private async unknown(user: AuthenticatedUser, q: ParsedQuestion, admin: boolean): Promise<A.Answer> {
    await this.prisma.assistantQuestion.create({
      data: { userId: user.id, roleKey: user.role.key, language: q.lang, text: q.text.slice(0, 500) },
    });
    return A.cantAnswer(q.lang, A.examples(q.lang, admin));
  }

  // --- Filters ---------------------------------------------------------------------------------

  private range(p: ParsedPeriod) {
    return { gte: businessDayRange(p.from).start, lt: businessDayRange(p.to).end };
  }

  private dates(p: ParsedPeriod) {
    return { gte: new Date(`${p.from}T00:00:00Z`), lte: new Date(`${p.to}T00:00:00Z`) };
  }

  /** "Their leads": the asker's own scope, a person's assigned or worked leads, or every lead. */
  private leadsOf(user: AuthenticatedUser, t: Target): Prisma.LeadWhereInput {
    if (t.who.kind === 'team') return {};
    if (t.who.kind === 'self' && !this.isAdmin(user)) return leadScope(user);
    return { OR: [{ assignedToId: t.id! }, { telecallerId: t.id! }] };
  }

  private async names(ids: (string | null)[]) {
    const users = await this.prisma.user.findMany({ where: { id: { in: ids.filter((i): i is string => !!i) } }, select: { id: true, fullName: true } });
    return new Map(users.map((u) => [u.id, u.fullName]));
  }

  // --- Intents -----------------------------------------------------------------------------------

  private async leadsCreated(user: AuthenticatedUser, q: ParsedQuestion, t: Target, p: ParsedPeriod) {
    const where: Prisma.LeadWhereInput = { AND: [this.leadsOf(user, t), { createdAt: this.range(p) }] };
    const total = await this.prisma.lead.count({ where });
    if (q.breakdown === 'source') {
      const rows = await this.prisma.lead.groupBy({ by: ['source'], where, _count: { _all: true } });
      const split = rows.map((r) => ({ label: SOURCE_WORDS[r.source], count: r._count._all })).sort((a, b) => b.count - a.count);
      return A.leadsCreated(q.lang, t.who, p, total, { kind: 'source', rows: split });
    }
    if (q.breakdown === 'telecaller' && t.who.kind === 'team') {
      const rows = await this.prisma.lead.groupBy({ by: ['telecallerId'], where, _count: { _all: true } });
      const names = await this.names(rows.map((r) => r.telecallerId));
      const none = q.lang === 'ta' ? 'டெலிகாலர் இல்லை' : 'No telecaller';
      const split = rows.map((r) => ({ label: r.telecallerId ? (names.get(r.telecallerId) ?? '?') : none, count: r._count._all })).sort((a, b) => b.count - a.count);
      return A.leadsCreated(q.lang, t.who, p, total, { kind: 'telecaller', rows: split });
    }
    return A.leadsCreated(q.lang, t.who, p, total);
  }

  private async leadsByStatus(user: AuthenticatedUser, lang: AssistantLang, t: Target) {
    const where = this.leadsOf(user, t);
    const [rows, stages] = await Promise.all([
      this.prisma.lead.groupBy({ by: ['stageId'], where, _count: { _all: true } }),
      this.prisma.pipelineStage.findMany({ orderBy: { position: 'asc' }, select: { id: true, name: true } }),
    ]);
    const count = (id: string | null) => rows.find((r) => r.stageId === id)?._count._all ?? 0;
    const split = stages.map((s) => ({ label: s.name, count: count(s.id) })).filter((r) => r.count > 0);
    const total = rows.reduce((sum, r) => sum + r._count._all, 0);
    return A.leadsByLabel(lang, t.who, 'status', total, split);
  }

  private async leadsByConstruction(user: AuthenticatedUser, lang: AssistantLang, t: Target) {
    const where: Prisma.LeadWhereInput = { AND: [this.leadsOf(user, t), { status: { in: OPEN_STATUSES } }] };
    const [rows, stages] = await Promise.all([
      this.prisma.lead.groupBy({ by: ['constructionStageId'], where, orderBy: { constructionStageId: 'asc' }, _count: { _all: true } }),
      this.prisma.constructionStage.findMany({ orderBy: { position: 'asc' }, select: { id: true, name: true } }),
    ]);
    const count = (id: string | null) => (rows.find((r) => r.constructionStageId === id)?._count as { _all: number } | undefined)?._all ?? 0;
    const split = [{ label: lang === 'ta' ? 'தெரியவில்லை' : NOT_KNOWN, count: count(null) }, ...stages.map((s) => ({ label: s.name, count: count(s.id) }))].filter((r) => r.count > 0);
    return A.leadsByLabel(lang, t.who, 'construction', split.reduce((sum, r) => sum + r.count, 0), split);
  }

  /** Pending follow-ups on the leads a person is responsible for (assigned to them). */
  private async followUps(lang: AssistantLang, t: Target, mode: { kind: 'due'; period: ParsedPeriod } | { kind: 'overdue' }, now: Date) {
    const where: Prisma.FollowUpWhereInput = {
      completedAt: null,
      scheduledAt: mode.kind === 'overdue' ? { lt: now } : this.range(mode.period),
      ...(t.id ? { lead: { assignedToId: t.id } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.followUp.count({ where }),
      this.prisma.followUp.findMany({
        where,
        orderBy: { scheduledAt: 'asc' },
        take: LIST_LIMIT,
        select: { scheduledAt: true, lead: { select: { id: true, name: true, phone: true, assignedTo: { select: { fullName: true } } } } },
      }),
    ]);
    return A.followUps(lang, t.who, mode, total, rows.map((r) => ({ leadId: r.lead.id, lead: leadLabel(r.lead), at: r.scheduledAt, owner: r.lead.assignedTo?.fullName ?? null })));
  }

  /** Calls logged with an outcome, plus the phone's own record (connected, talk-time) when call tracking is on. */
  private async calls(lang: AssistantLang, t: Target, p: ParsedPeriod, metric: 'calls' | 'connected' | 'talk') {
    const range = this.range(p);
    const [logged, phone] = await Promise.all([
      this.prisma.callLog.groupBy({ by: ['callerId'], where: { calledAt: range, ...(t.id ? { callerId: t.id } : {}) }, _count: { _all: true } }),
      this.prisma.$queryRaw<{ user_id: string; calls: number; connected: number; talk: number }[]>`
        SELECT user_id::text AS user_id, count(*)::int AS calls,
               count(*) FILTER (WHERE duration_seconds > 0)::int AS connected,
               coalesce(sum(duration_seconds), 0)::int AS talk
        FROM device_calls
        WHERE started_at >= ${range.gte} AND started_at < ${range.lt}
          ${t.id ? Prisma.sql`AND user_id = ${t.id}::uuid` : Prisma.empty}
        GROUP BY user_id`,
    ]);
    const ids = [...new Set([...logged.map((r) => r.callerId), ...phone.map((r) => r.user_id)])];
    const per = ids.map((id) => {
      const l = logged.find((r) => r.callerId === id)?._count._all ?? 0;
      const d = phone.find((r) => r.user_id === id);
      return { id, logged: l, phoneCalls: d?.calls ?? 0, connected: d?.connected ?? 0, talkSeconds: d?.talk ?? 0 };
    });
    const sum = (k: 'logged' | 'phoneCalls' | 'connected' | 'talkSeconds') => per.reduce((s, r) => s + r[k], 0);
    const stats = { logged: sum('logged'), phoneCalls: sum('phoneCalls'), connected: sum('connected'), talkSeconds: sum('talkSeconds') };
    if (t.who.kind !== 'team') return A.calls(lang, t.who, p, metric, stats);
    const names = await this.names(ids);
    const byPerson = per
      .map((r) => ({ ...r, name: names.get(r.id) ?? '?' }))
      .sort((a, b) => (metric === 'calls' ? b.logged - a.logged : 0) || b.talkSeconds - a.talkSeconds || b.logged - a.logged);
    return A.calls(lang, t.who, p, metric, stats, byPerson);
  }

  /** Telecallers hand leads over (qualifiedBy); salespeople receive them (assignedTo). */
  private async handedOver(lang: AssistantLang, t: Target, p: ParsedPeriod) {
    const range = this.range(p);
    if (t.who.kind !== 'team') {
      const receives = t.role === 'sales';
      const total = await this.prisma.lead.count({ where: { qualifiedAt: range, ...(receives ? { assignedToId: t.id! } : { qualifiedById: t.id! }) } });
      return A.handedOver(lang, { ...t.who, as: receives ? 'sales' : 'telecaller' }, p, total);
    }
    const rows = await this.prisma.lead.groupBy({ by: ['assignedToId'], where: { qualifiedAt: range }, _count: { _all: true } });
    const names = await this.names(rows.map((r) => r.assignedToId));
    const split = rows.map((r) => ({ label: r.assignedToId ? (names.get(r.assignedToId) ?? '?') : '?', count: r._count._all })).sort((a, b) => b.count - a.count);
    return A.handedOver(lang, t.who, p, split.reduce((s, r) => s + r.count, 0), split);
  }

  /** Per salesperson: open leads now, won and lost in the period, overdue follow-ups now. */
  private async salesSummary(lang: AssistantLang, t: Target, p: ParsedPeriod, now: Date) {
    const people =
      t.who.kind === 'team'
        ? await this.access.activeUsersWithAnyTag([PERMISSIONS.LEADS_RECEIVE_QUALIFIED])
        : [{ id: t.id!, fullName: t.who.kind === 'person' ? t.who.name : '' }];
    const range = this.range(p);
    const rows = await Promise.all(
      people.map(async (s) => {
        const [open, wonN, lostN, overdue] = await Promise.all([
          this.prisma.lead.count({ where: { assignedToId: s.id, status: { in: OPEN_STATUSES } } }),
          this.prisma.lead.count({ where: { assignedToId: s.id, status: 'WON', closedAt: range } }),
          this.prisma.lead.count({ where: { assignedToId: s.id, status: 'LOST', closedAt: range } }),
          this.prisma.followUp.count({ where: { completedAt: null, scheduledAt: { lt: now }, lead: { assignedToId: s.id } } }),
        ]);
        return { name: s.fullName, open, won: wonN, lost: lostN, overdue };
      }),
    );
    rows.sort((a, b) => b.won - a.won || b.open - a.open);
    return A.salesSummary(lang, t.who, p, rows);
  }

  private async siteVisits(lang: AssistantLang, t: Target, p: ParsedPeriod) {
    const where: Prisma.SiteVisitWhereInput = { visitDate: this.dates(p), ...(t.id ? { personId: t.id } : {}) };
    if (t.who.kind !== 'team') return A.siteVisits(lang, t.who, p, await this.prisma.siteVisit.count({ where }));
    const rows = await this.prisma.siteVisit.groupBy({ by: ['personId'], where, _count: { _all: true } });
    const names = await this.names(rows.map((r) => r.personId));
    const split = rows.map((r) => ({ label: names.get(r.personId) ?? '?', count: r._count._all })).sort((a, b) => b.count - a.count);
    return A.siteVisits(lang, t.who, p, split.reduce((s, r) => s + r.count, 0), split);
  }

  /** Won leads closed in the period; revenue (order value) only while the operations modules are on. */
  private async won(user: AuthenticatedUser, lang: AssistantLang, t: Target, p: ParsedPeriod) {
    const where: Prisma.LeadWhereInput = { AND: [this.leadsOf(user, t), { status: 'WON', closedAt: this.range(p) }] };
    // Revenue is credited to the salesperson on the order: the team's total, or a salesperson's own.
    const revenueFor = t.who.kind === 'team' ? 'all' : t.role === 'sales' || (t.who.kind === 'self' && user.permissions.includes(PERMISSIONS.SALES_READ) && !user.permissions.includes(PERMISSIONS.LEADS_AUTO_ASSIGN)) ? t.id : null;
    const [total, rows, revenue] = await Promise.all([
      this.prisma.lead.count({ where }),
      this.prisma.lead.findMany({
        where,
        orderBy: { closedAt: 'desc' },
        take: LIST_LIMIT,
        select: { id: true, name: true, phone: true, closedAt: true, assignedTo: { select: { fullName: true } } },
      }),
      operationsEnabled() && revenueFor
        ? this.prisma.salesOrder.aggregate({
            where: { status: { not: SalesOrderStatus.CANCELLED }, orderDate: this.dates(p), ...(revenueFor === 'all' ? {} : { salespersonId: revenueFor }) },
            _sum: { totalAmount: true },
          })
        : Promise.resolve(null),
    ]);
    return A.won(
      lang,
      t.who,
      p,
      total,
      revenue ? Number(revenue._sum.totalAmount ?? 0) : null,
      rows.map((r) => ({ leadId: r.id, lead: leadLabel(r), at: r.closedAt!, owner: r.assignedTo?.fullName ?? null })),
    );
  }

  /** New leads with no call logged yet (the worklist's "not called"), oldest first. */
  private async notCalled(lang: AssistantLang, t: Target) {
    const where: Prisma.LeadWhereInput = { status: 'NEW', calls: { none: {} }, assignedToId: t.id ?? { not: null } };
    const [total, rows] = await Promise.all([
      this.prisma.lead.count({ where }),
      this.prisma.lead.findMany({ where, orderBy: { createdAt: 'asc' }, take: LIST_LIMIT, select: { id: true, name: true, phone: true, createdAt: true, assignedTo: { select: { fullName: true } } } }),
    ]);
    return A.notCalled(lang, t.who, total, rows.map((r) => ({ leadId: r.id, lead: leadLabel(r), at: r.createdAt, owner: r.assignedTo?.fullName ?? null })));
  }

  /**
   * Calls not updated: on an open lead assigned to them, the person tapped Call (in the last
   * week) and saved no outcome after it. The same rule as the worklist's marker.
   */
  private async notUpdated(lang: AssistantLang, t: Target) {
    const rows = await this.prisma.$queryRaw<{ user_id: string; lead_id: string; at: Date }[]>`
      SELECT a.user_id::text AS user_id, a.lead_id::text AS lead_id, a.at
      FROM (
        SELECT la.user_id, la.lead_id, max(la.created_at) AS at
        FROM lead_activities la
        JOIN leads l ON l.id = la.lead_id
        WHERE la.type = 'CALL_ATTEMPT'
          AND la.created_at > now() - make_interval(days => ${NOT_UPDATED_DAYS})
          AND l.assigned_to_id = la.user_id
          AND l.status IN ('NEW', 'CONTACTED', 'QUALIFIED', 'QUOTED')
          ${t.id ? Prisma.sql`AND la.user_id = ${t.id}::uuid` : Prisma.empty}
        GROUP BY la.user_id, la.lead_id
      ) a
      WHERE NOT EXISTS (
        SELECT 1 FROM call_logs c
        WHERE c.lead_id = a.lead_id AND c.caller_id = a.user_id
          AND (c.called_at >= a.at OR c.placed_at >= a.at - interval '2 minutes')
      )
      ORDER BY a.at DESC`;
    const shown = rows.slice(0, LIST_LIMIT);
    const [leads, names] = await Promise.all([
      this.prisma.lead.findMany({ where: { id: { in: shown.map((r) => r.lead_id) } }, select: { id: true, name: true, phone: true } }),
      this.names(shown.map((r) => r.user_id)),
    ]);
    const byId = new Map(leads.map((l) => [l.id, l]));
    return A.notUpdated(
      lang,
      t.who,
      rows.length,
      shown.filter((r) => byId.has(r.lead_id)).map((r) => ({ leadId: r.lead_id, lead: leadLabel(byId.get(r.lead_id)!), at: r.at, owner: names.get(r.user_id) ?? null })),
    );
  }

  /** Who is top: most calls logged, and most leads won, in the period (admins only). */
  private async top(lang: AssistantLang, p: ParsedPeriod, what: ('calls' | 'won')[]) {
    const range = this.range(p);
    const board: { kind: 'calls' | 'won'; rows: A.Split[] }[] = [];
    for (const kind of what) {
      const rows =
        kind === 'calls'
          ? (await this.prisma.callLog.groupBy({ by: ['callerId'], where: { calledAt: range }, _count: { _all: true } })).map((r) => ({ id: r.callerId, count: r._count._all }))
          : (await this.prisma.lead.groupBy({ by: ['assignedToId'], where: { status: 'WON', closedAt: range, assignedToId: { not: null } }, _count: { _all: true } })).map((r) => ({
              id: r.assignedToId!,
              count: r._count._all,
            }));
      const names = await this.names(rows.map((r) => r.id));
      board.push({ kind, rows: rows.map((r) => ({ label: names.get(r.id) ?? '?', count: r.count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)) });
    }
    return A.top(lang, p, board);
  }

  /**
   * One lead by phone or name, among the leads the asker may see. Names heard in Tamil are
   * compared by sound with the stored English spelling. Null = a guess that found nothing.
   */
  private async lookup(user: AuthenticatedUser, q: ParsedQuestion): Promise<A.Answer | null> {
    const scope = leadScope(user);
    const words = q.leadWords ?? [];
    const query = q.phone ?? words.join(' ');
    if (!q.phone && words.length === 0) return q.lookupGuess ? null : A.leadMatches(q.lang, query, 0, []);
    const select = { id: true, name: true, phone: true, city: true, stage: { select: { name: true } } } satisfies Prisma.LeadSelect;

    let found: { id: string; name: string | null; phone: string; city: string | null; stage: { name: string } | null }[];
    let total: number;
    if (q.phone) {
      const where: Prisma.LeadWhereInput = { AND: [scope, { phone: { contains: q.phone } }] };
      [total, found] = await Promise.all([this.prisma.lead.count({ where }), this.prisma.lead.findMany({ where, take: LIST_LIMIT, orderBy: { createdAt: 'desc' }, select })]);
    } else {
      const latin = words.filter((w) => !hasTamil(w));
      const where: Prisma.LeadWhereInput = { AND: [scope, ...latin.map((w) => ({ name: { contains: w, mode: 'insensitive' as const } }))] };
      [total, found] = latin.length === words.length ? await Promise.all([this.prisma.lead.count({ where }), this.prisma.lead.findMany({ where, take: LIST_LIMIT, orderBy: { createdAt: 'desc' }, select })]) : [0, []];
      if (total === 0) {
        // Tamil script, or a spelling the database doesn't contain: compare by sound.
        const candidates = await this.prisma.lead.findMany({ where: { AND: [scope, { name: { not: null } }] }, orderBy: { createdAt: 'desc' }, take: 20_000, select });
        const hits = candidates.filter((l) => {
          const parts = (l.name ?? '').split(/\s+/).filter(Boolean);
          return words.every((w) => parts.some((part) => wordMatchesName(w, part)));
        });
        total = hits.length;
        found = hits.slice(0, LIST_LIMIT);
      }
    }
    if (total === 0 && q.lookupGuess) return null;
    if (total !== 1) {
      return A.leadMatches(q.lang, query, total, found.map((l) => ({ id: l.id, name: leadLabel(l), phone: l.phone, city: l.city, status: l.stage?.name ?? '' })));
    }
    return A.leadDetails(q.lang, await this.leadFacts(found[0].id));
  }

  private async leadFacts(id: string): Promise<A.LeadFacts> {
    const lead = await this.prisma.lead.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        name: true,
        phone: true,
        city: true,
        status: true,
        stage: { select: { name: true } },
        constructionStage: { select: { name: true } },
        assignedTo: { select: { fullName: true } },
        sharedNotes: { orderBy: { createdAt: 'desc' }, take: 1, select: { body: true, createdAt: true, author: { select: { fullName: true } } } },
        calls: { where: { note: { not: null } }, orderBy: { calledAt: 'desc' }, take: 1, select: { note: true, outcome: true, calledAt: true, caller: { select: { fullName: true } } } },
        followUps: { where: { completedAt: null }, orderBy: { scheduledAt: 'asc' }, take: 1, select: { scheduledAt: true } },
      },
    });
    const remark = remarksOf({ notes: lead.sharedNotes, calls: lead.calls })[0] ?? null;
    return {
      id: lead.id,
      name: leadLabel(lead),
      phone: lead.phone,
      city: lead.city,
      status: lead.stage?.name ?? lead.status,
      construction: lead.constructionStage?.name ?? null,
      owner: lead.assignedTo?.fullName ?? null,
      lastRemark: remark ? { at: remark.at, author: remark.author, text: remark.text } : null,
      nextFollowUp: lead.followUps[0]?.scheduledAt ?? null,
    };
  }

  /** Admin review: the unanswered questions, newest first, and the most-asked ones. */
  async unanswered(limit = 200) {
    const [recent, repeated, total] = await Promise.all([
      this.prisma.assistantQuestion.findMany({
        orderBy: { createdAt: 'desc' },
        take: Math.min(Math.max(limit, 1), 500),
        select: { id: true, text: true, language: true, roleKey: true, createdAt: true, user: { select: { id: true, fullName: true } } },
      }),
      this.prisma.$queryRaw<{ text: string; times: number; last_at: Date }[]>`
        SELECT min(text) AS text, count(*)::int AS times, max(created_at) AS last_at
        FROM assistant_questions
        GROUP BY lower(regexp_replace(text, '[[:space:][:punct:]]+', ' ', 'g'))
        HAVING count(*) > 1
        ORDER BY times DESC, last_at DESC
        LIMIT 20`,
      this.prisma.assistantQuestion.count(),
    ]);
    return { total, recent, repeated: repeated.map((r) => ({ text: r.text, times: r.times, lastAt: r.last_at })) };
  }
}

