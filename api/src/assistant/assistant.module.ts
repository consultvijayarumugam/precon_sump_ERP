import { Module } from '@nestjs/common';
import { AccessControlModule } from '../access-control/access-control.module.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantService } from './assistant.service.js';

/** The "Precon" voice assistant's question engine: rule-based, read-only. */
@Module({
  imports: [AccessControlModule],
  controllers: [AssistantController],
  providers: [AssistantService],
})
export class AssistantModule {}
