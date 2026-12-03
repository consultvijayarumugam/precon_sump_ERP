import { BadRequestException, Injectable } from '@nestjs/common';
import { AccessControlService } from '../access-control/access-control.service.js';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS } from '../access-control/permission-catalog.js';
import { toCsv, toXlsxSheets, type Cell, type ExportColumn } from '../crm/lead-export-columns.js';
import { outcomeWords } from '../crm/lead-remarks.js';
import type { CallOutcome, DeviceCallDirection } from '../generated/prisma/client.js';
import { businessDayRange } from '../intake/lead-assignment.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  buildTalkReport,
  dayRange,
  indiaDateTime,
  indiaTime,
  SYNC_FLAG_WORDS,
  talkWords,
  type CallerRole,
  type TalkDayFact,
} from '../reports/day-reports.js';
import { businessDate } from '../workflow/business-periods.js';
import type { ExportTalkTimeDto, TalkTimeCallsQueryDto, TalkTimeQueryDto } from './dto/device-calls.dto.js';

const DIRECTION_WORDS: Record<DeviceCallDirection, string> = {
  OUTGOING: 'Outgoing',
  INCOMING: 'Incoming',
  MISSED: 'Missed',
  REJECTED: 'Rejected',
};
const ROLE_WORDS: Record<CallerRole, string> = { telecaller: 'Telecaller', sales: 'Sales', other: 'Other' };

/** An outcome typed up to this long after the call started is that call's outcome (when not linked already). */
const OUTCOME_WINDOW_MS = 60 * 60 * 1000;
const EXPORT_MAX_CALLS = 20_000;

/**
 * Talk-time by date (admin): per person per India day the talk-time, calls, connected calls,
 * average per connected call and first/last call; daily and per-person totals; telecallers
 * and salespeople, with "Last synced" and a flag when a zero may not mean no work.
 */
@Injectable()
export class TalkTimeReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessControl: AccessControlService,
  ) {}

  /** Who is in the report: telecallers and/or salespeople, plus anyone else with synced calls in the range. */
  private async people(query: TalkTimeQueryDto, range: { start: Date; end: Date }) {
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
    return { options, listed };
  }

  /** When each phone last checked in: a sync heartbeat (lead numbers asked for) or a newly stored call. */
  private async lastSync(ids: string[]) {
    const [seen, stored] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, callSyncSeenAt: true } }),
      this.prisma.deviceCall.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _max: { createdAt: true } }),
    ]);
    const last = new Map<string, Date>();
    const keep = (id: string, at: Date | null | undefined) => {
      if (at && (!last.has(id) || last.get(id)! < at)) last.set(id, at);
    };
    for (const u of seen) keep(u.id, u.callSyncSeenAt);
    for (const s of stored) keep(s.userId, s._max.createdAt);
    return last;
  }

  async report(query: TalkTimeQueryDto, now = new Date()) {
    const range = dayRange(query.from, query.to, now);
    const { options, listed } = await this.people(query, range);
    const ids = listed.map((p) => p.id);
    const todayStart = businessDayRange(businessDate(now)).start;
    const timeZone = process.env.BUSINESS_TIMEZONE ?? 'Asia/Kolkata';

    const [facts, lastSyncAt, fromApp] = await Promise.all([
      ids.length
        ? this.prisma.$queryRaw<TalkDayFact[]>`
            SELECT user_id::text AS "userId",
                   to_char((started_at AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}, 'YYYY-MM-DD') AS "day",
                   count(*)::int AS "calls",
                   (count(*) FILTER (WHERE duration_seconds > 0))::int AS "connected",
                   coalesce(sum(duration_seconds), 0)::int AS "talkSeconds",
                   min(started_at) AS "firstAt",
                   max(started_at) AS "lastAt"
            FROM device_calls
            WHERE user_id = ANY(${ids}::uuid[]) AND started_at >= ${range.start} AND started_at < ${range.end}
            GROUP BY 1, 2`
        : Promise.resolve([] as TalkDayFact[]),
      this.lastSync(ids),
      // Outcomes saved from the phone's after-call sheet today (only the app sends placedAt):
      // the person was calling from the app, so a phone that hasn't synced means tracking is off.
      this.prisma.callLog.findMany({
        where: { callerId: { in: ids }, calledAt: { gte: todayStart }, placedAt: { not: null } },
        distinct: ['callerId'],
        select: { callerId: true },
      }),
    ]);
    const report = buildTalkReport(range, listed, facts, {
      lastSyncAt,
      placedFromAppToday: new Set(fromApp.map((c) => c.callerId)),
      todayStart,
    });
    return {
      from: range.from,
      to: range.to,
      today: businessDate(now),
      ...report,
      people: report.people.map((p) => ({ ...p, flagText: p.flag ? SYNC_FLAG_WORDS[p.flag] : null })),
      options,
    };
  }

  /** One person's calls on one India day: lead, time, direction, duration and the outcome logged for it. */
  async calls(query: TalkTimeCallsQueryDto) {
    const { start, end } = businessDayRange(query.date);
    const [person, calls] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: query.userId }, select: { id: true, fullName: true } }),
      this.prisma.deviceCall.findMany({
        where: { userId: query.userId, startedAt: { gte: start, lt: end } },
        orderBy: { startedAt: 'asc' },
        take: 2000,
        select: {
          id: true,
          phone: true,
          direction: true,
          startedAt: true,
          durationSeconds: true,
          lead: { select: { id: true, name: true, phone: true } },
          callLog: { select: { outcome: true, note: true } },
        },
      }),
    ]);
    if (!person) throw new BadRequestException('Person not found');
    const outcomes = await this.outcomesFor(query.userId, calls, start, end);
    return {
      person,
      date: query.date,
      calls: calls.map((c) => {
        const logged = c.callLog ?? outcomes.get(c.id) ?? null;
        return {
          id: c.id,
          startedAt: c.startedAt,
          direction: c.direction,
          durationSeconds: c.durationSeconds,
          phone: c.phone,
          lead: c.lead,
          outcome: logged?.outcome ?? null,
          outcomeText: logged ? outcomeWords(logged.outcome) : null,
          note: logged?.note ?? null,
        };
      }),
    };
  }

  /**
   * The outcome typed for a call that isn't linked to one: this person's next outcome on the
   * same lead within an hour of the call starting (each outcome used once).
   */
  private async outcomesFor(
    userId: string,
    calls: { id: string; startedAt: Date; lead: { id: string } | null; callLog: unknown }[],
    start: Date,
    end: Date,
  ) {
    const open = calls.filter((c) => c.lead && !c.callLog);
    const found = new Map<string, { outcome: CallOutcome; note: string | null }>();
    if (open.length === 0) return found;
    const logs = await this.prisma.callLog.findMany({
      where: { callerId: userId, leadId: { in: [...new Set(open.map((c) => c.lead!.id))] }, calledAt: { gte: new Date(start.getTime() - 60_000), lt: new Date(end.getTime() + OUTCOME_WINDOW_MS) }, syncedCallId: null },
      orderBy: { calledAt: 'asc' },
      select: { id: true, leadId: true, outcome: true, note: true, calledAt: true },
    });
    const used = new Set<string>();
    for (const c of open) {
      const log = logs.find(
        (l) => !used.has(l.id) && l.leadId === c.lead!.id && l.calledAt.getTime() >= c.startedAt.getTime() - 60_000 && l.calledAt.getTime() <= c.startedAt.getTime() + OUTCOME_WINDOW_MS,
      );
      if (log) {
        used.add(log.id);
        found.set(c.id, { outcome: log.outcome, note: log.note });
      }
    }
    return found;
  }

  /** Excel (day by day, per person, every call) or CSV (one of them); logged in the account history. */
  async export(user: AuthenticatedUser, dto: ExportTalkTimeDto) {
    const report = await this.report(dto);
    const ids = report.people.map((p) => p.id);
    const range = dayRange(report.from, report.to);
    const callCount = ids.length ? await this.prisma.deviceCall.count({ where: { userId: { in: ids }, startedAt: { gte: range.start, lt: range.end } } }) : 0;
    const table = dto.table ?? 'days';
    const wantCalls = dto.format === 'xlsx' || table === 'calls';
    if (wantCalls && callCount > EXPORT_MAX_CALLS) {
      throw new BadRequestException(`That's ${callCount} calls; one export can hold up to ${EXPORT_MAX_CALLS}. Pick a shorter range or fewer people.`);
    }

    const dayColumns: ExportColumn[] = [
      { key: 'person', label: 'Person', default: true },
      { key: 'role', label: 'Role', default: true },
      { key: 'date', label: 'Date', default: true },
      { key: 'talk', label: 'Talk-time', default: true },
      { key: 'talkSeconds', label: 'Talk-time (seconds)', default: true, kind: 'number' },
      { key: 'calls', label: 'Calls', default: true, kind: 'number' },
      { key: 'connected', label: 'Connected', default: true, kind: 'number' },
      { key: 'avg', label: 'Avg per connected', default: true },
      { key: 'first', label: 'First call', default: true },
      { key: 'last', label: 'Last call', default: true },
      { key: 'note', label: 'Note', default: true },
    ];
    const dayRows: Record<string, Cell>[] = [];
    for (const p of report.people) {
      report.days.forEach((d, i) => {
        const s = p.byDay[i];
        dayRows.push({
          person: p.fullName,
          role: ROLE_WORDS[p.role],
          date: d,
          talk: talkWords(s.talkSeconds),
          talkSeconds: s.talkSeconds,
          calls: s.calls,
          connected: s.connected,
          avg: talkWords(s.avgConnectedSeconds),
          first: indiaTime(s.firstCallAt),
          last: indiaTime(s.lastCallAt),
          note: p.pendingByDay[i] ? 'Phone not synced since this day began' : null,
        });
      });
    }
    report.days.forEach((d, i) => {
      const s = report.dayTotals[i];
      dayRows.push({ person: 'Team total', role: null, date: d, talk: talkWords(s.talkSeconds), talkSeconds: s.talkSeconds, calls: s.calls, connected: s.connected, avg: talkWords(s.avgConnectedSeconds), first: indiaTime(s.firstCallAt), last: indiaTime(s.lastCallAt), note: null });
    });

    const peopleColumns: ExportColumn[] = [
      { key: 'person', label: 'Person', default: true },
      { key: 'role', label: 'Role', default: true },
      { key: 'talk', label: 'Talk-time', default: true },
      { key: 'talkSeconds', label: 'Talk-time (seconds)', default: true, kind: 'number' },
      { key: 'calls', label: 'Calls', default: true, kind: 'number' },
      { key: 'connected', label: 'Connected', default: true, kind: 'number' },
      { key: 'avg', label: 'Avg per connected', default: true },
      { key: 'first', label: 'First call', default: true, kind: 'datetime' },
      { key: 'last', label: 'Last call', default: true, kind: 'datetime' },
      { key: 'lastSync', label: 'Last synced', default: true, kind: 'datetime' },
      { key: 'flag', label: 'Sync warning', default: true, kind: 'long' },
    ];
    const peopleRows: Record<string, Cell>[] = [
      ...report.people.map((p) => ({
        person: p.fullName,
        role: ROLE_WORDS[p.role],
        talk: talkWords(p.totals.talkSeconds),
        talkSeconds: p.totals.talkSeconds,
        calls: p.totals.calls,
        connected: p.totals.connected,
        avg: talkWords(p.totals.avgConnectedSeconds),
        first: indiaDateTime(p.totals.firstCallAt),
        last: indiaDateTime(p.totals.lastCallAt),
        lastSync: p.lastSyncAt ? indiaDateTime(p.lastSyncAt) : 'Never',
        flag: p.flagText,
      })),
      {
        person: 'Team total',
        role: null,
        talk: talkWords(report.totals.talkSeconds),
        talkSeconds: report.totals.talkSeconds,
        calls: report.totals.calls,
        connected: report.totals.connected,
        avg: talkWords(report.totals.avgConnectedSeconds),
        first: indiaDateTime(report.totals.firstCallAt),
        last: indiaDateTime(report.totals.lastCallAt),
        lastSync: null,
        flag: null,
      },
    ];

    const callColumns: ExportColumn[] = [
      { key: 'person', label: 'Person', default: true },
      { key: 'date', label: 'Date', default: true },
      { key: 'time', label: 'Time', default: true },
      { key: 'direction', label: 'Direction', default: true },
      { key: 'duration', label: 'Duration', default: true },
      { key: 'durationSeconds', label: 'Duration (seconds)', default: true, kind: 'number' },
      { key: 'lead', label: 'Lead', default: true },
      { key: 'phone', label: 'Phone', default: true, kind: 'phone' },
      { key: 'outcome', label: 'Outcome', default: true },
    ];
    let callRows: Record<string, Cell>[] = [];
    if (wantCalls && ids.length) {
      const calls = await this.prisma.deviceCall.findMany({
        where: { userId: { in: ids }, startedAt: { gte: range.start, lt: range.end } },
        orderBy: [{ startedAt: 'asc' }],
        select: { startedAt: true, direction: true, durationSeconds: true, phone: true, user: { select: { fullName: true } }, lead: { select: { name: true } }, callLog: { select: { outcome: true } } },
      });
      callRows = calls.map((c) => ({
        person: c.user.fullName,
        date: businessDate(c.startedAt),
        time: indiaTime(c.startedAt),
        direction: DIRECTION_WORDS[c.direction],
        duration: talkWords(c.durationSeconds),
        durationSeconds: c.durationSeconds,
        lead: c.lead?.name ?? (c.lead ? 'Unnamed lead' : null),
        phone: c.phone,
        outcome: c.callLog ? outcomeWords(c.callLog.outcome) : null,
      }));
    }

    const span = report.from === report.to ? report.from : `${report.from}-to-${report.to}`;
    const fileName = dto.format === 'csv' ? `precon-talk-time-${table}-${span}.csv` : `precon-talk-time-${span}.xlsx`;
    const body =
      dto.format === 'csv'
        ? table === 'people'
          ? toCsv(peopleColumns, peopleRows)
          : table === 'calls'
            ? toCsv(callColumns, callRows)
            : toCsv(dayColumns, dayRows)
        : await toXlsxSheets(
            [
              { name: 'Day by day', columns: dayColumns, rows: dayRows },
              { name: 'Per person', columns: peopleColumns, rows: peopleRows },
              { name: 'Calls', columns: callColumns, rows: callRows },
            ],
            `Precon talk-time ${span}`,
          );
    const rows = dto.format === 'csv' ? (table === 'people' ? peopleRows.length : table === 'calls' ? callRows.length : dayRows.length) : dayRows.length;

    await this.prisma.userAuditEvent.create({
      data: {
        targetUserId: user.id,
        targetName: user.fullName,
        targetEmail: user.email,
        actorId: user.id,
        actorName: user.fullName,
        action: 'TALK_TIME_EXPORTED',
        message: `Exported talk-time for ${report.people.length} ${report.people.length === 1 ? 'person' : 'people'} (${report.from} to ${report.to}) as ${dto.format === 'csv' ? `CSV (${table})` : 'Excel'}`,
        details: {
          rows,
          calls: callRows.length,
          format: dto.format,
          table: dto.format === 'csv' ? table : 'days+people+calls',
          from: report.from,
          to: report.to,
          role: dto.role ?? 'all',
          people: dto.personIds?.length ? report.people.map((p) => p.fullName) : 'everyone in the role',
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

