import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, RequireAnyPermission, RequirePermissions } from '../access-control/access-policy.decorators.js';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS } from '../access-control/permission-catalog.js';
import { DeviceCallsService } from './device-calls.service.js';
import { CallHistoryQueryDto, CallsQueryDto, ExportCallsDto, ExportTalkTimeDto, SyncDeviceCallsDto, TalkTimeCallsQueryDto, TalkTimeQueryDto } from './dto/device-calls.dto.js';
import { CallAnalyticsService } from './call-analytics.service.js';
import { TalkTimeReportService } from './talk-time-report.service.js';

@ApiTags('crm: call-log sync (mobile app)')
@ApiBearerAuth()
@Controller()
export class DeviceCallsController {
  constructor(
    private readonly deviceCalls: DeviceCallsService,
    private readonly talkTime: TalkTimeReportService,
    private readonly analytics: CallAnalyticsService,
  ) {}

  // --- Calls page: everyone sees their own calls; leads.read_all / reports.view_all see everyone ---

  @Get('calls/overview')
  @RequirePermissions(PERMISSIONS.LEADS_READ)
  @ApiOperation({
    summary: 'Calls overview: totals and calls per day (your own; admins everyone)',
    description:
      'Query: from, to (YYYY-MM-DD, India days; default this month; up to 93 days), role, personIds (admins only; ignored for others). ' +
      'Totals: calls, answered and answered %, inbound (the lead called: answered, missed or rejected), outbound, missed (missed or rejected), ' +
      'talk-time and average per answered call. days: the same per India day, zeros included.',
  })
  callsOverview(@CurrentUser() user: AuthenticatedUser, @Query() query: CallsQueryDto) {
    return this.analytics.overview(user, query);
  }

  @Get('calls/history')
  @RequirePermissions(PERMISSIONS.LEADS_READ)
  @ApiOperation({
    summary: 'Call history: every synced call, newest first (your own; admins everyone)',
    description: 'Filters: from, to, role, personIds, direction (inbound | outbound), result (answered | not_answered | missed | rejected), search (lead name or phone), page, pageSize.',
  })
  callsHistory(@CurrentUser() user: AuthenticatedUser, @Query() query: CallHistoryQueryDto) {
    return this.analytics.history(user, query);
  }

  @Get('calls/agents')
  @RequirePermissions(PERMISSIONS.LEADS_READ)
  @ApiOperation({ summary: 'Per telecaller and salesperson: calls, answered %, inbound / outbound / missed, talk-time, average, first and last call, last synced' })
  callsAgents(@CurrentUser() user: AuthenticatedUser, @Query() query: CallsQueryDto) {
    return this.analytics.agents(user, query);
  }

  @Get('calls/analysis')
  @RequirePermissions(PERMISSIONS.LEADS_READ)
  @ApiOperation({ summary: 'Calls and answered % by hour of day (India time), and leads called more than 3 times with no answer' })
  callsAnalysis(@CurrentUser() user: AuthenticatedUser, @Query() query: CallsQueryDto) {
    return this.analytics.analysis(user, query);
  }

  @Post('calls/export')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.REPORTS_EXPORT)
  @ApiOperation({
    summary: 'Download call analytics as Excel or CSV (reports.export, admin only; logged)',
    description: 'Body: the Calls page filters and format. Excel: every call, agents, calls per day, by hour, leads with no answer. CSV: the table picked.',
  })
  async exportCalls(@CurrentUser() user: AuthenticatedUser, @Body() dto: ExportCallsDto, @Res({ passthrough: true }) res: Response) {
    const file = await this.analytics.export(user, dto);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('X-Export-Rows', String(file.rows));
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Export-Rows');
    return new StreamableFile(file.body);
  }

  @Get('calls/missed')
  @RequirePermissions(PERMISSIONS.LEADS_READ)
  @ApiOperation({ summary: 'Missed calls from your leads still waiting for a call back (the home screen count), newest first' })
  missedCalls(@CurrentUser() user: AuthenticatedUser) {
    return this.deviceCalls.missedSummary(user);
  }

  @Get('talk-time')
  @RequireAnyPermission(PERMISSIONS.LEADS_READ_ALL, PERMISSIONS.REPORTS_VIEW_ALL)
  @ApiOperation({
    summary: 'Talk-time by day (admin): per person per India day, with daily and per-person totals',
    description:
      'Query: from, to (YYYY-MM-DD; default this month; stops at today; up to 93 days), role (all | telecaller | sales), personIds. ' +
      'Per person per day: talk-time, calls, connected, average per connected call, first and last call. Each person has lastSyncAt and ' +
      'a flag when a zero may not mean no work: tracking_off (outcomes saved from the app today, phone not synced), never, not_today. ' +
      'pendingByDay marks days the phone has not synced since.',
  })
  talkTimeReport(@Query() query: TalkTimeQueryDto) {
    return this.talkTime.report(query);
  }

  @Get('talk-time/calls')
  @RequireAnyPermission(PERMISSIONS.LEADS_READ_ALL, PERMISSIONS.REPORTS_VIEW_ALL)
  @ApiOperation({ summary: "One person's synced calls on one India day: lead, time, direction, duration, outcome (admin)" })
  talkTimeCalls(@Query() query: TalkTimeCallsQueryDto) {
    return this.talkTime.calls(query);
  }

  @Post('talk-time/export')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.REPORTS_EXPORT)
  @ApiOperation({
    summary: 'Download talk-time as Excel or CSV (needs reports.export, admin only)',
    description:
      'Body: from, to, role, personIds and format. Excel has three sheets (day by day, per person, every call); CSV holds one, picked by table. ' +
      'Every export is recorded in the account history.',
  })
  async exportTalkTime(@CurrentUser() user: AuthenticatedUser, @Body() dto: ExportTalkTimeDto, @Res({ passthrough: true }) res: Response) {
    const file = await this.talkTime.export(user, dto);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('X-Export-Rows', String(file.rows));
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Export-Rows');
    return new StreamableFile(file.body);
  }

  @Get('device-calls/lead-numbers')
  @RequirePermissions(PERMISSIONS.LEADS_READ)
  @ApiOperation({
    summary: 'Phone numbers of the leads you can see',
    description: 'The app only looks for these numbers in the phone call log; everything else stays on the phone.',
  })
  leadNumbers(@CurrentUser() user: AuthenticatedUser) {
    return this.deviceCalls.leadNumbers(user);
  }

  @Post('device-calls/sync')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.LEADS_READ)
  @ApiOperation({
    summary: 'Send real calls from your phone (up to 200 at a time)',
    description:
      'Always stored as your own calls: the user comes from your login. Sending the same call twice stores it once. ' +
      'A call is put on a lead only if you can see that lead and the number is on it.',
  })
  sync(@CurrentUser() user: AuthenticatedUser, @Body() dto: SyncDeviceCallsDto) {
    return this.deviceCalls.sync(user, dto);
  }

  @Get('leads/:id/device-calls')
  @RequirePermissions(PERMISSIONS.LEADS_READ)
  @ApiOperation({ summary: 'Real calls on a lead with their durations, newest first. Only leads you can see (404 otherwise).' })
  forLead(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.deviceCalls.forLead(user, id);
  }
}
