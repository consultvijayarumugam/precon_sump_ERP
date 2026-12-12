import { BadRequestException, Injectable } from '@nestjs/common';
import { AccessControlService } from '../access-control/access-control.service.js';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS } from '../access-control/permission-catalog.js';
import { toCsv, toXlsxSheets, type Cell, type ExportColumn } from '../crm/lead-export-columns.js';
import { outcomeWords } from '../crm/lead-remarks.js';
import { Prisma } from '../generated/prisma/client.js';
import { dayRange, indiaDateTime, indiaTime, talkWords, type CallerRole, type DayRange } from '../reports/day-reports.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { businessDate } from '../workflow/business-periods.js';
import {
  addCounts,
  callResult,
  callStats,
  directionsFor,
  EMPTY_COUNTS,
  fillDays,
  fillHours,
  hourHighlights,
  isInbound,
  RESULT_WORDS,
  resultCondition,
  UNREACHED_MIN_CALLS,
  type CallCounts,
} from './call-analytics.js';
import type { CallHistoryQueryDto, CallsQueryDto, ExportCallsDto } from './dto/device-calls.dto.js';

const ROLE_WORDS: Record<CallerRole, string> = { telecaller: 'Telecaller', sales: 'Sales', other: 'Other' };
const EXPORT_MAX_CALLS = 20_000;
const UNREACHED_LIMIT = 100;

type CountRow = CallCounts & { key: string };

/** The same counts for any grouping, from device_calls. Values only ever arrive as bound parameters. */
const COUNTS = Prisma.sql`
  count(*)::int AS "calls",
  (count(*) FILTER (WHERE direction IN ('OUTGOING', 'INCOMING') AND duration_seconds > 0))::int AS "answered",
  (count(*) FILTER (WHERE direction <> 'OUTGOING'))::int AS "inbound",
  (count(*) FILTER (WHERE direction = 'OUTGOING'))::int AS "outbound",
  (count(*) FILTER (WHERE direction IN ('MISSED', 'REJECTED')))::int AS "missed",
  coalesce(sum(duration_seconds) FILTER (WHERE direction IN ('OUTGOING', 'INCOMING')), 0)::int AS "talkSeconds"`;

/**
 * The Calls page: overview, call history, agents and analysis, built from the real calls
 * synced from staff phones. Admins (leads.read_all or reports.view_all) see everyone and can
 * filter by role and person; everyone else sees only their own calls, whatever they ask for.
 */
@Injectable()
export class CallAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessControl: AccessControlService,
  ) {}

  private seesAll = (user: AuthenticatedUser) => user.permissions.some((p) => p === PERMISSIONS.LEADS_READ_ALL || p === PERMISSIONS.REPORTS_VIEW_ALL);

  /**
   * Whose calls: for an admin the telecallers and/or salespeople picked (plus anyone else with
   * calls in the range when no role is picked); for everyone else, themselves only.
   */
  private async people(user: AuthenticatedUser, query: CallsQueryDto, range: DayRange) {
    if (!this.seesAll(user)) {
      const role: CallerRole = user.permissions.includes(PERMISSIONS.LEADS_AUTO_ASSIGN) ? 'telecaller' : user.permissions.includes(PERMISSIONS.LEADS_RECEIVE_QUALIFIED) ? 'sales' : 'other';
      const me = { id: user.id, fullName: user.fullName, role };
      return { all: false, options: [me], listed: [me] };
    }
    const [telecallers, sales, callers] = await Promise.all([
      this.accessControl.activeUsersWithAnyTag([PERMISSIONS.LEADS_AUTO_ASSIGN]),
      this.accessControl.activeUsersWithAnyTag([PERMISSIONS.LEADS_RECEIVE_QUALIFIED]),
      this.prisma.deviceCall.findMany({
        where: { startedAt: { gte: range.start, lt: range.end } },
        distinct: ['userId'],
        select: { user: { select: { id: true, fullName: true } } },
      }),
    ]);
    const all = new Map<string, { id: string; fullName: string; role: CallerRole }>();
    for (const u of telecallers) all.set(u.id, { id: u.id, fullName: u.fullName, role: 'telecaller' });
    for (const u of sales) if (!all.has(u.id)) all.set(u.id, { id: u.id, fullName: u.fullName, role: 'sales' });
    for (const c of callers) if (!all.has(c.user.id)) all.set(c.user.id, { ...c.user, role: 'other' });
    const options = [...all.values()].sort((a, b) => a.fullName.localeCompare(b.fullName));
    const role = query.role ?? 'all';
    const listed = options.filter((p) => (role === 'all' || p.role === role) && (!query.personIds?.length || query.personIds.includes(p.id)));
    return { all: true, options, listed };
  }

  private async scope(user: AuthenticatedUser, query: CallsQueryDto, now: Date) {
    const range = dayRange(query.from, query.to, now);
    const people = await this.people(user, query, range);
    const ids = people.listed.map((p) => p.id);
    const where = Prisma.sql`user_id = ANY(${ids}::uuid[]) AND started_at >= ${range.start} AND started_at < ${range.end}`;
    return { range, people, ids, where };
  }

  private timeZone = () => process.env.BUSINESS_TIMEZONE ?? 'Asia/Kolkata';

  private grouped(where: Prisma.Sql, key: Prisma.Sql, ids: string[]) {
    if (ids.length === 0) return Promise.resolve([] as CountRow[]);
    return this.prisma.$queryRaw<CountRow[]>`SELECT ${key} AS "key", ${COUNTS} FROM device_calls WHERE ${where} GROUP BY 1`;
  }

  private dayKey = () => Prisma.sql`to_char((started_at AT TIME ZONE 'UTC') AT TIME ZONE ${this.timeZone()}, 'YYYY-MM-DD')`;
  private hourKey = () => Prisma.sql`extract(hour FROM (started_at AT TIME ZONE 'UTC') AT TIME ZONE ${this.timeZone()})::int::text`;

  /** Overview tab: totals for the range and a row per day for the chart. */
  async overview(user: AuthenticatedUser, query: CallsQueryDto, now = new Date()) {
    const { range, people, ids, where } = await this.scope(user, query, now);
    const byDay = await this.grouped(where, this.dayKey(), ids);
    const days = fillDays(
      range.days,
      byDay.map((r) => ({ ...r, day: r.key })),
    );
    const totals = callStats(byDay.reduce<CallCounts>((sum, r) => addCounts(sum, r), EMPTY_COUNTS));
    return { from: range.from, to: range.to, today: businessDate(now), seesAll: people.all, options: people.options, totals, days };
  }

  /** Agents tab: one row per telecaller and salesperson (and anyone else with calls). */
  async agents(user: AuthenticatedUser, query: CallsQueryDto, now = new Date()) {
    const { range, people, ids, where } = await this.scope(user, query, now);
    const [counts, times, seen, stored] = await Promise.all([
      this.grouped(where, Prisma.sql`user_id::text`, ids),
      ids.length
        ? this.prisma.$queryRaw<{ userId: string; firstAt: Date | null; lastAt: Date | null }[]>`
            SELECT user_id::text AS "userId", min(started_at) AS "firstAt", max(started_at) AS "lastAt"
            FROM device_calls WHERE ${where} GROUP BY 1`
        : Promise.resolve([]),
      this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, callSyncSeenAt: true } }),
      this.prisma.deviceCall.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _max: { createdAt: true } }),
    ]);
    const lastSync = new Map<string, Date>();
    const keep = (id: string, at: Date | null | undefined) => {
      if (at && (!lastSync.has(id) || lastSync.get(id)! < at)) lastSync.set(id, at);
    };
    for (const u of seen) keep(u.id, u.callSyncSeenAt);
    for (const s of stored) keep(s.userId, s._max.createdAt);

    const rows = people.listed.map((p) => {
      const c = counts.find((r) => r.key === p.id) ?? EMPTY_COUNTS;
      const t = times.find((r) => r.userId === p.id);
      return { id: p.id, fullName: p.fullName, role: p.role, ...callStats(c), firstCallAt: t?.firstAt ?? null, lastCallAt: t?.lastAt ?? null, lastSyncAt: lastSync.get(p.id) ?? null };
    });
    rows.sort((a, b) => b.calls - a.calls || a.fullName.localeCompare(b.fullName));
    const totals = callStats(counts.reduce<CallCounts>((sum, r) => addCounts(sum, r), EMPTY_COUNTS));
    return { from: range.from, to: range.to, seesAll: people.all, options: people.options, rows, totals };
  }

  /** Analysis tab: calls and answered % by hour of day, and leads called often with no answer. */
  async analysis(user: AuthenticatedUser, query: CallsQueryDto, now = new Date()) {
    const { range, people, ids, where } = await this.scope(user, query, now);
    const [byHour, unreached] = await Promise.all([this.grouped(where, this.hourKey(), ids), this.unreached(ids, where)]);
    const hours = fillHours(byHour.map((r) => ({ ...r, hour: Number(r.key) })));
    return { from: range.from, to: range.to, seesAll: people.all, options: people.options, hours, highlights: hourHighlights(hours), unreached, unreachedMinCalls: UNREACHED_MIN_CALLS };
  }

  /** Leads called more than UNREACHED_MIN_CALLS times in the range, never answered (either way). */
  private async unreached(ids: string[], where: Prisma.Sql) {
    if (ids.length === 0) return [];
    const rows = await this.prisma.$queryRaw<{ leadId: string; calls: number; lastAt: Date; people: number }[]>`
      SELECT lead_id::text AS "leadId",
             (count(*) FILTER (WHERE direction = 'OUTGOING'))::int AS "calls",
             max(started_at) AS "lastAt",
             count(DISTINCT user_id)::int AS "people"
      FROM device_calls
      WHERE ${where} AND lead_id IS NOT NULL
      GROUP BY lead_id
      HAVING count(*) FILTER (WHERE direction = 'OUTGOING') > ${UNREACHED_MIN_CALLS}
         AND count(*) FILTER (WHERE direction IN ('OUTGOING', 'INCOMING') AND duration_seconds > 0) = 0
      ORDER BY 2 DESC, 3 DESC
      LIMIT ${UNREACHED_LIMIT}`;
    const leads = await this.prisma.lead.findMany({
      where: { id: { in: rows.map((r) => r.leadId) } },
      select: { id: true, name: true, phone: true, city: true, stage: { select: { name: true } }, assignedTo: { select: { fullName: true } } },
    });
    const byId = new Map(leads.map((l) => [l.id, l]));
    return rows.flatMap((r) => {
      const lead = byId.get(r.leadId);
      return lead ? [{ lead: { id: lead.id, name: lead.name, phone: lead.phone, city: lead.city }, stage: lead.stage?.name ?? null, owner: lead.assignedTo?.fullName ?? null, calls: r.calls, lastAt: r.lastAt, people: r.people }] : [];
    });
  }

  private historyWhere(query: CallHistoryQueryDto, ids: string[], range: DayRange): Prisma.DeviceCallWhereInput {
    const and: Prisma.DeviceCallWhereInput[] = [{ userId: { in: ids } }, { startedAt: { gte: range.start, lt: range.end } }];
    const directions = directionsFor(query.direction);
    if (directions) and.push({ direction: { in: directions } });
    if (query.result) and.push(resultCondition(query.result));
    const search = query.search?.trim();
    if (search) {
      const digits = search.replace(/\D/g, '');
      and.push({
        OR: [{ lead: { name: { contains: search, mode: 'insensitive' } } }, ...(digits.length >= 3 ? [{ phone: { contains: digits.slice(-10) } }] : [])],
      });
    }
    return { AND: and };
  }

  private readonly historySelect = {
    id: true,
    phone: true,
    direction: true,
    startedAt: true,
    durationSeconds: true,
    user: { select: { id: true, fullName: true } },
    lead: { select: { id: true, name: true, phone: true } },
    callLog: { select: { outcome: true } },
  } satisfies Prisma.DeviceCallSelect;

  /** Call history tab: every call, newest first, with filters and pages. */
  async history(user: AuthenticatedUser, query: CallHistoryQueryDto, now = new Date()) {
    const { range, people, ids } = await this.scope(user, query, now);
    const where = this.historyWhere(query, ids, range);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 50;
    const [total, calls] = await Promise.all([
      this.prisma.deviceCall.count({ where }),
      this.prisma.deviceCall.findMany({ where, orderBy: [{ startedAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize, select: this.historySelect }),
    ]);
    return {
      from: range.from,
      to: range.to,
      seesAll: people.all,
      options: people.options,
      total,
      page,
      pageSize,
      items: calls.map((c) => ({
        id: c.id,
        startedAt: c.startedAt,
        direction: isInbound(c.direction) ? ('inbound' as const) : ('outbound' as const),
        result: callResult(c.direction, c.durationSeconds),
        durationSeconds: c.durationSeconds,
        // The number is only shown for a call with no lead (the lead was deleted since).
        phone: c.lead ? null : c.phone,
        lead: c.lead,
        person: c.user,
        outcome: c.callLog ? outcomeWords(c.callLog.outcome) : null,
      })),
    };
  }

  /** Excel (all tables as sheets) or CSV (one table); admin only, recorded in the account history. */
  async export(user: AuthenticatedUser, dto: ExportCallsDto, now = new Date()) {
    const { range, people, ids } = await this.scope(user, dto, now);
    const table = dto.table ?? 'calls';
    const wantCalls = dto.format === 'xlsx' || table === 'calls';
    const where = this.historyWhere(dto, ids, range);
    const callCount = wantCalls ? await this.prisma.deviceCall.count({ where }) : 0;
    if (callCount > EXPORT_MAX_CALLS) {
      throw new BadRequestException(`That's ${callCount} calls; one export can hold up to ${EXPORT_MAX_CALLS}. Pick a shorter range or fewer people.`);
    }
    const [overview, agents, analysis, calls] = await Promise.all([
      this.overview(user, dto, now),
      this.agents(user, dto, now),
      this.analysis(user, dto, now),
      wantCalls ? this.prisma.deviceCall.findMany({ where, orderBy: [{ startedAt: 'asc' }, { id: 'asc' }], select: this.historySelect }) : Promise.resolve([]),
    ]);

    const pct = (v: number | null) => (v === null ? null : `${v}%`);
    const callColumns: ExportColumn[] = [
      { key: 'date', label: 'Date', default: true },
      { key: 'time', label: 'Time', default: true },
      { key: 'person', label: 'Person', default: true },
      { key: 'lead', label: 'Lead', default: true },
      { key: 'phone', label: 'Phone', default: true, kind: 'phone' },
      { key: 'direction', label: 'Direction', default: true },
      { key: 'result', label: 'Result', default: true },
      { key: 'duration', label: 'Duration', default: true },
      { key: 'durationSeconds', label: 'Duration (seconds)', default: true, kind: 'number' },
      { key: 'outcome', label: 'Outcome logged', default: true },
    ];
    const callRows: Record<string, Cell>[] = calls.map((c) => ({
      date: businessDate(c.startedAt),
      time: indiaTime(c.startedAt),
      person: c.user.fullName,
      lead: c.lead ? (c.lead.name ?? 'Unnamed lead') : null,
      phone: c.phone,
      direction: isInbound(c.direction) ? 'Inbound' : 'Outbound',
      result: RESULT_WORDS[callResult(c.direction, c.durationSeconds)],
      duration: talkWords(c.durationSeconds),
      durationSeconds: c.durationSeconds,
      outcome: c.callLog ? outcomeWords(c.callLog.outcome) : null,
    }));

    const statColumns = (first: ExportColumn[]): ExportColumn[] => [
      ...first,
      { key: 'calls', label: 'Calls', default: true, kind: 'number' },
      { key: 'answered', label: 'Answered', default: true, kind: 'number' },
      { key: 'answeredPct', label: 'Answered %', default: true },
      { key: 'inbound', label: 'Inbound', default: true, kind: 'number' },
      { key: 'outbound', label: 'Outbound', default: true, kind: 'number' },
      { key: 'missed', label: 'Missed', default: true, kind: 'number' },
      { key: 'talk', label: 'Talk-time', default: true },
      { key: 'talkSeconds', label: 'Talk-time (seconds)', default: true, kind: 'number' },
      { key: 'avg', label: 'Avg per answered call', default: true },
    ];
    const statCells = (s: ReturnType<typeof callStats>) => ({
      calls: s.calls,
      answered: s.answered,
      answeredPct: pct(s.answeredPct),
      inbound: s.inbound,
      outbound: s.outbound,
      missed: s.missed,
      talk: talkWords(s.talkSeconds),
      talkSeconds: s.talkSeconds,
      avg: talkWords(s.avgTalkSeconds),
    });
    const agentColumns = statColumns([
      { key: 'person', label: 'Person', default: true },
      { key: 'role', label: 'Role', default: true },
    ]).concat([
      { key: 'first', label: 'First call', default: true, kind: 'datetime' },
      { key: 'last', label: 'Last call', default: true, kind: 'datetime' },
      { key: 'lastSync', label: 'Last synced', default: true, kind: 'datetime' },
    ]);
    const agentRows: Record<string, Cell>[] = [
      ...agents.rows.map((r) => ({
        person: r.fullName,
        role: ROLE_WORDS[r.role],
        ...statCells(r),
        first: indiaDateTime(r.firstCallAt),
        last: indiaDateTime(r.lastCallAt),
        lastSync: r.lastSyncAt ? indiaDateTime(r.lastSyncAt) : 'Never',
      })),
      { person: 'Total', role: null, ...statCells(agents.totals), first: null, last: null, lastSync: null },
    ];
    const dayColumns = statColumns([{ key: 'date', label: 'Date', default: true }]);
    const dayRows: Record<string, Cell>[] = overview.days.map((d) => ({ date: d.day, ...statCells(d) }));
    const hourColumns = statColumns([{ key: 'hour', label: 'Hour (India time)', default: true }]);
    const hourRows: Record<string, Cell>[] = analysis.hours.map((h) => ({ hour: h.label, ...statCells(h) }));
    const unreachedColumns: ExportColumn[] = [
      { key: 'lead', label: 'Lead', default: true },
      { key: 'phone', label: 'Phone', default: true, kind: 'phone' },
      { key: 'city', label: 'City', default: true },
      { key: 'stage', label: 'Status', default: true },
      { key: 'owner', label: 'Assigned to', default: true },
      { key: 'calls', label: 'Calls made', default: true, kind: 'number' },
      { key: 'last', label: 'Last tried', default: true, kind: 'datetime' },
    ];
    const unreachedRows: Record<string, Cell>[] = analysis.unreached.map((u) => ({
      lead: u.lead.name ?? 'Unnamed lead',
      phone: u.lead.phone,
      city: u.lead.city,
      stage: u.stage,
      owner: u.owner,
      calls: u.calls,
      last: indiaDateTime(u.lastAt),
    }));

    const tables = {
      calls: { name: 'Every call', columns: callColumns, rows: callRows },
      agents: { name: 'Agents', columns: agentColumns, rows: agentRows },
      days: { name: 'Calls per day', columns: dayColumns, rows: dayRows },
      hours: { name: 'By hour', columns: hourColumns, rows: hourRows },
      unreached: { name: `Called ${UNREACHED_MIN_CALLS}+ no answer`, columns: unreachedColumns, rows: unreachedRows },
    };
    const span = range.from === range.to ? range.from : `${range.from}-to-${range.to}`;
    const fileName = dto.format === 'csv' ? `precon-calls-${table}-${span}.csv` : `precon-calls-${span}.xlsx`;
    const body = dto.format === 'csv' ? toCsv(tables[table].columns, tables[table].rows) : await toXlsxSheets(Object.values(tables), `Precon calls ${span}`);
    const rows = dto.format === 'csv' ? tables[table].rows.length : callRows.length;

    await this.prisma.userAuditEvent.create({
      data: {
        targetUserId: user.id,
        targetName: user.fullName,
        targetEmail: user.email,
        actorId: user.id,
        actorName: user.fullName,
        action: 'CALLS_EXPORTED',
        message: `Exported call analytics for ${people.listed.length} ${people.listed.length === 1 ? 'person' : 'people'} (${range.from} to ${range.to}) as ${dto.format === 'csv' ? `CSV (${table})` : 'Excel'}`,
        details: {
          rows,
          calls: callRows.length,
          format: dto.format,
          table: dto.format === 'csv' ? table : 'all',
          from: range.from,
          to: range.to,
          role: dto.role ?? 'all',
          direction: dto.direction ?? 'all',
          result: dto.result ?? 'all',
          search: dto.search ?? null,
          people: dto.personIds?.length ? people.listed.map((p) => p.fullName) : 'everyone in the role',
        },
      },
    });
    return {
      body,
      fileName,
      contentType: dto.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      rows,
    };
  }
}
