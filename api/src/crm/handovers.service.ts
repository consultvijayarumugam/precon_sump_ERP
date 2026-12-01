import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS } from '../access-control/permission-catalog.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { HandoverQueryDto } from './dto/handover.dto.js';
import { buildHandoverView, daysSince, type HandoverBaseRow } from './handover-view.js';
import { remarksOf } from './lead-remarks.js';
import { dayRangeFilter, leadScope, leadSearchWhere } from './lead-scope.js';

/**
 * "Handed over by me": every lead a telecaller qualified and handed to sales
 * (leads.qualified_by_id), even though the salesperson owns it now. Read-only: it
 * only lists them. Opening one goes through the normal lead page and its rules, so
 * what a telecaller may change after handover stays exactly as before.
 */
@Injectable()
export class HandoversService {
  constructor(private readonly prisma: PrismaService) {}

  /** Telecallers see only their own handovers; an admin (leads.read_all) any telecaller's, or everyone's. */
  private whose(user: AuthenticatedUser, telecallerId?: string): string | null {
    if (user.permissions.includes(PERMISSIONS.LEADS_READ_ALL)) return telecallerId ?? null;
    if (telecallerId && telecallerId !== user.id) {
      throw new ForbiddenException("You can only see the leads you handed over yourself");
    }
    return user.id;
  }

  async view(user: AuthenticatedUser, query: HandoverQueryDto) {
    const telecallerId = this.whose(user, query.telecallerId);
    const where: Prisma.LeadWhereInput = {
      AND: [
        // Never wider than what the user may already see.
        leadScope(user),
        { qualifiedById: telecallerId ?? { not: null }, qualifiedAt: { not: null, ...dayRangeFilter(query.from, query.to) } },
        leadSearchWhere(query.search),
      ],
    };
    const leads = await this.prisma.lead.findMany({
      where,
      select: {
        id: true,
        qualifiedAt: true,
        qualifiedById: true,
        status: true,
        stageId: true,
        constructionStageId: true,
        assignedTo: { select: { id: true, fullName: true } },
      },
    });
    const touched = await this.touched(leads.map((l) => l.id));
    const base: HandoverBaseRow[] = leads.map((l) => ({
      id: l.id,
      qualifiedAt: l.qualifiedAt!,
      status: l.status,
      stageId: l.stageId,
      constructionStageId: l.constructionStageId,
      salesperson: l.assignedTo,
      touched: touched.has(l.id),
    }));
    const view = buildHandoverView(base, query);

    const start = (query.page - 1) * query.pageSize;
    const pageRows = view.rows.slice(start, start + query.pageSize);
    const details = await this.prisma.lead.findMany({
      where: { id: { in: pageRows.map((r) => r.id) } },
      select: {
        id: true,
        name: true,
        phone: true,
        city: true,
        status: true,
        stage: { select: { id: true, name: true, kind: true, phase: true, isActive: true } },
        constructionStage: { select: { id: true, name: true, isActive: true } },
        assignedTo: { select: { id: true, fullName: true } },
        qualifiedAt: true,
        qualifiedBy: { select: { id: true, fullName: true } },
        closedAt: true,
        followUps: { where: { completedAt: null }, orderBy: { scheduledAt: 'asc' }, take: 1, select: { scheduledAt: true } },
        sharedNotes: { orderBy: { createdAt: 'desc' }, take: 1, select: { body: true, createdAt: true, author: { select: { fullName: true } } } },
        calls: { where: { note: { not: null } }, orderBy: { calledAt: 'desc' }, take: 1, select: { note: true, outcome: true, calledAt: true, caller: { select: { fullName: true } } } },
      },
    });
    const byId = new Map(details.map((d) => [d.id, d]));
    const now = new Date();
    const items = pageRows.flatMap((r) => {
      const d = byId.get(r.id);
      if (!d) return [];
      const { followUps, sharedNotes, calls, ...lead } = d;
      const latest = remarksOf({ notes: sharedNotes, calls })[0] ?? null;
      return [
        {
          ...lead,
          nextFollowUpAt: followUps[0]?.scheduledAt ?? null,
          latestRemark: latest ? { text: latest.text, at: latest.at, author: latest.author } : null,
          daysSinceHandover: daysSince(r.qualifiedAt, now),
          touched: r.touched,
        },
      ];
    });

    return {
      telecaller: telecallerId ? await this.prisma.user.findUnique({ where: { id: telecallerId }, select: { id: true, fullName: true } }) : null,
      total: view.rows.length,
      page: query.page,
      pageSize: query.pageSize,
      items,
      // Per salesperson (the chips and the summary): under every filter but the salesperson.
      salespeople: view.salespeople,
      // Per lead status / construction stage, under every filter but that one.
      stages: view.stages,
      construction: view.construction,
    };
  }

  /** Admin: everyone who has handed leads to sales, with how many, for the "whose" picker. */
  async telecallers() {
    const rows = await this.prisma.lead.groupBy({
      by: ['qualifiedById'],
      where: { qualifiedById: { not: null }, qualifiedAt: { not: null } },
      orderBy: { qualifiedById: 'asc' },
      _count: { _all: true },
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: rows.map((r) => r.qualifiedById!) } },
      select: { id: true, fullName: true, isActive: true, role: { select: { name: true } } },
    });
    const count = new Map(rows.map((r) => [r.qualifiedById, (r._count as { _all: number })._all]));
    return users
      .map((u) => ({ ...u, handedOver: count.get(u.id) ?? 0 }))
      .sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.fullName.localeCompare(b.fullName));
  }

  /**
   * Leads someone other than the telecaller who handed them over has worked since the
   * handover (a call, note, voice note, follow-up, status or detail change, WhatsApp).
   * Reassigning it doesn't count as working it.
   */
  private async touched(leadIds: string[]): Promise<Set<string>> {
    if (leadIds.length === 0) return new Set();
    const rows = await this.prisma.$queryRaw<{ lead_id: string }[]>`
      SELECT DISTINCT a.lead_id::text AS lead_id
      FROM lead_activities a
      JOIN leads l ON l.id = a.lead_id
      WHERE a.lead_id = ANY(${leadIds}::uuid[])
        AND a.created_at > l.qualified_at
        AND a.user_id IS DISTINCT FROM l.qualified_by_id
        AND a.type NOT IN ('ASSIGNED', 'HANDED_OVER')`;
    return new Set(rows.map((r) => r.lead_id));
  }
}
