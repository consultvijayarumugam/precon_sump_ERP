import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export const LIVE_STATES = ['IDLE', 'RINGING', 'ON_CALL'] as const;

export class StartLiveDto {
  @ApiPropertyOptional({ example: 'Xiaomi Redmi Note 12 · app 1.0.0', description: 'Shown to admins when a phone stops reporting' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  device?: string;
}

/** What the phone reports. Never a phone number: only the state, when it began, and the lead if the number is a lead's. */
export class LiveReportDto {
  @ApiProperty({ enum: LIVE_STATES })
  @IsIn(LIVE_STATES)
  state!: (typeof LIVE_STATES)[number];

  @ApiProperty({ example: '2026-12-12T09:30:00.000Z', description: 'When this state began (phone time)' })
  @IsISO8601({ strict: true })
  since!: string;

  @ApiPropertyOptional({ description: "The lead on the call, when the number is a lead's. Ignored unless this person can see that lead." })
  @IsOptional()
  @IsUUID()
  leadId?: string;
}
