import { Module } from '@nestjs/common';
import { AccessControlModule } from '../access-control/access-control.module.js';
import { LiveController } from './live.controller.js';
import { LiveService } from './live.service.js';

/** The live status board: phones report their call state; admins watch it. */
@Module({
  imports: [AccessControlModule],
  controllers: [LiveController],
  providers: [LiveService],
})
export class LiveModule {}
