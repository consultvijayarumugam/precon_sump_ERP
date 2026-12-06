import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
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
import { describe, filterWords, parseQuestion, phrasingKey, type Intent, type LeadFilters, type ParsedQuestion, type Vocabulary } from './assistant-intents.js';
import { hasTamil, tamilSingular, wordMatchesName, type AssistantLang } from './assistant-text.js';

/** How many rows a list answer shows on screen (the count is always the full number). */
const LIST_LIMIT = 50;
/** How long a skipped after-call update counts as "not updated" (same as the dashboards). */
const NOT_UPDATED_DAYS = 7;

/** Intents whose usual period is this month (the rest default to today, or have no period). */
const MONTHLY: Intent[] = ['won', 'sales_summary'];
const NO_PERIOD: Intent[] = ['followups_overdue', 'not_called', 'calls_not_updated', 'leads_by_status', 'leads_by_construction', 'lead_lookup', 'leads'];

const SOURCE_WORDS: Record<LeadSource, string> = {
  META: 'Meta (Facebook)',
  MANUAL: 'Manual',
  WEBSITE: 'Website',
  REFERRAL: 'Referral',
  OTHER: 'Other',
  API: 'API',
  WHATSAPP: 'WhatsApp',
};

/** How long the live names (team, statuses, stages, cities) are reused before reading them again. */
const VOCAB_TTL_MS = 30_000;
/** At most this many leads are matched when filters narrow calls, follow-ups or visits to some leads. */
const FILTER_LEAD_CAP = 10_000;

export type ReplyKind = 'answer' | 'choices' | 'unknown' | 'greeting' | 'help' | 'thanks' | 'bye' | 'refusal' | 'which_person';

export interface AssistantReply extends A.Answer {
  lang: AssistantLang;
  intent: Intent | null;
  /**
   * True for a data answer. False for everything else (choices, help, unknown...): the rows
   * are then questions to ask by tapping them (this is how older apps show "Did you mean").
   */
  answered: boolean;
  kind: ReplyKind;
  question: string;
  /** What was understood, said back ("Site visits by Prasath today"). */
  understood: string | null;
  period: { from: string; to: string; label: string } | null;
}

/** Who the answer is about, and the filters that follow from it. */
interface Target {
  who: A.Subject;
  /** The person's id (self or named), null for the whole team. */
  id: string | null;
  role: string | null;
}

/** What is stored with an unanswered question: how the engine read it. */
interface Understood {
  decision: string;
  tokens: string[];
  choices: { intent: string; score: number; en: string }[];
}

/**
 * The "Precon" assistant's question engine. Read-only: every intent runs a fixed query
 * written here, scoped to what the asker may see (their own numbers and leads, or
 * everything for an admin). The question text is only ever matched against word lists and
 * live names; it never becomes part of a query except as bound values (ids, names, phone).
 */
@Injectable()
export class AssistantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessControlService,
  ) {}

  private vocabCache: { at: number; vocab: Vocabulary } | null = null;

  /** leads.read_all = sees every lead and every person (admin); everyone else sees their own. */
  private isAdmin = (user: AuthenticatedUser) => user.permissions.includes(PERMISSIONS.LEADS_READ_ALL);

  private roleKind(user: AuthenticatedUser): A.RoleKind {
    if (this.isAdmin(user)) return 'admin';
    return user.role.key === 'sales' || user.permissions.includes(PERMISSIONS.LEADS_RECEIVE_QUALIFIED) ? 'sales' : 'telecaller';
  }

  /** The live names the engine matches against. */
  async vocabulary(): Promise<Vocabulary> {
    if (this.vocabCache && Date.now() - this.vocabCache.at < VOCAB_TTL_MS) return this.vocabCache.vocab;
    const [team, stages, construction, cities] = await Promise.all([
      this.prisma.user.findMany({ where: { isActive: true }, orderBy: { fullName: 'asc' }, select: { id: true, fullName: true, role: { select: { key: true } } } }),
      this.prisma.pipelineStage.findMany({ where: { isActive: true }, orderBy: { position: 'asc' }, select: { id: true, name: true, phase: true } }),
      this.prisma.constructionStage.findMany({ orderBy: { position: 'asc' }, select: { id: true, name: true } }),
      this.prisma.lead.groupBy({ by: ['city'], where: { city: { not: null } }, _count: { _all: true }, orderBy: { _count: { city: 'desc' } }, take: 500 }),
    ]);
    const vocab: Vocabulary = {
      team,
      stages: stages.map((st) => ({ id: st.id, name: st.name, phase: st.phase })),
      construction,
      cities: cities.map((c) => c.city!.trim()).filter(Boolean),
    };
    this.vocabCache = { at: Date.now(), vocab };
    return vocab;
  }

  examples(user: AuthenticatedUser, lang: AssistantLang) {
    return { lang, examples: A.examples(lang, this.roleKind(user)) };
  }

  /** A phrasing an admin taught ("this question means ..."): same words in any order. */
  private async taught(text: string): Promise<string | null> {
    const row = await this.prisma.assistantQuestion.findFirst({
      where: { key: phrasingKey(text), meaning: { not: null } },
      orderBy: { meaningSetAt: 'desc' },
      select: { meaning: true },
    });
    return row?.meaning ?? null;
  }

  async ask(user: AuthenticatedUser, text: string, chosen: AssistantLang, now: Date = new Date()): Promise<AssistantReply> {
    const vocab = await this.vocabulary();
    let q = parseQuestion(text, chosen, vocab, now);
    const meaning = await this.taught(text);
    if (meaning) q = { ...parseQuestion(meaning, q.lang, vocab, now), text: q.text, lang: q.lang };
    const admin = this.isAdmin(user);
    const role = this.roleKind(user);
    const lang = q.lang;

    const periodOf = (intent: Intent): ParsedPeriod | null => {
      if (intent === 'leads') return q.period ?? (q.tokens.includes('created') ? defaultPeriod('today', now) : null);
      if (NO_PERIOD.includes(intent)) return null;
      return q.period ?? defaultPeriod(MONTHLY.includes(intent) ? 'this_month' : 'today', now);
    };
    const reply = (answer: A.Answer, kind: ReplyKind, understood: string | null = null, intent: Intent | null = null): AssistantReply => {
      const period = intent ? periodOf(intent) : null;
      return {
        ...answer,
        ...(lang === 'ta' ? { text: tamilSingular(answer.text), speech: tamilSingular(answer.speech) } : {}),
        lang,
        intent,
        answered: kind === 'answer',
        kind,
        question: q.text,
        understood,
        period: period ? { from: period.from, to: period.to, label: period.label[lang] } : null,
      };
    };
    const firstName = user.fullName.split(/\s+/)[0];
    const refusal = () => reply(A.onlyYourOwn(lang), 'refusal');

    switch (q.decision) {
      case 'greeting':
        return reply(A.greeting(lang, firstName, A.examples(lang, role)), 'greeting');
      case 'help':
        return reply(A.help(lang, A.helpExamples(lang, role)), 'help');
      case 'thanks':
        return reply(A.thanks(lang), 'thanks');
      case 'bye':
        return reply(A.bye(lang), 'bye');
      case 'unknown':
        return reply(await this.unknown(user, q, role), 'unknown');
    }

    // About someone else: admins only, whatever the meaning.
    const named = q.people[0];
    if (!admin && ((named && named.id !== user.id) || q.ambiguous?.people.every((p) => p.id !== user.id))) return refusal();

    if (q.decision === 'choices') {
      const usable = q.candidates.filter((c) => admin || c.intent !== 'top');
      if (usable.length === 0) return refusal();
      await this.log(user, q, 'choices');
      return reply(A.didYouMean(lang, usable.map((c) => describe(q, c, lang))), 'choices');
    }

    const best = q.candidates[0];
    if (q.ambiguous && best.intent !== 'lead_lookup') {
      const choices = q.ambiguous.people.map((p) => ({ name: p.fullName, ask: describe(q, best, lang, p) }));
      return reply(A.whichPerson(lang, q.ambiguous.word, choices), 'which_person');
    }
    if (best.intent === 'lead_lookup') {
      const answer = await this.lookup(user, q);
      if (answer) return reply(answer, 'answer', null, 'lead_lookup');
      // Not a lead's name after all: the next closest meanings, or unknown.
      const others = q.candidates.filter((c) => !c.guess && c.intent !== 'lead_lookup' && (admin || c.intent !== 'top'));
      if (others.length) {
        await this.log(user, q, 'choices');
        return reply(A.didYouMean(lang, others.map((c) => describe(q, c, lang))), 'choices');
      }
      return reply(await this.unknown(user, q, role), 'unknown');
    }

    // Whose numbers: a named person (admins only), the asker, or (admins) the whole team.
    let target: Target;
    if (named && named.id !== user.id) {
      target = { who: { kind: 'person', name: named.fullName }, id: named.id, role: named.role.key };
    } else if (named || q.self || !admin) {
      if (!admin && q.team && !q.self) return refusal();
      target = { who: { kind: 'self' }, id: user.id, role: user.role.key };
    } else {
      target = { who: { kind: 'team' }, id: null, role: null };
    }
    if (best.intent === 'top' && !admin) return refusal();

    const intent = best.intent;
    const p = periodOf(intent);
    const understood = describe(q, best, lang);
    const answer = await this.answer(user, q, intent, target, p, now);
    return reply(answer, 'answer', understood, intent);
  }

  private async answer(user: AuthenticatedUser, q: ParsedQuestion, intent: Intent, t: Target, p: ParsedPeriod | null, now: Date): Promise<A.Answer> {
    const lang = q.lang;
    const filtered = this.hasFilters(q.filters) && !['leads', 'leads_created'].includes(intent);
    const ids = filtered ? await this.filteredLeadIds(user, q.filters) : null;
    const note = (a: A.Answer) => (filtered ? A.onlyFiltered(a, lang, filterWords(q.filters, lang)) : a);
    switch (intent) {
      case 'leads_created':
      case 'leads':
        return this.leads(user, q, t, p);
      case 'leads_by_status':
        return note(await this.leadsByStatus(user, lang, t, ids));
      case 'leads_by_construction':
        return note(await this.leadsByConstruction(user, lang, t, ids));
      case 'followups_due':
        return note(await this.followUps(lang, t, { kind: 'due', period: p! }, now, ids));
      case 'followups_overdue':
        return note(await this.followUps(lang, t, { kind: 'overdue' }, now, ids));
      case 'calls':
        return note(await this.calls(lang, t, p!, q.metric ?? 'calls', ids));
      case 'handed_over':
        return note(await this.handedOver(lang, t, p!, ids));
      case 'sales_summary':
        return this.salesSummary(lang, t, p!, now);
      case 'site_visits':
        return note(await this.siteVisits(lang, t, p!, ids, q.list || t.who.kind !== 'team'));
      case 'won':
        return note(await this.won(user, lang, t, p!, ids));
      case 'not_called':
        return note(await this.notCalled(lang, t, ids));
      case 'calls_not_updated':
        return note(await this.notUpdated(lang, t, ids));
      case 'top':
        return this.top(lang, p!, q.top ?? ['calls', 'won']);
      case 'lead_lookup':
        return (await this.lookup(user, q)) ?? A.leadMatches(lang, '', 0, []);
    }
  }

  private async log(user: AuthenticatedUser, q: ParsedQuestion, outcome: 'unknown' | 'choices') {
    const understood: Understood = {
      decision: q.decision,
      tokens: q.tokens,
      choices: q.candidates.map((c) => ({ intent: c.intent, score: c.score, en: describe(q, c, 'en') })),
    };
    await this.prisma.assistantQuestion.create({
      data: {
        userId: user.id,
        roleKey: user.role.key,
        language: q.lang,
        text: q.text.slice(0, 500),
        key: phrasingKey(q.text).slice(0, 500),
        outcome,
        understood: understood as unknown as Prisma.InputJsonValue,
      },
    });
  }

  /** Unanswered: say so, offer examples, and keep the question for the admin's review list. */
  private async unknown(user: AuthenticatedUser, q: ParsedQuestion, role: A.RoleKind): Promise<A.Answer> {
    await this.log(user, q, 'unknown');
    return A.cantAnswer(q.lang, A.examples(q.lang, role));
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

  /** Any lead filters (status, stage, source, product, size, city) in the question? */
  private hasFilters(f: LeadFilters) {
    return f.stages.length + f.construction.length + f.sources.length + f.sizes.length + f.cities.length > 0 || !!f.product;
  }

  /** The filters as a fixed, parameterised condition (ids and values only). */
  private leadWhere(f: LeadFilters): Prisma.LeadWhereInput {
    const and: Prisma.LeadWhereInput[] = [];
    if (f.stages.length) and.push({ stageId: { in: f.stages.map((x) => x.id) } });
    if (f.construction.length) and.push({ constructionStageId: { in: f.construction.map((x) => x.id) } });
    if (f.sources.length) and.push({ source: { in: f.sources as LeadSource[] } });
    if (f.product) and.push({ productInterest: f.product });
    if (f.sizes.length) and.push({ sumpSizeLitres: { in: f.sizes } });
    if (f.cities.length) and.push({ OR: f.cities.map((c) => ({ city: { equals: c, mode: 'insensitive' as const } })) });
    return { AND: and };
  }

  /** The asker's leads matching the filters (to narrow calls, follow-ups and visits). */
  private async filteredLeadIds(user: AuthenticatedUser, f: LeadFilters): Promise<string[]> {
    const rows = await this.prisma.lead.findMany({ where: { AND: [leadScope(user), this.leadWhere(f)] }, select: { id: true }, take: FILTER_LEAD_CAP });
    return rows.map((r) => r.id);
  }

  /**
   * The one general lead query: count (and list) of leads for any mix of status, construction
   * stage, source, product, size, city, person and date; or new leads by source / telecaller.
   */
  private async leads(user: AuthenticatedUser, q: ParsedQuestion, t: Target, p: ParsedPeriod | null) {
    const f = q.filters;
    const closed = f.stages.length > 0 && f.stages.every((st) => st.phase === 'WON' || st.phase === 'LOST');
    const when: Prisma.LeadWhereInput = p ? (closed ? { closedAt: this.range(p) } : { createdAt: this.range(p) }) : {};
    const where: Prisma.LeadWhereInput = { AND: [this.leadsOf(user, t), this.leadWhere(f), when] };
    const [total, rows] = await Promise.all([
      this.prisma.lead.count({ where }),
      this.prisma.lead.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: LIST_LIMIT,
        select: { id: true, name: true, phone: true, city: true, stage: { select: { name: true } }, assignedTo: { select: { fullName: true } } },
      }),
    ]);
    let by: { kind: 'source' | 'telecaller'; rows: A.Split[] } | undefined;
    if (q.breakdown === 'source') {
      const g = await this.prisma.lead.groupBy({ by: ['source'], where, _count: { _all: true } });
      by = { kind: 'source', rows: g.map((r) => ({ label: SOURCE_WORDS[r.source], count: r._count._all })).sort((a, b) => b.count - a.count) };
    } else if (q.breakdown === 'telecaller' && t.who.kind === 'team') {
      const g = await this.prisma.lead.groupBy({ by: ['telecallerId'], where, _count: { _all: true } });
      const names = await this.names(g.map((r) => r.telecallerId));
      const none = q.lang === 'ta' ? 'டெலிகாலர் இல்லை' : 'No telecaller';
      by = { kind: 'telecaller', rows: g.map((r) => ({ label: r.telecallerId ? (names.get(r.telecallerId) ?? '?') : none, count: r._count._all })).sort((a, b) => b.count - a.count) };
    }
    // New leads with no filters keep their familiar sentence ("5 new leads came in today").
    if (q.intent === 'leads_created' && !this.hasFilters(f) && p) {
      return A.leadsCreated(q.lang, t.who, p, total, by);
    }
    const list = rows.map((r) => ({
      leadId: r.id,
      lead: leadLabel(r),
      detail: [r.stage?.name, r.city, t.who.kind === 'team' ? r.assignedTo?.fullName : null].filter(Boolean).join(' · '),
    }));
    return A.leadsFiltered(q.lang, t.who, filterWords(f, q.lang), p, closed, total, list, by, q.list);
  }

  private async leadsByStatus(user: AuthenticatedUser, lang: AssistantLang, t: Target, ids: string[] | null) {
    const where: Prisma.LeadWhereInput = { AND: [this.leadsOf(user, t), ids ? { id: { in: ids } } : {}] };
    const [rows, stages] = await Promise.all([
      this.prisma.lead.groupBy({ by: ['stageId'], where, _count: { _all: true } }),
      this.prisma.pipelineStage.findMany({ orderBy: { position: 'asc' }, select: { id: true, name: true } }),
    ]);
    const count = (id: string | null) => rows.find((r) => r.stageId === id)?._count._all ?? 0;
    const split = stages.map((s) => ({ label: s.name, count: count(s.id) })).filter((r) => r.count > 0);
    const total = rows.reduce((sum, r) => sum + r._count._all, 0);
    return A.leadsByLabel(lang, t.who, 'status', total, split);
  }

  private async leadsByConstruction(user: AuthenticatedUser, lang: AssistantLang, t: Target, ids: string[] | null) {
    const where: Prisma.LeadWhereInput = { AND: [this.leadsOf(user, t), { status: { in: OPEN_STATUSES } }, ids ? { id: { in: ids } } : {}] };
    const [rows, stages] = await Promise.all([
      this.prisma.lead.groupBy({ by: ['constructionStageId'], where, orderBy: { constructionStageId: 'asc' }, _count: { _all: true } }),
      this.prisma.constructionStage.findMany({ orderBy: { position: 'asc' }, select: { id: true, name: true } }),
    ]);
    const count = (id: string | null) => (rows.find((r) => r.constructionStageId === id)?._count as { _all: number } | undefined)?._all ?? 0;
    const split = [{ label: lang === 'ta' ? 'தெரியவில்லை' : NOT_KNOWN, count: count(null) }, ...stages.map((s) => ({ label: s.name, count: count(s.id) }))].filter((r) => r.count > 0);
    return A.leadsByLabel(lang, t.who, 'construction', split.reduce((sum, r) => sum + r.count, 0), split);
  }

  /** Pending follow-ups on the leads a person is responsible for (assigned to them). */
  private async followUps(lang: AssistantLang, t: Target, mode: { kind: 'due'; period: ParsedPeriod } | { kind: 'overdue' }, now: Date, ids: string[] | null) {
    const where: Prisma.FollowUpWhereInput = {
      completedAt: null,
      scheduledAt: mode.kind === 'overdue' ? { lt: now } : this.range(mode.period),
      ...(t.id ? { lead: { assignedToId: t.id } } : {}),
      ...(ids ? { leadId: { in: ids } } : {}),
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
  private async calls(lang: AssistantLang, t: Target, p: ParsedPeriod, metric: 'calls' | 'connected' | 'talk', ids: string[] | null) {
    const range = this.range(p);
    const [logged, phone] = await Promise.all([
      this.prisma.callLog.groupBy({ by: ['callerId'], where: { calledAt: range, ...(t.id ? { callerId: t.id } : {}), ...(ids ? { leadId: { in: ids } } : {}) }, _count: { _all: true } }),
      this.prisma.$queryRaw<{ user_id: string; calls: number; connected: number; talk: number }[]>`
        SELECT user_id::text AS user_id, count(*)::int AS calls,
               count(*) FILTER (WHERE duration_seconds > 0)::int AS connected,
               coalesce(sum(duration_seconds), 0)::int AS talk
        FROM device_calls
        WHERE started_at >= ${range.gte} AND started_at < ${range.lt}
          ${t.id ? Prisma.sql`AND user_id = ${t.id}::uuid` : Prisma.empty}
          ${ids ? Prisma.sql`AND lead_id = ANY(${ids}::uuid[])` : Prisma.empty}
        GROUP BY user_id`,
    ]);
    const people = [...new Set([...logged.map((r) => r.callerId), ...phone.map((r) => r.user_id)])];
    const per = people.map((id) => {
      const l = logged.find((r) => r.callerId === id)?._count._all ?? 0;
      const d = phone.find((r) => r.user_id === id);
      return { id, logged: l, phoneCalls: d?.calls ?? 0, connected: d?.connected ?? 0, talkSeconds: d?.talk ?? 0 };
    });
    const sum = (k: 'logged' | 'phoneCalls' | 'connected' | 'talkSeconds') => per.reduce((s, r) => s + r[k], 0);
    const stats = { logged: sum('logged'), phoneCalls: sum('phoneCalls'), connected: sum('connected'), talkSeconds: sum('talkSeconds') };
    if (t.who.kind !== 'team') return A.calls(lang, t.who, p, metric, stats);
    const names = await this.names(people);
    const byPerson = per
      .map((r) => ({ ...r, name: names.get(r.id) ?? '?' }))
      .sort((a, b) => (metric === 'calls' ? b.logged - a.logged : 0) || b.talkSeconds - a.talkSeconds || b.logged - a.logged);
    return A.calls(lang, t.who, p, metric, stats, byPerson);
  }

  /** Telecallers hand leads over (qualifiedBy); salespeople receive them (assignedTo). */
  private async handedOver(lang: AssistantLang, t: Target, p: ParsedPeriod, ids: string[] | null) {
    const range = this.range(p);
    const only = ids ? { id: { in: ids } } : {};
    if (t.who.kind !== 'team') {
      const receives = t.role === 'sales';
      const total = await this.prisma.lead.count({ where: { qualifiedAt: range, ...only, ...(receives ? { assignedToId: t.id! } : { qualifiedById: t.id! }) } });
      return A.handedOver(lang, { ...t.who, as: receives ? 'sales' : 'telecaller' }, p, total);
    }
    const rows = await this.prisma.lead.groupBy({ by: ['assignedToId'], where: { qualifiedAt: range, ...only }, _count: { _all: true } });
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

  private async siteVisits(lang: AssistantLang, t: Target, p: ParsedPeriod, ids: string[] | null, list: boolean) {
    const where: Prisma.SiteVisitWhereInput = { visitDate: this.dates(p), ...(t.id ? { personId: t.id } : {}), ...(ids ? { leadId: { in: ids } } : {}) };
    if (t.who.kind !== 'team') {
      const [total, rows] = await Promise.all([
        this.prisma.siteVisit.count({ where }),
        list ? this.prisma.siteVisit.findMany({ where, orderBy: [{ visitDate: 'desc' }, { createdAt: 'desc' }], take: LIST_LIMIT, select: { customerName: true, siteAddress: true, visitDate: true, leadId: true } }) : Promise.resolve([]),
      ]);
      const items = rows.map((r) => ({ title: r.customerName, detail: [A.dayText(r.visitDate, lang), r.siteAddress].filter(Boolean).join(' · '), ...(r.leadId ? { leadId: r.leadId } : {}) }));
      return A.siteVisits(lang, t.who, p, total, undefined, items.length ? items : undefined);
    }
    const rows = await this.prisma.siteVisit.groupBy({ by: ['personId'], where, _count: { _all: true } });
    const names = await this.names(rows.map((r) => r.personId));
    const split = rows.map((r) => ({ label: names.get(r.personId) ?? '?', count: r._count._all })).sort((a, b) => b.count - a.count);
    return A.siteVisits(lang, t.who, p, split.reduce((sum, r) => sum + r.count, 0), split);
  }

  /** Won leads closed in the period; revenue (order value) only while the operations modules are on. */
  private async won(user: AuthenticatedUser, lang: AssistantLang, t: Target, p: ParsedPeriod, ids: string[] | null) {
    const where: Prisma.LeadWhereInput = { AND: [this.leadsOf(user, t), { status: 'WON', closedAt: this.range(p) }, ids ? { id: { in: ids } } : {}] };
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
  private async notCalled(lang: AssistantLang, t: Target, ids: string[] | null) {
    const where: Prisma.LeadWhereInput = { status: 'NEW', calls: { none: {} }, assignedToId: t.id ?? { not: null }, ...(ids ? { id: { in: ids } } : {}) };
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
  private async notUpdated(lang: AssistantLang, t: Target, ids: string[] | null) {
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
          ${ids ? Prisma.sql`AND la.lead_id = ANY(${ids}::uuid[])` : Prisma.empty}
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

  /**
   * Admin review: the questions not answered straight away (unknown, or "Did you mean"),
   * newest first, with how the engine read them then and how it reads them now, and the
   * meaning an admin set; plus the most-asked ones.
   */
  async unanswered(limit = 200) {
    const [recent, repeated, total, vocab] = await Promise.all([
      this.prisma.assistantQuestion.findMany({
        orderBy: { createdAt: 'desc' },
        take: Math.min(Math.max(limit, 1), 500),
        select: {
          id: true,
          text: true,
          language: true,
          roleKey: true,
          outcome: true,
          understood: true,
          meaning: true,
          meaningSetAt: true,
          createdAt: true,
          user: { select: { id: true, fullName: true } },
          meaningSetBy: { select: { fullName: true } },
        },
      }),
      this.prisma.$queryRaw<{ text: string; times: number; last_at: Date }[]>`
        SELECT min(text) AS text, count(*)::int AS times, max(created_at) AS last_at
        FROM assistant_questions
        GROUP BY lower(regexp_replace(text, '[[:space:][:punct:]]+', ' ', 'g'))
        HAVING count(*) > 1
        ORDER BY times DESC, last_at DESC
        LIMIT 20`,
      this.prisma.assistantQuestion.count(),
      this.vocabulary(),
    ]);
    return {
      total,
      recent: recent.map((r) => ({ ...r, now: this.readNow(r.meaning ?? r.text, r.language === 'ta' ? 'ta' : 'en', vocab) })),
      repeated: repeated.map((r) => ({ text: r.text, times: r.times, lastAt: r.last_at })),
    };
  }

  /** How the engine reads a question today: the decision and the meanings, as questions to pick from. */
  private readNow(text: string, lang: AssistantLang, vocab: Vocabulary) {
    const q = parseQuestion(text, lang, vocab);
    const choices = q.candidates.filter((c) => !c.guess).map((c) => ({ intent: c.intent, text: describe(q, c, q.lang) }));
    return { decision: q.decision, understood: q.decision === 'answer' && q.candidates[0] && !q.candidates[0].guess ? describe(q, q.candidates[0], q.lang) : null, choices, tokens: q.tokens };
  }

  /**
   * An admin says what a question meant, as a question the engine understands ("site visits
   * by Prasath today"). From then on the same words, in any order, are read that way. Null clears it.
   */
  async setMeaning(id: string, meaning: string | null, admin: AuthenticatedUser) {
    const row = await this.prisma.assistantQuestion.findUnique({ where: { id }, select: { id: true, text: true, language: true } });
    if (!row) throw new NotFoundException('Question not found.');
    let clean: string | null = null;
    if (meaning !== null && meaning.trim()) {
      clean = meaning.trim().slice(0, 300);
      const read = parseQuestion(clean, row.language === 'ta' ? 'ta' : 'en', await this.vocabulary());
      if (read.decision !== 'answer' || !read.candidates[0] || read.candidates[0].guess) {
        throw new BadRequestException('Precon does not understand that wording either. Pick one of the suggested meanings, or write it like "Site visits by Prasath today".');
      }
    }
    // Every logged copy of the same phrasing gets the meaning, so the list shows it once settled.
    const key = phrasingKey(row.text);
    await this.prisma.assistantQuestion.updateMany({
      where: { OR: [{ id }, { key }] },
      data: { meaning: clean, meaningSetAt: clean ? new Date() : null, meaningSetById: clean ? admin.id : null, key },
    });
    return { id, meaning: clean };
  }
}
