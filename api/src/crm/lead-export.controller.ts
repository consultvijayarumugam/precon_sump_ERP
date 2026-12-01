import { Body, Controller, Get, HttpCode, Post, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser, RequirePermissions } from '../access-control/access-policy.decorators.js';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS } from '../access-control/permission-catalog.js';
import { ExportLeadsDto } from './dto/lead.dto.js';
import { EXPORT_COLUMNS } from './lead-export-columns.js';
import { EXPORT_MAX_ROWS, LeadExportService } from './lead-export.service.js';

@ApiTags('crm: lead export')
@ApiBearerAuth()
@Controller('lead-exports')
export class LeadExportController {
  constructor(private readonly exports: LeadExportService) {}

  @Get('columns')
  @RequirePermissions(PERMISSIONS.LEADS_EXPORT)
  @ApiOperation({ summary: 'The columns a lead export can have, and which are in the default set (needs leads.export)' })
  columns() {
    return { columns: EXPORT_COLUMNS.map(({ key, label, default: isDefault }) => ({ key, label, default: isDefault })), maxRows: EXPORT_MAX_ROWS };
  }

  @Post()
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.LEADS_EXPORT)
  @ApiOperation({
    summary: 'Download leads as Excel (.xlsx) or CSV (needs leads.export, admin only)',
    description:
      'Body: the Leads list filters (status, stageId, constructionStageId, source, productInterest, assignedToId, search, ' +
      'createdFrom/To, wonFrom/To), or ids (the ticked rows; filters then ignored), plus columns and format. Phone numbers ' +
      `stay text (+91 kept). Up to ${EXPORT_MAX_ROWS} rows. Every export is recorded in the account history (who, when, filters, rows).`,
  })
  async export(@CurrentUser() user: AuthenticatedUser, @Body() dto: ExportLeadsDto, @Res({ passthrough: true }) res: Response) {
    const file = await this.exports.export(user, dto);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('X-Export-Rows', String(file.rows));
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Export-Rows');
    return new StreamableFile(file.body);
  }
}
