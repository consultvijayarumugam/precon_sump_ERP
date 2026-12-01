import { leadLabel } from '../crm/lead-label.js';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS } from '../access-control/permission-catalog.js';
import { leadScope } from '../crm/lead-scope.js';
import { CallOutcome, FollowUpOutcome, LeadStatus, Prisma } from '../generated/prisma/client.js';
import { LeadAssignmentService, ROTATIONS } from '../intake/lead-assignment.service.js';
import { recordActivity, STATUS_WORDS, when } from '../crm/lead-history.js';
import { notifyLeadAssigned, notifyLeadHandedOver } from '../notifications/notify.js';
import { StagesService } from '../pipeline/stages.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CallUpdateDto, LogCallDto, NextCallbackDto, QualifyLeadDto } from './dto/workflow.dto.js';
import { linkCalls } from './call-link.js';
import { ConstructionStagesService, NOT_KNOWN } from '../pipeline/construction-stages.service.js';

/** Outcomes that end the lead: it's closed as Lost and leaves the worklist. */
export const CLOSING_OUTCOMES: CallOutcome[] = ['NOT_INTERESTED', 'WRONG_NUMBER'];

/** How a call outcome reads on the follow-up it completes. */
const FOLLOW_UP_OUTCOME: Record<CallOutcome, FollowUpOutcome> = {
  NO_ANSWER: 'NO_ANSWER',
  BUSY: 'NO_ANSWER',
  CALL_BACK: 'CALL_BACK',
  INTERESTED: 'INTERESTED',
  NOT_INTERESTED: 'NOT_INTERESTED',
  WRONG_NUMBER: 'OTHER',
};

/** How far back an outcome can be dated (an incoming call found in the phone's call log). */
const CALLED_AT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const OUTCOME_TEXT: Record<CallOutcome, string> = {
  NO_ANSWER: 'No answer',
  BUSY: 'Busy',
  CALL_BACK: 'Call back',
  INTERESTED: 'Interested',
  NOT_INTERESTED: 'Not interested',
  WRONG_NUMBER: 'Wrong number',
};

/**
 * Leads still being worked (not Won or Lost), whatever stage they're in. Worklists
 * and dashboards are "assigned to me and open": the stage is only a label.
 */
export const OPEN_STATUSES: LeadStatus[] = ['NEW', 'CONTACTED', 'QUALIFIED', 'QUOTED'];

/**
 * The telecaller's quick actions (also open to sales on their own leads):
 * log a call, set the next callback, and qualify + hand over to sales.
 * Callbacks are ordinary follow-ups, so the follow-up list and calendar show them.
 */
@Injectable()
export class LeadActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assignment: LeadAssignmentService,
    private readonly stages: StagesService,
    private readonly construction: ConstructionStagesService,
  ) {}

  /**
   * Records a call. If you own the lead, its pending callback counts as done
   * (with this outcome); a new one can be set in the same step. A first call moves New to
   * Contacted; "not interested" and "wrong number" close the lead as Lost.
   */
  async logCall(user: AuthenticatedUser, leadId: string, dto: LogCallDto) {
    const lead = await this.leadInScope(user, leadId);
    const now = new Date();
    if (dto.nextCallbackAt && dto.nextCallbackAt <= now) throw new BadRequestException('The next callback must be in the future');
    // An incoming call logged after the fact keeps the time it happened (a little clock skew allowed).
    if (dto.calledAt && (dto.calledAt.getTime() > now.getTime() + 5 * 60_000 || now.getTime() - dto.calledAt.getTime() > CALLED_AT_MAX_AGE_MS)) {
      throw new BadRequestException('The call time must be within the last 7 days');
    }
    const calledAt = dto.calledAt && dto.calledAt < now ? dto.calledAt : now;
    const closes = CLOSING_OUTCOMES.includes(dto.outcome);
    if (closes && dto.nextCallbackAt) throw new BadRequestException(`"${OUTCOME_TEXT[dto.outcome]}" closes the lead, so no callback is needed`);

    // Stage move: "not interested"/"wrong number" close it as Lost; a first call moves
    // New into the first active telecaller-side stage (if the admin has one switched on).
    const toStage =
      closes && lead.status !== 'WON'
        ? await this.stages.byKind('LOST')
        : lead.status === 'NEW'
          ? await this.stages.firstTelecallerStage()
          : null;
    const status: LeadStatus | undefined = toStage?.phase;

    await this.prisma.$transaction(async (tx) => {
      await tx.callLog.create({ data: { leadId, callerId: user.id, outcome: dto.outcome, note: dto.note || null, calledAt } });
      // Only the lead's current owner closes its open follow-ups by calling: a telecaller
      // calling a lead they already handed to sales mustn't tick off the salesperson's.
      if (lead.assignedToId === user.id) {
        await tx.followUp.updateMany({
          where: { leadId, completedAt: null },
          data: { completedAt: now, outcome: FOLLOW_UP_OUTCOME[dto.outcome] },
        });
      }
      if (dto.nextCallbackAt) {
        await tx.followUp.create({
          data: { leadId, scheduledAt: dto.nextCallbackAt, note: dto.note ? `Callback: ${dto.note}` : 'Callback', createdById: user.id },
        });
      }
      if (toStage && toStage.id !== lead.stageId) {
        await tx.lead.update({ where: { id: leadId }, data: { status: toStage.phase, stageId: toStage.id, closedAt: toStage.phase === 'LOST' ? now : undefined } });
      }
      const parts = [`${dto.incoming ? 'Incoming call' : 'Call'}: ${OUTCOME_TEXT[dto.outcome]}`];
      if (dto.note) parts.push(dto.note);
      if (dto.nextCallbackAt) parts.push(`next callback ${when(dto.nextCallbackAt)}`);
      const changed = Boolean(toStage && toStage.id !== lead.stageId);
      const fromName = lead.stage?.name ?? STATUS_WORDS[lead.status];
      if (changed) parts.push(`stage ${fromName} → ${toStage!.name}`);
      await recordActivity(tx, {
        leadId,
        userId: user.id,
        type: 'CALL_LOGGED',
        summary: parts.join(' · '),
        changes: changed ? [{ field: 'stage', label: 'Stage', from: fromName, to: toStage!.name }] : undefined,
        at: calledAt,
      });
    });
    const moved = Boolean(toStage && toStage.id !== lead.stageId);
    return { leadId, status: status ?? lead.status, stage: moved ? toStage!.name : (lead.stage?.name ?? null), outcome: dto.outcome };
  }

  /**
   * The after-call update sheet: one save, one transaction. Logs the call (outcome, note,
   * when the dialer opened), sets the lead status and construction stage if they were
   * changed, completes the owner's open callback and sets the next one. Every part goes in
   * the lead's history. Neither label ever changes who has the lead; changing them is for
   * the lead's owner or an admin, as on the lead page. "Not interested" / "Wrong number"
   * close it as Lost; a first call moves New on, unless a status was picked. The phone's
   * record of the call (duration) is attached when call sync has it, now or later.
   */
  async callUpdate(user: AuthenticatedUser, leadId: string, dto: CallUpdateDto) {
    const lead = await this.prisma.lead.findFirst({
      where: { AND: [{ id: leadId }, leadScope(user)] },
      select: {
        id: true,
        phone: true,
        status: true,
        stageId: true,
        stage: { select: { name: true } },
        constructionStageId: true,
        constructionStage: { select: { name: true } },
        assignedToId: true,
        assignedTo: { select: { fullName: true } },
        salesOrder: { select: { status: true } },
      },
    });
    if (!lead) throw new NotFoundException('Lead not found');
    const now = new Date();
    if (dto.nextCallbackAt && dto.nextCallbackAt <= now) throw new BadRequestException('The next callback must be in the future');
    if (dto.calledAt && (dto.calledAt.getTime() > now.getTime() + 5 * 60_000 || now.getTime() - dto.calledAt.getTime() > CALLED_AT_MAX_AGE_MS)) {
      throw new BadRequestException('The call time must be within the last 7 days');
    }
    const calledAt = dto.calledAt && dto.calledAt < now ? dto.calledAt : now;
    const closes = CLOSING_OUTCOMES.includes(dto.outcome);
    if (closes && dto.nextCallbackAt) throw new BadRequestException(`"${OUTCOME_TEXT[dto.outcome]}" closes the lead, so no callback is needed`);

    // Picked by the person (the sheet sends them only when changed; the same value = unchanged).
    const pickedStage = dto.stageId !== undefined && dto.stageId !== lead.stageId;
    const pickedConstruction = dto.constructionStageId !== undefined && dto.constructionStageId !== lead.constructionStageId;
    if ((pickedStage || pickedConstruction) && !user.permissions.includes(PERMISSIONS.LEADS_READ_ALL) && lead.assignedToId !== user.id) {
      throw new ForbiddenException(
        `This lead is with ${lead.assignedTo?.fullName ?? 'someone else'} now; only they or an admin can change its status or construction stage`,
      );
    }
    let target =
      closes && lead.status !== 'WON'
        ? await this.stages.byKind('LOST')
        : pickedStage
          ? await this.stages.get(dto.stageId!).catch(() => {
              throw new BadRequestException('That lead status does not exist');
            })
          : lead.status === 'NEW'
            ? await this.stages.firstTelecallerStage()
            : null;
    if (target && pickedStage && !closes && !target.isActive) throw new BadRequestException(`"${target.name}" is switched off; pick another status`);
    if (target && target.id === lead.stageId) target = null;
    if (target && target.phase !== 'WON' && lead.salesOrder && lead.salesOrder.status !== 'CANCELLED') {
      throw new BadRequestException('This lead has a sales order; cancel the order before moving the lead out of Won');
    }
    const construction = pickedConstruction ? await this.construction.usable(dto.constructionStageId ?? null) : null;

    const result = await this.prisma.$transaction(async (tx) => {
      const call = await tx.callLog.create({
        data: { leadId, callerId: user.id, outcome: dto.outcome, note: dto.note || null, calledAt, placedAt: dto.placedAt ?? null },
        select: { id: true },
      });
      if (lead.assignedToId === user.id) {
        await tx.followUp.updateMany({ where: { leadId, completedAt: null }, data: { completedAt: now, outcome: FOLLOW_UP_OUTCOME[dto.outcome] } });
      }
      if (dto.nextCallbackAt) {
        await tx.followUp.create({
          data: { leadId, scheduledAt: dto.nextCallbackAt, note: dto.note ? `Callback: ${dto.note}` : 'Callback', createdById: user.id },
        });
      }
      const data: Prisma.LeadUncheckedUpdateInput = {};
      if (target) {
        data.stageId = target.id;
        data.status = target.phase;
        const wasClosed = lead.status === 'WON' || lead.status === 'LOST';
        const isClosed = target.phase === 'WON' || target.phase === 'LOST';
        if (isClosed && target.phase !== lead.status) data.closedAt = now;
        else if (wasClosed && !isClosed) data.closedAt = null;
      }
      if (pickedConstruction) data.constructionStageId = construction?.id ?? null;
      if (Object.keys(data).length) await tx.lead.update({ where: { id: leadId }, data });

      const parts = [`${dto.incoming ? 'Incoming call' : 'Call'}: ${OUTCOME_TEXT[dto.outcome]}`];
      if (dto.note) parts.push(dto.note);
      if (dto.nextCallbackAt) parts.push(`next callback ${when(dto.nextCallbackAt)}`);
      await recordActivity(tx, { leadId, userId: user.id, type: 'CALL_LOGGED', summary: parts.join(' · '), at: calledAt });
      if (target) {
        const from = lead.stage?.name ?? STATUS_WORDS[lead.status];
        await recordActivity(tx, {
          leadId,
          userId: user.id,
          type: 'STATUS_CHANGED',
          summary: `Stage: ${from} → ${target.name}`,
          changes: [{ field: 'stage', label: 'Stage', from, to: target.name }],
          at: now,
        });
      }
      if (pickedConstruction) {
        const from = lead.constructionStage?.name ?? NOT_KNOWN;
        const to = construction?.name ?? NOT_KNOWN;
        await recordActivity(tx, {
          leadId,
          userId: user.id,
          type: 'FIELD_CHANGED',
          summary: `Construction stage: ${from} → ${to}`,
          changes: [{ field: 'constructionStage', label: 'Construction stage', from, to }],
          at: now,
        });
      }
      const linked = await linkCalls(tx, user.id, [leadId]);
      return { callLogId: call.id, linked: linked.some((l) => l.callLogId === call.id) };
    });
    return {
      leadId,
      callLogId: result.callLogId,
      outcome: dto.outcome,
      status: target?.phase ?? lead.status,
      stage: target?.name ?? lead.stage?.name ?? null,
      constructionStage: pickedConstruction ? (construction?.name ?? NOT_KNOWN) : (lead.constructionStage?.name ?? NOT_KNOWN),
      // The phone's record of this call was already synced and is now attached.
      callMatched: result.linked,
    };
  }

  /** Sets (or moves) the lead's next callback: reschedules the earliest pending one, or adds one. */
  async setNextCallback(user: AuthenticatedUser, leadId: string, dto: NextCallbackDto) {
    await this.leadInScope(user, leadId);
    if (dto.scheduledAt <= new Date()) throw new BadRequestException('The callback must be in the future');
    const pending = await this.prisma.followUp.findFirst({
      where: { leadId, completedAt: null },
      orderBy: { scheduledAt: 'asc' },
      select: { id: true, scheduledAt: true },
    });
    return this.prisma.$transaction(async (tx) => {
      const followUp = pending
        ? await tx.followUp.update({
            where: { id: pending.id },
            data: { scheduledAt: dto.scheduledAt, note: dto.note || undefined },
            select: { id: true, scheduledAt: true, note: true },
          })
        : await tx.followUp.create({
            data: { leadId, scheduledAt: dto.scheduledAt, note: dto.note || 'Callback', createdById: user.id },
            select: { id: true, scheduledAt: true, note: true },
          });
      await recordActivity(tx, {
        leadId,
        userId: user.id,
        type: pending ? 'FOLLOW_UP_RESCHEDULED' : 'FOLLOW_UP_CREATED',
        summary: pending ? `Callback moved: ${when(pending.scheduledAt)} → ${when(dto.scheduledAt)}` : `Callback set for ${when(dto.scheduledAt)}`,
        changes: [{ field: 'scheduledAt', label: 'Due', from: pending?.scheduledAt.toISOString() ?? null, to: dto.scheduledAt.toISOString() }],
      });
      return followUp;
    });
  }

  /** Salespeople who can receive qualified leads, and who the round-robin would pick next. */
  async salesTeam() {
    const members = await this.assignment.members(ROTATIONS.sales);
    const enabled = members.filter((m) => m.autoAssignEnabled);
    const next = [...enabled].sort((a, b) => (a.lastAutoAssignedAt?.getTime() ?? 0) - (b.lastAutoAssignedAt?.getTime() ?? 0))[0];
    return {
      nextUp: next ? { id: next.id, fullName: next.fullName } : null,
      members: members.map((m) => ({ id: m.id, fullName: m.fullName, inRotation: m.autoAssignEnabled })),
    };
  }

  /**
   * Telecaller → sales handover: the explicit action that moves a lead to sales
   * (with admin Reassign, the only things that change who owns a lead). Fills in
   * what the call found out and assigns it to a salesperson (chosen, or next in
   * the sales round-robin). The lead keeps its stage: the stage is only where the
   * conversation is. The telecaller's open callbacks close; an optional follow-up
   * goes on the salesperson's list. The lead leaves the telecaller's worklist.
   */
  async qualify(user: AuthenticatedUser, leadId: string, dto: QualifyLeadDto) {
    const lead = await this.leadInScope(user, leadId, { ownOnlyWithoutWrite: true });
    if (!OPEN_STATUSES.includes(lead.status)) {
      throw new BadRequestException(`This lead is ${lead.stage?.name ?? lead.status}, so it can't be handed over; reopen it first`);
    }
    if (dto.productInterest === 'MICROBES' && dto.sumpSizeLitres) throw new BadRequestException('Microbes have no size');
    if (dto.salesFollowUpAt && dto.salesFollowUpAt <= new Date()) throw new BadRequestException('The sales follow-up must be in the future');

    const team = await this.assignment.members(ROTATIONS.sales);
    if (lead.assignedToId && team.some((m) => m.id === lead.assignedToId)) {
      throw new BadRequestException(`This lead is already with ${lead.assignedTo?.fullName ?? 'a salesperson'}; an admin can reassign it`);
    }
    if (dto.salesUserId && !team.some((m) => m.id === dto.salesUserId)) {
      throw new BadRequestException(`That person can't receive qualified leads (needs the ${PERMISSIONS.LEADS_RECEIVE_QUALIFIED} tag)`);
    }
    const rotation = team.filter((m) => m.autoAssignEnabled).map((m) => m.id);
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const picked = dto.salesUserId ? null : await this.assignment.pickNext(tx, rotation);
      const salesId = dto.salesUserId ?? picked?.id;
      if (!salesId) {
        throw new BadRequestException('No salesperson is switched on to receive leads. Pick one, or ask an admin to switch someone on.');
      }
      const sales = await tx.user.findUniqueOrThrow({ where: { id: salesId }, select: { id: true, fullName: true } });
      const stamp = `Qualified by ${user.fullName} on ${now.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: process.env.BUSINESS_TIMEZONE ?? 'Asia/Kolkata' })}`;
      const notes = [lead.notes, dto.notes ? `${stamp}: ${dto.notes}` : `${stamp}.`].filter(Boolean).join('\n\n');

      await tx.followUp.updateMany({
        where: { leadId, completedAt: null },
        data: { completedAt: now, outcome: 'INTERESTED' },
      });
      if (dto.salesFollowUpAt) {
        await tx.followUp.create({
          data: { leadId, scheduledAt: dto.salesFollowUpAt, note: `Qualified lead from ${user.fullName}: call to quote`, createdById: user.id },
        });
      }
      await tx.lead.update({
        where: { id: leadId },
        data: {
          productInterest: dto.productInterest,
          sumpSizeLitres: dto.productInterest === 'SUMP' ? (dto.sumpSizeLitres ?? null) : null,
          city: dto.city === undefined ? undefined : dto.city || null,
          notes,
          assignedToId: sales.id,
          autoAssigned: Boolean(picked),
          qualifiedAt: now,
          qualifiedById: user.id,
          // Keep who worked it; if nobody was recorded, it's the person qualifying.
          telecallerId: lead.telecallerId ?? user.id,
        },
      });
      const leadName = leadLabel(await tx.lead.findUniqueOrThrow({ where: { id: leadId }, select: { name: true, phone: true } }));
      const size = dto.productInterest === 'SUMP' ? (dto.sumpSizeLitres ?? null) : null;
      await recordActivity(tx, {
        leadId,
        userId: user.id,
        type: 'HANDED_OVER',
        summary: `Qualified and handed to ${sales.fullName}${picked ? ' (round-robin)' : ''}`,
        changes: [
          { field: 'assignedTo', label: 'Salesperson', from: lead.assignedTo?.fullName ?? null, to: sales.fullName },
          { field: 'productInterest', label: 'Product', from: lead.productInterest, to: dto.productInterest },
          ...(size !== lead.sumpSizeLitres ? [{ field: 'sumpSizeLitres', label: 'Sump size', from: lead.sumpSizeLitres === null ? null : String(lead.sumpSizeLitres), to: size === null ? null : String(size) }] : []),
          ...(dto.city !== undefined && (dto.city || null) !== lead.city ? [{ field: 'city', label: 'City', from: lead.city, to: dto.city || null }] : []),
          ...(dto.notes ? [{ field: 'notes', label: 'Handover note', from: null, to: dto.notes }] : []),
        ],
        at: now,
      });
      if (dto.salesFollowUpAt) {
        await recordActivity(tx, {
          leadId,
          userId: user.id,
          type: 'FOLLOW_UP_CREATED',
          summary: `Follow-up for ${sales.fullName} set for ${when(dto.salesFollowUpAt)}`,
          changes: [{ field: 'scheduledAt', label: 'Due', from: null, to: dto.salesFollowUpAt.toISOString() }],
          at: now,
        });
      }
      await notifyLeadHandedOver(tx, { userId: sales.id, leadId, leadName, fromName: user.fullName, actorId: user.id });
      return { leadId, status: lead.status, stage: lead.stage?.name ?? null, handedTo: sales, roundRobin: Boolean(picked) };
    });
  }

  /**
   * After handover, change which salesperson has the lead. Allowed for the
   * telecaller who worked it (leads.qualify) and for anyone with leads.assign.
   * The new salesperson must be able to receive qualified leads.
   */
  async changeSalesperson(user: AuthenticatedUser, leadId: string, salesUserId: string) {
    const lead = await this.prisma.lead.findFirst({
      where: { AND: [{ id: leadId }, leadScope(user)] },
      select: { id: true, name: true, phone: true, status: true, qualifiedAt: true, telecallerId: true, assignedToId: true, assignedTo: { select: { fullName: true } } },
    });
    if (!lead) throw new NotFoundException('Lead not found');
    // Admin only (the controller checks the tag too; this keeps the service safe on its own).
    if (!user.permissions.includes(PERMISSIONS.LEADS_ASSIGN)) {
      throw new ForbiddenException('Only an admin can reassign a lead to a different salesperson');
    }
    // Handed to sales at some point (whatever stage it's in now).
    if (!lead.qualifiedAt) {
      throw new BadRequestException('This lead has not been handed to sales yet; use "Qualify & hand over" first');
    }
    const team = await this.assignment.members(ROTATIONS.sales);
    const target = team.find((m) => m.id === salesUserId);
    if (!target) throw new BadRequestException(`That person can't receive qualified leads (needs the ${PERMISSIONS.LEADS_RECEIVE_QUALIFIED} tag)`);
    if (target.id === lead.assignedToId) throw new BadRequestException(`${target.fullName} already has this lead`);

    await this.prisma.$transaction(async (tx) => {
      await tx.lead.update({ where: { id: leadId }, data: { assignedToId: target.id, autoAssigned: false } });
      await recordActivity(tx, {
        leadId,
        userId: user.id,
        type: 'ASSIGNED',
        summary: `Reassigned by ${user.fullName}: ${lead.assignedTo?.fullName ?? 'nobody'} → ${target.fullName}`,
        changes: [{ field: 'assignedTo', label: 'Salesperson', from: lead.assignedTo?.fullName ?? null, to: target.fullName }],
      });
      await notifyLeadAssigned(tx, {
        userId: target.id,
        leadId,
        leadName: leadLabel(lead),
        actorId: user.id,
        how: `Reassigned to you by ${user.fullName}${lead.assignedTo ? ` (was ${lead.assignedTo.fullName})` : ''}`,
      });
    });
    return { leadId, salesperson: { id: target.id, fullName: target.fullName } };
  }

  /** Every call logged on a lead, newest first. */
  async callHistory(user: AuthenticatedUser, leadId: string) {
    await this.leadInScope(user, leadId);
    return this.prisma.callLog.findMany({
      where: { leadId },
      orderBy: { calledAt: 'desc' },
      take: 100,
      select: {
        id: true,
        outcome: true,
        note: true,
        calledAt: true,
        placedAt: true,
        caller: { select: { id: true, fullName: true } },
        // The phone's record of the call (direction and real duration), once synced.
        syncedCall: { select: { direction: true, durationSeconds: true, startedAt: true } },
      },
    });
  }

  /**
   * Someone tapped Call on a lead: records who and when in its history. The
   * phone's dialer takes over from here, so this says "started", not "spoken":
   * it isn't a logged call (no outcome, no stage move, not in the call counts).
   */
  async recordCallAttempt(user: AuthenticatedUser, leadId: string) {
    const lead = await this.leadInScope(user, leadId);
    const at = new Date();
    await recordActivity(this.prisma, { leadId, userId: user.id, type: 'CALL_ATTEMPT', summary: `Call started to ${lead.phone}`, at });
    return { leadId, startedAt: at };
  }

  /** Who tapped Call on a lead and when, newest first. */
  async callAttempts(user: AuthenticatedUser, leadId: string) {
    await this.leadInScope(user, leadId);
    return this.prisma.leadActivity.findMany({
      where: { leadId, type: 'CALL_ATTEMPT' },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, message: true, createdAt: true, user: { select: { id: true, fullName: true } } },
    });
  }

  /** The lead, if the user may act on it (404 otherwise, like the rest of the CRM). */
  private async leadInScope(user: AuthenticatedUser, leadId: string, opts: { ownOnlyWithoutWrite?: boolean } = {}) {
    const ownOnly = opts.ownOnlyWithoutWrite && !user.permissions.includes(PERMISSIONS.LEADS_WRITE);
    const where: Prisma.LeadWhereInput = { AND: [{ id: leadId }, leadScope(user), ownOnly ? { assignedToId: user.id } : {}] };
    const lead = await this.prisma.lead.findFirst({
      where,
      select: {
        id: true,
        phone: true,
        status: true,
        stageId: true,
        stage: { select: { name: true } },
        notes: true,
        telecallerId: true,
        assignedToId: true,
        assignedTo: { select: { fullName: true } },
        productInterest: true,
        sumpSizeLitres: true,
        city: true,
      },
    });
    if (!lead) throw new NotFoundException('Lead not found');
    return lead;
  }
}
