import { Body, Controller, Delete, Get, Headers, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public, RequirePermissions } from '../access-control/access-policy.decorators.js';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS } from '../access-control/permission-catalog.js';
import { LiveReportDto, StartLiveDto } from './dto/live.dto.js';
import { LiveService } from './live.service.js';

@ApiTags('crm: live status board')
@Controller('live')
export class LiveController {
  constructor(private readonly live: LiveService) {}

  @Post('start')
  @HttpCode(200)
  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.LEADS_READ)
  @ApiOperation({
    summary: "Turn on live status for this phone (the app does this after login)",
    description: 'Returns a token that can only send live status (POST /live/report). Any older token for you stops working.',
  })
  start(@CurrentUser() user: AuthenticatedUser, @Body() dto: StartLiveDto) {
    return this.live.start(user, dto);
  }

  @Delete('start')
  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.LEADS_READ)
  @ApiOperation({ summary: 'Turn off live status (the app does this at logout): the token stops working' })
  stop(@CurrentUser() user: AuthenticatedUser) {
    return this.live.stop(user);
  }

  @Post('report')
  @HttpCode(200)
  @Public()
  @ApiHeader({ name: 'X-Live-Token', required: true, description: 'The token from POST /live/start' })
  @ApiOperation({
    summary: "The phone's call state: idle, ringing or on a call (sent by the app's background service)",
    description:
      'Body: state, since (when it began) and leadId only when the number is a lead the person can see. Phone numbers are never sent. ' +
      'Sent on every change and once a minute; no report for 5 minutes shows the person as offline. 401 when live status is off (logged out).',
  })
  report(@Headers('x-live-token') token: string | undefined, @Body() dto: LiveReportDto) {
    return this.live.report(token, dto);
  }

  @Get('me')
  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.LEADS_READ)
  @ApiOperation({ summary: 'What the server last heard from your phone (for the app’s Live status screen)' })
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.live.mine(user);
  }

  @Get()
  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.LIVE_VIEW)
  @ApiOperation({
    summary: 'The live status board (admin, live.view)',
    description:
      'Every telecaller and salesperson: on a call (with the lead and since when), ringing, idle (with when the last call ended), ' +
      'offline / not reporting (no report for 5 minutes) or off (logged out / never turned on). Poll it; serverTime keeps timers right.',
  })
  board() {
    return this.live.board();
  }
}
