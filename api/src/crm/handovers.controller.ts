import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, RequireAnyPermission, RequirePermissions } from '../access-control/access-policy.decorators.js';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS } from '../access-control/permission-catalog.js';
import { HandoverQueryDto } from './dto/handover.dto.js';
import { HandoversService } from './handovers.service.js';

@ApiTags('crm: handed over')
@ApiBearerAuth()
@Controller('handovers')
export class HandoversController {
  constructor(private readonly handovers: HandoversService) {}

  @Get()
  @RequireAnyPermission(PERMISSIONS.LEADS_QUALIFY, PERMISSIONS.LEADS_READ_ALL)
  @ApiOperation({
    summary: 'Leads a telecaller handed to sales, with a per-salesperson summary (leads.qualify: your own; leads.read_all: anyone\'s)',
    description:
      'Filters: salespersonId (or none), stageId, constructionStageId (or none), from/to (handover day), search. ' +
      'Returns {telecaller, total, page, pageSize, items, salespeople, stages, construction}. salespeople[] has ' +
      'total, open, won, lost, untouched (nobody but the telecaller has worked it since) and byStage, under every filter ' +
      'but the salesperson; stages[] and construction[] count under every filter but their own. Rows carry the salesperson, ' +
      'lead status, construction stage, latest remark (note or call note), next follow-up and days since handover. Read-only.',
  })
  view(@CurrentUser() user: AuthenticatedUser, @Query() query: HandoverQueryDto) {
    return this.handovers.view(user, query);
  }

  @Get('telecallers')
  @RequirePermissions(PERMISSIONS.LEADS_READ_ALL)
  @ApiOperation({ summary: 'Admin: everyone who has handed leads to sales, with how many (for the "whose handovers" picker)' })
  telecallers() {
    return this.handovers.telecallers();
  }
}
