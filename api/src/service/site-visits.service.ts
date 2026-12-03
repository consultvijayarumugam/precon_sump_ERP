import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AccessControlService } from '../access-control/access-control.service.js';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS } from '../access-control/permission-catalog.js';
import { toCsv, toXlsxSheets, type Cell, type ExportColumn } from '../crm/lead-export-columns.js';
import { buildVisitReport, dayLabel, dayRange, indiaDateTime, indiaTime } from '../reports/day-reports.js';
import { dateOnly, formatOrderNumber, parseDateOnly } from '../finance/finance-utils.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CreateSiteVisitDto,
  CreateSiteVisitTagDto,
  ExportSiteVisitsDto,
  ListSiteVisitsQueryDto,
  UpdateSiteVisitDto,
  UpdateSiteVisitTagDto,
} from './dto/service.dto.js';

const TAG_SELECT = { id: true, name: true, description: true, color: true, isActive: true } satisfies Prisma.SiteVisitTagSelect;

const VISIT_SELECT = {
  id: true,
  visitDate: true,
  customerName: true,
  siteAddress: true,
  purpose: true,
  notes: true,
  createdAt: true,
  // GPS check-in ("I'm at site"): one reading, shown as a pin on an OSM map.
  latitude: true,
  longitude: true,
  accuracyMeters: true,
  checkedInAt: true,
  lead: { select: { id: true, name: true, phone: true, city: true } },
  person: { select: { id: true, fullName: true } },
  createdBy: { select: { id: true, fullName: true } },
  tags: { orderBy: { name: 'asc' }, select: TAG_SELECT },
  installation: {
    select: { id: true, status: true, salesOrder: { select: { orderNumber: true } } },
  },
} satisfies Prisma.SiteVisitSelect;

type VisitRow = Prisma.SiteVisitGetPayload<{ select: typeof VISIT_SELECT }>;

const serializeVisit = (v: VisitRow) => ({
  ...v,
  visitDate: dateOnly(v.visitDate),
  installation: v.installation
    ? {
        id: v.installation.id,
        status: v.installation.status,
        orderNumberLabel: formatOrderNumber(v.installation.salesOrder.orderNumber),
      }
    : null,
});

@Injectable()
export class SiteVisitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessControl: AccessControlService,
  ) {}

  // --- Tags (admin-managed list) -------------------------------------------

  async listTags(includeInactive: boolean) {
    const tags = await this.prisma.siteVisitTag.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      select: { ...TAG_SELECT, _count: { select: { visits: true } } },
    });
    return tags.map(({ _count, ...t }) => ({ ...t, visitCount: _count.visits }));
  }

  async createTag(dto: CreateSiteVisitTagDto) {
    await this.ensureTagNameFree(dto.name);
    return this.prisma.siteVisitTag.create({
      data: { name: dto.name, description: dto.description || null, color: dto.color ?? 'slate' },
      select: TAG_SELECT,
    });
  }

  async updateTag(id: string, dto: UpdateSiteVisitTagDto) {
    await this.ensureTag(id);
    if (dto.name) await this.ensureTagNameFree(dto.name, id);
    return this.prisma.siteVisitTag.update({
      where: { id },
      data: {
        name: dto.name,
        description: dto.description === undefined ? undefined : dto.description || null,
        color: dto.color,
        isActive: dto.isActive,
      },
      select: TAG_SELECT,
    });
  }

  /** Unused tags are deleted; tags already on visits must be retired instead. */
  async deleteTag(id: string) {
    await this.ensureTag(id);
    const used = await this.prisma.siteVisit.count({ where: { tags: { some: { id } } } });
    if (used > 0) {
      throw new ConflictException(`Tag is on ${used} visit(s); retire it (isActive=false) instead of deleting`);
    }
    await this.prisma.siteVisitTag.delete({ where: { id } });
  }

  // --- Visits ----------------------------------------------------------------

  /** The filters shared by the list, the report and the export. */
  private where(query: ListSiteVisitsQueryDto): Prisma.SiteVisitWhereInput {
    return {
      AND: [
        query.personId ? { personId: query.personId } : {},
        query.personIds?.length ? { personId: { in: query.personIds } } : {},
        query.tagId ? { tags: { some: { id: query.tagId } } } : {},
        {
          visitDate: {
            gte: query.from ? parseDateOnly(query.from) : undefined,
            lte: query.to ? parseDateOnly(query.to) : undefined,
          },
        },
      ],
    };
  }

  async list(query: ListSiteVisitsQueryDto) {
    const visits = await this.prisma.siteVisit.findMany({
      where: this.where(query),
      orderBy: [{ visitDate: 'desc' }, { checkedInAt: 'desc' }, { createdAt: 'desc' }],
      take: 2000,
      select: VISIT_SELECT,
    });
    return visits.map(serializeVisit);
  }

  /**
   * Admin summary for a range (India days): per salesperson the visits, how many had a GPS
   * check-in, distinct leads visited, first and last check-in; and a person x day grid with
   * zeros, so missed days show. Salespeople are always listed (unless people are picked),
   * plus anyone else with visits in the range. `salespeople` feeds the people filter.
   */
  async report(query: ListSiteVisitsQueryDto) {
    const range = dayRange(query.from, query.to);
    const scoped = { ...query, from: range.from, to: range.to };
    const picked = [...(query.personIds ?? []), ...(query.personId ? [query.personId] : [])];
    const [visits, sales, visitorsInRange] = await Promise.all([
      this.prisma.siteVisit.findMany({
        where: this.where(scoped),
        select: { personId: true, visitDate: true, leadId: true, latitude: true, checkedInAt: true, person: { select: { fullName: true } } },
      }),
      this.accessControl.activeUsersWithAnyTag([PERMISSIONS.LEADS_RECEIVE_QUALIFIED]),
      this.prisma.siteVisit.findMany({
        where: this.where({ ...scoped, personIds: undefined, personId: query.personId }),
        distinct: ['personId'],
        select: { person: { select: { id: true, fullName: true } } },
      }),
    ]);
    const salespeople = new Map<string, { id: string; fullName: string }>();
    for (const p of sales) salespeople.set(p.id, { id: p.id, fullName: p.fullName });
    for (const v of visitorsInRange) salespeople.set(v.person.id, v.person);
    if (query.personId) for (const id of [...salespeople.keys()]) if (id !== query.personId) salespeople.delete(id);

    const listed = picked.length
      ? await this.prisma.user.findMany({ where: { id: { in: picked } }, select: { id: true, fullName: true } })
      : [...salespeople.values()];
    const report = buildVisitReport(
      range.days,
      listed,
      visits.map((v) => ({
        personId: v.personId,
        personName: v.person.fullName,
        visitDate: dateOnly(v.visitDate),
        leadId: v.leadId,
        hasGps: v.latitude !== null,
        checkedInAt: v.checkedInAt,
      })),
    );
    return {
      from: range.from,
      to: range.to,
      ...report,
      salespeople: [...salespeople.values()].sort((a, b) => a.fullName.localeCompare(b.fullName)),
    };
  }

  /**
   * Excel (three sheets: visits, summary, day by day) or CSV (one of them) for the same
   * filters as the page. Every export is written to the admin's account history.
   */
  async export(user: AuthenticatedUser, dto: ExportSiteVisitsDto) {
    const report = await this.report(dto);
    const visits = await this.list({ ...dto, from: report.from, to: report.to });
    if (visits.length > 10_000) throw new BadRequestException('More than 10,000 visits; pick a shorter range');

    const visitColumns: ExportColumn[] = [
      { key: 'date', label: 'Date', default: true },
      { key: 'checkedInAt', label: 'Check-in time', default: true },
      { key: 'person', label: 'Salesperson', default: true },
      { key: 'customer', label: 'Lead / customer', default: true },
      { key: 'phone', label: 'Lead phone', default: true, kind: 'phone' },
      { key: 'address', label: 'Site / address', default: true, kind: 'long' },
      { key: 'latitude', label: 'Latitude', default: true, kind: 'number' },
      { key: 'longitude', label: 'Longitude', default: true, kind: 'number' },
      { key: 'accuracy', label: 'GPS accuracy (m)', default: true, kind: 'number' },
      { key: 'map', label: 'Map link', default: true },
      { key: 'note', label: 'Note', default: true, kind: 'long' },
      { key: 'purpose', label: 'Purpose', default: true },
      { key: 'tags', label: 'Tags', default: true },
    ];
    const visitRows = visits.map((v): Record<string, Cell> => ({
      date: v.visitDate,
      checkedInAt: indiaTime(v.checkedInAt),
      person: v.person.fullName,
      customer: v.lead?.name ?? v.customerName,
      phone: v.lead?.phone ?? null,
      address: v.siteAddress,
      latitude: v.latitude,
      longitude: v.longitude,
      accuracy: v.accuracyMeters,
      map: v.latitude !== null && v.longitude !== null ? `https://www.openstreetmap.org/?mlat=${v.latitude}&mlon=${v.longitude}#map=17/${v.latitude}/${v.longitude}` : null,
      note: v.notes,
      purpose: v.purpose,
      tags: v.tags.map((t) => t.name).join(', ') || null,
    }));

    const summaryColumns: ExportColumn[] = [
      { key: 'person', label: 'Salesperson', default: true },
      { key: 'total', label: 'Visits', default: true, kind: 'number' },
      { key: 'withGps', label: 'With GPS check-in', default: true, kind: 'number' },
      { key: 'distinctLeads', label: 'Distinct leads visited', default: true, kind: 'number' },
      { key: 'first', label: 'First check-in', default: true, kind: 'datetime' },
      { key: 'last', label: 'Last check-in', default: true, kind: 'datetime' },
    ];
    const summaryRows: Record<string, Cell>[] = [
      ...report.people.map((p) => ({
        person: p.fullName,
        total: p.total,
        withGps: p.withGps,
        distinctLeads: p.distinctLeads,
        first: indiaDateTime(p.firstCheckInAt),
        last: indiaDateTime(p.lastCheckInAt),
      })),
      { person: 'Total', total: report.total, withGps: report.withGps, distinctLeads: report.distinctLeads, first: null, last: null },
    ];

    const dayColumns: ExportColumn[] = [
      { key: 'person', label: 'Salesperson', default: true },
      ...report.days.map((d): ExportColumn => ({ key: d, label: dayLabel(d), default: true, kind: 'number' })),
      { key: 'total', label: 'Total', default: true, kind: 'number' },
    ];
    const dayRows: Record<string, Cell>[] = [
      ...report.people.map((p) => ({ person: p.fullName, ...Object.fromEntries(report.days.map((d, i) => [d, p.byDay[i]])), total: p.total })),
      { person: 'Total', ...Object.fromEntries(report.days.map((d, i) => [d, report.dayTotals[i]])), total: report.total },
    ];

    const table = dto.table ?? 'visits';
    const span = report.from === report.to ? report.from : `${report.from}-to-${report.to}`;
    const fileName = dto.format === 'csv' ? `precon-site-visits-${table}-${span}.csv` : `precon-site-visits-${span}.xlsx`;
    const body =
      dto.format === 'csv'
        ? table === 'summary'
          ? toCsv(summaryColumns, summaryRows)
          : table === 'days'
            ? toCsv(dayColumns, dayRows)
            : toCsv(visitColumns, visitRows)
        : await toXlsxSheets(
            [
              { name: 'Visits', columns: visitColumns, rows: visitRows },
              { name: 'Summary', columns: summaryColumns, rows: summaryRows },
              { name: 'Day by day', columns: dayColumns, rows: dayRows },
            ],
            `Precon site visits ${span}`,
          );

    const people = report.people.filter((p) => dto.personIds?.includes(p.id) || dto.personId === p.id).map((p) => p.fullName);
    await this.prisma.userAuditEvent.create({
      data: {
        targetUserId: user.id,
        targetName: user.fullName,
        targetEmail: user.email,
        actorId: user.id,
        actorName: user.fullName,
        action: 'SITE_VISITS_EXPORTED',
        message: `Exported ${visitRows.length} site visit${visitRows.length === 1 ? '' : 's'} (${report.from} to ${report.to}) as ${dto.format === 'csv' ? `CSV (${table})` : 'Excel'}`,
        details: {
          rows: visitRows.length,
          format: dto.format,
          table: dto.format === 'csv' ? table : 'visits+summary+days',
          from: report.from,
          to: report.to,
          people: people.length ? people : 'all salespeople',
          ...(dto.tagId ? { tagId: dto.tagId } : {}),
        },
      },
    });
    return {
      body,
      fileName,
      contentType: dto.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      rows: visitRows.length,
    };
  }

  async findOne(id: string) {
    const visit = await this.prisma.siteVisit.findUnique({ where: { id }, select: VISIT_SELECT });
    if (!visit) throw new NotFoundException('Site visit not found');
    return serializeVisit(visit);
  }

  async create(user: AuthenticatedUser, dto: CreateSiteVisitDto) {
    const personId = dto.personId ?? user.id;
    await this.ensureActiveUser(personId);
    await this.ensureTagsUsable(dto.tagIds, []);
    if (dto.installationId) await this.ensureInstallation(dto.installationId);

    const visit = await this.prisma.siteVisit.create({
      data: {
        visitDate: parseDateOnly(dto.visitDate),
        personId,
        customerName: dto.customerName,
        siteAddress: dto.siteAddress,
        purpose: dto.purpose,
        notes: dto.notes || null,
        installationId: dto.installationId ?? null,
        tags: { connect: dto.tagIds.map((id) => ({ id })) },
        createdById: user.id,
      },
      select: { id: true },
    });
    return this.findOne(visit.id);
  }

  async update(id: string, dto: UpdateSiteVisitDto) {
    const existing = await this.prisma.siteVisit.findUnique({
      where: { id },
      select: { tags: { select: { id: true } } },
    });
    if (!existing) throw new NotFoundException('Site visit not found');
    if (dto.personId) await this.ensureActiveUser(dto.personId);
    if (dto.installationId) await this.ensureInstallation(dto.installationId);
    if (dto.tagIds) {
      // Retired tags may stay on a visit that already had them, but can't be newly added.
      await this.ensureTagsUsable(dto.tagIds, existing.tags.map((t) => t.id));
    }

    await this.prisma.siteVisit.update({
      where: { id },
      data: {
        visitDate: dto.visitDate ? parseDateOnly(dto.visitDate) : undefined,
        personId: dto.personId,
        customerName: dto.customerName,
        siteAddress: dto.siteAddress,
        purpose: dto.purpose,
        notes: dto.notes === undefined ? undefined : dto.notes || null,
        installationId: dto.installationId === undefined ? undefined : dto.installationId,
        tags: dto.tagIds ? { set: dto.tagIds.map((tagId) => ({ id: tagId })) } : undefined,
      },
    });
    return this.findOne(id);
  }

  /** Anyone active can be recorded as the visitor (sales, supervisor, technician…). */
  people() {
    return this.prisma.user.findMany({
      where: { isActive: true },
      orderBy: { fullName: 'asc' },
      select: { id: true, fullName: true, role: { select: { name: true } } },
    });
  }

  private async ensureTagsUsable(tagIds: string[], alreadyOnVisit: string[]) {
    if (tagIds.length === 0) return;
    const tags = await this.prisma.siteVisitTag.findMany({
      where: { id: { in: tagIds } },
      select: { id: true, name: true, isActive: true },
    });
    if (tags.length !== tagIds.length) throw new BadRequestException('Unknown site-visit tag');
    const retired = tags.filter((t) => !t.isActive && !alreadyOnVisit.includes(t.id));
    if (retired.length > 0) {
      throw new BadRequestException(`Retired tag(s) can't be added: ${retired.map((t) => t.name).join(', ')}`);
    }
  }

  private async ensureTag(id: string) {
    const found = await this.prisma.siteVisitTag.count({ where: { id } });
    if (!found) throw new NotFoundException('Site-visit tag not found');
  }

  private async ensureTagNameFree(name: string, exceptId?: string) {
    const clash = await this.prisma.siteVisitTag.findUnique({ where: { name }, select: { id: true } });
    if (clash && clash.id !== exceptId) throw new ConflictException(`A tag named "${name}" already exists`);
  }

  private async ensureActiveUser(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: { isActive: true } });
    if (!user?.isActive) throw new BadRequestException('Person not found or inactive');
  }

  private async ensureInstallation(id: string) {
    const found = await this.prisma.installation.count({ where: { id } });
    if (!found) throw new BadRequestException('Installation not found');
  }
}
