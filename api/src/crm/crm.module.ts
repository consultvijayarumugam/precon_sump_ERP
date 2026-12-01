import { Module } from '@nestjs/common';
import { AccessControlModule } from '../access-control/access-control.module.js';
import { FollowUpsController } from './follow-ups.controller.js';
import { FollowUpsService } from './follow-ups.service.js';
import { HandoversController } from './handovers.controller.js';
import { HandoversService } from './handovers.service.js';
import { LeadExportController } from './lead-export.controller.js';
import { LeadExportService } from './lead-export.service.js';
import { LeadNotesController } from './lead-notes.controller.js';
import { LeadNotesService } from './lead-notes.service.js';
import { LeadVoiceNotesController } from './lead-voice-notes.controller.js';
import { LeadVoiceNotesService } from './lead-voice-notes.service.js';
import { LeadsController } from './leads.controller.js';
import { LeadsService } from './leads.service.js';

@Module({
  imports: [AccessControlModule],
  controllers: [LeadsController, LeadNotesController, LeadVoiceNotesController, FollowUpsController, HandoversController, LeadExportController],
  providers: [LeadsService, LeadNotesService, LeadVoiceNotesService, FollowUpsService, HandoversService, LeadExportService],
})
export class CrmModule {}
