import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, RequirePermissions } from '../access-control/access-policy.decorators.js';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS } from '../access-control/permission-catalog.js';
import { AssistantService } from './assistant.service.js';
import { AskAssistantDto, AssistantExamplesQueryDto, SetMeaningDto, UnansweredQueryDto } from './dto/assistant.dto.js';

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
      'Body: text, lang (en | ta). No AI: the words are normalised with fixed lists (spoken Tamil, English in Tamil script, Tanglish, ' +
      'speech-recognition slips), then the parts are picked out: what is asked (leads, calls, talk-time, follow-ups, site visits, won / ' +
      'revenue, handovers, sales summary, not called, not updated, top, one lead), the date range (India time), the person (fuzzy, any ' +
      'script) and lead filters matched against the live status, construction-stage and city names, source, product and sump size. ' +
      'Each meaning is scored: a clear one is answered with a fixed, parameterised query; close ones come back as "Did you mean" ' +
      '(kind=choices, answered=false, items are questions to tap); greetings, thanks and "what can I ask" get a reply; only when nothing ' +
      'is close is it refused (kind=unknown, with examples). Telecallers and sales get only their own numbers and leads; admins ' +
      '(leads.read_all) get everyone and can name a person. Returns text, speech, items (rows with leadId open the lead), kind, ' +
      'understood, lang, intent, period. Refused and "Did you mean" questions are logged for admin review. Never changes CRM data.',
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
  @ApiOperation({ summary: 'Questions the assistant refused or asked "Did you mean" about (admin): how they were read then and now, any taught meaning, the most repeated ones' })
  unanswered(@Query() query: UnansweredQueryDto) {
    return this.assistant.unanswered(query.limit);
  }

  @Patch('unanswered/:id/meaning')
  @RequirePermissions(PERMISSIONS.ASSISTANT_REVIEW)
  @ApiOperation({
    summary: 'Teach what a logged question meant (admin)',
    description:
      'Body: { meaning } - a question Precon understands, e.g. one of the suggested meanings. From then on the same words (in any order) ' +
      'are read with that meaning. 400 if Precon does not understand the meaning either. { meaning: null } clears it.',
  })
  setMeaning(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: SetMeaningDto) {
    return this.assistant.setMeaning(id, body.meaning, user);
  }
}
