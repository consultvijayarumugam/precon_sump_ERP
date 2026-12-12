import { Injectable, UnauthorizedException } from '@nestjs/common';
import { AccessControlService } from '../access-control/access-control.service.js';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS } from '../access-control/permission-catalog.js';
import { leadScope } from '../crm/lead-scope.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { LiveReportDto, StartLiveDto } from './dto/live.dto.js';
import { boardOrder, callEnded, cleanSince, hashDeviceToken, LIVE_WORDS, newDeviceToken, OFFLINE_AFTER_MS, shownStatus, type LiveShown } from './live-status.js';

/** How often the phone checks in while nothing changes (it also reports every change at once). */
export const REPORT_EVERY_SECONDS = 60;

/**
 * The live status board. The phone's foreground service reports its call state with a token
 * that can do nothing else (issued at login, cleared at logout); admins with live.view see
 * everyone's state. Phone numbers are never sent or stored here.
 */
@Injectable()
export class LiveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessControlService,
  ) {}

  /** Turn live status on for this phone: a new report token (any older one stops working). */
  async start(user: AuthenticatedUser, dto: StartLiveDto) {
    const { token, hash } = newDeviceToken();
    const now = new Date();
    await this.prisma.liveStatus.upsert({
      where: { userId: user.id },
      create: { userId: user.id, state: 'IDLE', stateSince: now, tokenHash: hash, enabled: true, lastReportAt: now, device: dto.device ?? null },
      update: { state: 'IDLE', stateSince: now, leadId: null, tokenHash: hash, enabled: true, lastReportAt: now, device: dto.device ?? null },
    });
    return { token, reportPath: '/live/report', everySeconds: REPORT_EVERY_SECONDS };
  }

  /** Logged out (or turned off): the token stops working and the board shows "off". */
  async stop(user: AuthenticatedUser) {
    await this.prisma.liveStatus.updateMany({ where: { userId: user.id }, data: { enabled: false, tokenHash: null, state: 'IDLE', leadId: null } });
    return { enabled: false };
  }

  /** A report from the phone, signed with its live-status token. */
  async report(token: string | undefined, dto: LiveReportDto, now = new Date()) {
    if (!token) throw new UnauthorizedException('Live status token missing');
    const row = await this.prisma.liveStatus.findUnique({
      where: { tokenHash: hashDeviceToken(token) },
      select: { userId: true, enabled: true, state: true, leadId: true, user: { select: { isActive: true } } },
    });
    if (!row || !row.enabled || !row.user.isActive) throw new UnauthorizedException('Live status is off for this phone. Log in again.');

    const leadId = dto.state !== 'IDLE' && dto.leadId ? await this.visibleLead(row.userId, dto.leadId) : null;
    const since = cleanSince(new Date(dto.since), now);
    const changed = row.state !== dto.state || (row.leadId ?? null) !== leadId;
    await this.prisma.liveStatus.update({
      where: { userId: row.userId },
      data: {
        state: dto.state,
        leadId,
        lastReportAt: now,
        ...(changed ? { stateSince: since } : {}),
        ...(callEnded(row.state, dto.state) ? { lastCallEndedAt: since } : {}),
      },
    });
    return { ok: true, everySeconds: REPORT_EVERY_SECONDS };
  }

  /** The lead id, if this person may see that lead; otherwise nothing is shown. */
  private async visibleLead(userId: string, leadId: string) {
    const { permissions } = await this.access.getEffectiveAccess(userId);
    if (!permissions.includes(PERMISSIONS.LEADS_READ)) return null;
    const scope = leadScope({ id: userId, permissions } as AuthenticatedUser);
    const lead = await this.prisma.lead.findFirst({ where: { AND: [{ id: leadId }, scope] }, select: { id: true } });
    return lead?.id ?? null;
  }

  /** What the server has from your phone (the app's Live status screen). */
  async mine(user: AuthenticatedUser, now = new Date()) {
    const row = await this.prisma.liveStatus.findUnique({ where: { userId: user.id }, select: { state: true, stateSince: true, lastReportAt: true, lastCallEndedAt: true, enabled: true, device: true } });
    const status = shownStatus(row, now);
    return { status, statusText: LIVE_WORDS[status], lastReportAt: row?.lastReportAt ?? null, device: row?.device ?? null, offlineAfterSeconds: OFFLINE_AFTER_MS / 1000 };
  }

  /** The board: every telecaller and salesperson (and anyone else reporting), on a call first. */
  async board(now = new Date()) {
    const [telecallers, sales, rows] = await Promise.all([
      this.access.activeUsersWithAnyTag([PERMISSIONS.LEADS_AUTO_ASSIGN]),
      this.access.activeUsersWithAnyTag([PERMISSIONS.LEADS_RECEIVE_QUALIFIED]),
      this.prisma.liveStatus.findMany({
        where: { user: { isActive: true } },
        select: {
          userId: true,
          state: true,
          stateSince: true,
          lastReportAt: true,
          lastCallEndedAt: true,
          enabled: true,
          device: true,
          user: { select: { fullName: true } },
          lead: { select: { id: true, name: true, phone: true } },
        },
      }),
    ]);
    const people = new Map<string, { id: string; fullName: string; role: 'telecaller' | 'sales' | 'other' }>();
    for (const u of telecallers) people.set(u.id, { id: u.id, fullName: u.fullName, role: 'telecaller' });
    for (const u of sales) if (!people.has(u.id)) people.set(u.id, { id: u.id, fullName: u.fullName, role: 'sales' });
    for (const r of rows) if (r.enabled && !people.has(r.userId)) people.set(r.userId, { id: r.userId, fullName: r.user.fullName, role: 'other' });

    const ids = [...people.keys()];
    // The last real call synced from each phone, for "last call" when live status was off then.
    const lastSynced = ids.length
      ? await this.prisma.$queryRaw<{ userId: string; endedAt: Date }[]>`
          SELECT user_id::text AS "userId", max(started_at + make_interval(secs => duration_seconds)) AS "endedAt"
          FROM device_calls WHERE user_id = ANY(${ids}::uuid[]) AND started_at > now() - interval '7 days'
          GROUP BY 1`
      : [];
    const synced = new Map(lastSynced.map((r) => [r.userId, r.endedAt]));
    const byUser = new Map(rows.map((r) => [r.userId, r]));
    const list = [...people.values()].map((p) => {
      const r = byUser.get(p.id) ?? null;
      const status: LiveShown = shownStatus(r, now);
      const ended = [r?.lastCallEndedAt, synced.get(p.id)].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
      return {
        id: p.id,
        fullName: p.fullName,
        role: p.role,
        status,
        statusText: LIVE_WORDS[status],
        since: status === 'on_call' || status === 'ringing' || status === 'idle' ? r!.stateSince : null,
        lead: status === 'on_call' || status === 'ringing' ? (r?.lead ?? null) : null,
        lastReportAt: r?.lastReportAt ?? null,
        lastCallEndedAt: ended,
        device: r?.device ?? null,
      };
    });
    list.sort(boardOrder);
    const count = (s: LiveShown) => list.filter((x) => x.status === s).length;
    return {
      serverTime: now,
      offlineAfterSeconds: OFFLINE_AFTER_MS / 1000,
      counts: { onCall: count('on_call'), ringing: count('ringing'), idle: count('idle'), offline: count('offline'), off: count('off') },
      people: list,
    };
  }
}
