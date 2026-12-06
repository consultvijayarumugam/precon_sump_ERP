import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, RequirePermissions } from '../access-control/access-policy.decorators.js';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS } from '../access-control/permission-catalog.js';
import { AssistantService } from './assistant.service.js';
import { AskAssistantDto, AssistantExamplesQueryDto, UnansweredQueryDto } from './dto/assistant.dto.js';

@ApiTags('crm: Precon voice assistant')
@ApiBearerAuth()
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Post('ask')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.LEADS_READ)
  @ApiOperation({
    summary: 'Ask the Precon assistant a question (read-only)',
    description:
      'Body: text, lang (en | ta). The question is matched against fixed English, Tamil and Tanglish word lists (no AI) to one of a set ' +
      'of intents, each answered by a fixed query: leads created (by source / telecaller), leads by lead status or construction stage, ' +
      'follow-ups due / overdue, calls, connected calls and talk-time, leads handed to sales, sales summary, site visits, won leads and ' +
      'revenue, leads not called yet, calls not updated, who is top, and one lead by name or phone. Dates: today, yesterday, this/last ' +
      'week, this/last month, last N days, a date or two dates (India time). Telecallers and sales get only their own numbers and leads; ' +
      'admins (leads.read_all) get everyone and can name a person. Returns text (shown), speech (read aloud; lists say the count and the ' +
      'first three), items (tap-through rows with leadId), lang, intent, period. Unanswered questions are logged for admin review. ' +
      'Never creates, edits or deletes CRM data.',
  })
  ask(@CurrentUser() user: AuthenticatedUser, @Body() body: AskAssistantDto) {
    return this.assistant.ask(user, body.text, body.lang);
  }

  @Get('examples')
  @RequirePermissions(PERMISSIONS.LEADS_READ)
  @ApiOperation({ summary: 'Five example questions for the asker (admin or own), in English or Tamil' })
  examples(@CurrentUser() user: AuthenticatedUser, @Query() query: AssistantExamplesQueryDto) {
    return this.assistant.examples(user, query.lang ?? 'en');
  }

  @Get('unanswered')
  @RequirePermissions(PERMISSIONS.ASSISTANT_REVIEW)
  @ApiOperation({ summary: 'Questions the assistant could not answer (admin): newest first, with the most repeated ones' })
  unanswered(@Query() query: UnansweredQueryDto) {
    return this.assistant.unanswered(query.limit);
  }
}
