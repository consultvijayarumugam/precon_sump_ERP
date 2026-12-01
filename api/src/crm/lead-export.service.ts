import { BadRequestException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NOT_KNOWN } from '../pipeline/construction-stages.service.js';
import { SOURCE_LABELS } from '../reports/reports.service.js';
import type { ExportLeadsDto } from './dto/lead.dto.js';
import { STATUS_WORDS } from './lead-history.js';
import { pickColumns, toCsv, toXlsx, type Cell } from './lead-export-columns.js';
import { formatRemark, formatWhen, outcomeWords, remarksOf } from './lead-remarks.js';
import { leadScope } from './lead-scope.js';
import { LeadsService } from './leads.service.js';

/** One file at a time stays a sensible size; narrow the filters for more. */
export const EXPORT_MAX_ROWS = 10_000;

const FILTER_KEYS = ['status', 'stageId', 'constructionStageId', 'source', 'productInterest', 'assignedToId', 'search', 'createdFrom', 'createdTo', 'wonFrom', 'wonTo'] as const;

const when = (d: Date | null | undefined) => (d ? formatWhen(d) : null);

/**
 * Admin lead export (leads.export): every lead matching the Leads list's filters, or only
 * the ticked rows, with the chosen columns, as Excel or CSV. Each export is written to the
 * admin's account history: who, when, the filters, how many rows, which format.
 */
@Injectable()
export class LeadExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
  ) {}

  /** The filters actually in use (for the audit record and the file name). */
  static usedFilters(dto: ExportLeadsDto): Record<string, string> {
    return Object.fromEntries(FILTER_KEYS.filter((k) => dto[k] !== undefined && dto[k] !== '').map((k) => [k, String(dto[k])]));
  }

  async export(user: AuthenticatedUser, dto: ExportLeadsDto) {
    const selected = Boolean(dto.ids?.length);
    const where: Prisma.LeadWhereInput = selected
      ? { AND: [leadScope(user), { id: { in: dto.ids } }] }
      : this.leads.listWhere(user, { ...dto, page: 1, pageSize: 1 });
    const count = await this.prisma.lead.count({ where });
    if (count === 0) throw new BadRequestException('No leads match, so there is nothing to export');
    if (count > EXPORT_MAX_ROWS) {
      throw new BadRequestException(`That's ${count} leads; one export can hold up to ${EXPORT_MAX_ROWS}. Narrow the filters (dates, status) and export in parts.`);
    }

    const columns = pickColumns(dto.columns);
    const wants = new Set(columns.map((c) => c.key));
    const needRemarks = wants.has('latestRemark') || wants.has('allRemarks');
    const leads = await this.prisma.lead.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        phone: true,
        email: true,
        city: true,
        source: true,
        sourceDetail: true,
        productInterest: true,
        sumpSizeLitres: true,
        status: true,
        notes: true,
        stage: { select: { name: true } },
        constructionStage: { select: { name: true } },
        assignedTo: { select: { fullName: true } },
        telecaller: { select: { fullName: true } },
        qualifiedAt: true,
        qualifiedBy: { select: { fullName: true } },
        closedAt: true,
        createdAt: true,
        followUps: { where: { completedAt: null }, orderBy: { scheduledAt: 'asc' }, take: 1, select: { scheduledAt: true } },
        calls: { orderBy: { calledAt: 'desc' }, take: 1, select: { calledAt: true, outcome: true } },
        sharedNotes: { orderBy: { createdAt: 'desc' }, take: needRemarks ? undefined : 0, select: { body: true, createdAt: true, author: { select: { fullName: true } } } },
        _count: { select: { calls: true, voiceNotes: true } },
      },
    });
    // Call notes are remarks too; fetched once for all the leads rather than per lead.
    const callNotes = needRemarks
      ? await this.prisma.callLog.findMany({
          where: { leadId: { in: leads.map((l) => l.id) }, note: { not: null } },
          select: { leadId: true, note: true, outcome: true, calledAt: true, caller: { select: { fullName: true } } },
        })
      : [];
    const notesByLead = new Map<string, typeof callNotes>();
    for (const c of callNotes) notesByLead.set(c.leadId, [...(notesByLead.get(c.leadId) ?? []), c]);

    const rows = leads.map((l): Record<string, Cell> => {
      const remarks = needRemarks ? remarksOf({ notes: l.sharedNotes, calls: notesByLead.get(l.id) ?? [] }) : [];
      const handedOver = Boolean(l.qualifiedAt);
      const lastCall = l.calls[0];
      return {
        name: l.name,
        phone: l.phone,
        city: l.city,
        product: l.productInterest === 'SUMP' ? 'Sump' : l.productInterest === 'MICROBES' ? 'Microbes' : null,
        sumpSize: l.sumpSizeLitres,
        source: SOURCE_LABELS[l.source],
        leadStatus: l.stage?.name ?? STATUS_WORDS[l.status],
        constructionStage: l.constructionStage?.name ?? NOT_KNOWN,
        // Who worked it as the telecaller; a lead not yet handed over is with its telecaller.
        telecaller: l.telecaller?.fullName ?? (handedOver ? null : (l.assignedTo?.fullName ?? null)),
        salesperson: handedOver ? (l.assignedTo?.fullName ?? null) : null,
        handedOverAt: when(l.qualifiedAt),
        createdAt: when(l.createdAt),
        lastCallAt: when(lastCall?.calledAt),
        lastCallOutcome: lastCall ? outcomeWords(lastCall.outcome) : null,
        nextFollowUpAt: when(l.followUps[0]?.scheduledAt),
        latestRemark: remarks[0] ? formatRemark(remarks[0]) : null,
        // Oldest first, one per line, so it reads like the thread.
        allRemarks: remarks.length ? [...remarks].reverse().map(formatRemark).join('\n') : null,
        callCount: l._count.calls,
        voiceNoteCount: l._count.voiceNotes,
        closedAt: l.status === 'WON' || l.status === 'LOST' ? when(l.closedAt) : null,
        email: l.email,
        sourceDetail: l.sourceDetail,
        handedOverBy: l.qualifiedBy?.fullName ?? null,
        leadNotes: l.notes,
        leadId: l.id,
      };
    });

    const stamp = new Date().toLocaleDateString('en-CA', { timeZone: process.env.BUSINESS_TIMEZONE ?? 'Asia/Kolkata' });
    const fileName = `precon-leads-${stamp}-${rows.length}.${dto.format}`;
    const body = dto.format === 'csv' ? toCsv(columns, rows) : await toXlsx(columns, rows, `Precon leads ${stamp}`);

    const filters = LeadExportService.usedFilters(dto);
    const how = selected ? 'ticked rows' : Object.keys(filters).length ? 'filtered list' : 'all leads';
    await this.prisma.userAuditEvent.create({
      data: {
        targetUserId: user.id,
        targetName: user.fullName,
        targetEmail: user.email,
        actorId: user.id,
        actorName: user.fullName,
        action: 'LEADS_EXPORTED',
        message: `Exported ${rows.length} lead${rows.length === 1 ? '' : 's'} as ${dto.format === 'csv' ? 'CSV' : 'Excel'} (${how})`,
        details: {
          rows: rows.length,
          format: dto.format,
          mode: selected ? 'selected' : 'filters',
          filters,
          columns: columns.map((c) => c.key),
        },
      },
    });

    return {
      body,
      fileName,
      contentType: dto.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      rows: rows.length,
    };
  }
}
