import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { DeviceCallDirection } from '../../generated/prisma/client.js';

/** One entry from the phone's call log. Who made it comes from the login, never from here. */
export class DeviceCallDto {
  @ApiProperty({ example: '4821', description: "The phone's own id for this call log row" })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  deviceCallId: string;

  @ApiProperty({ example: '+919876543210' })
  @Matches(/^\+?\d{3,15}$/, { message: 'phone must be 3-15 digits' })
  phone: string;

  @ApiProperty({ enum: DeviceCallDirection })
  @IsEnum(DeviceCallDirection)
  direction: DeviceCallDirection;

  @ApiProperty({ example: '2026-11-10T09:30:00.000Z' })
  @IsISO8601({ strict: true })
  startedAt: string;

  @ApiProperty({ example: 192, description: 'Seconds connected; 0 if not answered' })
  @IsInt()
  @Min(0)
  @Max(86_400)
  durationSeconds: number;

  @ApiPropertyOptional({ description: 'The lead the app matched. Ignored unless you can see it and the number is on it.' })
  @IsOptional()
  @IsUUID()
  leadId?: string;
}

export class SyncDeviceCallsDto {
  @ApiProperty({ type: [DeviceCallDto], description: 'Up to 200 calls per request' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => DeviceCallDto)
  calls: DeviceCallDto[];
}

/** "a,b,c" in a query string (or a repeated ?personIds=) as a list of ids. */
const idList = ({ value }: { value: unknown }) =>
  value === undefined || value === '' ? undefined : (Array.isArray(value) ? value : String(value).split(',')).map((v) => String(v).trim()).filter(Boolean);

export const TALK_ROLES = ['all', 'telecaller', 'sales'] as const;

export class TalkTimeQueryDto {
  @ApiPropertyOptional({ description: 'First day (YYYY-MM-DD, India time), inclusive. Default: the 1st of this month' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ description: 'Last day (YYYY-MM-DD, India time), inclusive. Default: today' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'to must be YYYY-MM-DD' })
  to?: string;

  @ApiPropertyOptional({ enum: TALK_ROLES, description: 'Telecallers, salespeople or both (default)' })
  @IsOptional()
  @IsIn(TALK_ROLES)
  role?: (typeof TALK_ROLES)[number];

  @ApiPropertyOptional({ description: 'Only these people: comma-separated user ids' })
  @IsOptional()
  @Transform(idList)
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  personIds?: string[];
}

export class TalkTimeCallsQueryDto {
  @ApiProperty({ description: 'Whose calls' })
  @IsUUID()
  userId: string;

  @ApiProperty({ description: 'Which day (YYYY-MM-DD, India time)' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date: string;
}

export class ExportTalkTimeDto extends TalkTimeQueryDto {
  @ApiProperty({ enum: ['xlsx', 'csv'] })
  @IsIn(['xlsx', 'csv'])
  format: 'xlsx' | 'csv';

  @ApiPropertyOptional({
    enum: ['days', 'people', 'calls'],
    description: 'CSV holds one table: day by day (default), per-person totals, or every call. Excel has all three as sheets.',
  })
  @IsOptional()
  @IsIn(['days', 'people', 'calls'])
  table?: 'days' | 'people' | 'calls';
}

// --- Calls page (analytics) ----------------------------------------------------------------

export class CallsQueryDto extends TalkTimeQueryDto {}

export const CALL_DIRECTION_FILTERS = ['inbound', 'outbound'] as const;
export const CALL_RESULT_FILTERS = ['answered', 'not_answered', 'missed', 'rejected'] as const;

export class CallHistoryQueryDto extends TalkTimeQueryDto {
  @ApiPropertyOptional({ enum: CALL_DIRECTION_FILTERS, description: 'inbound = the lead called (answered, missed or rejected); outbound = you called' })
  @IsOptional()
  @IsIn(CALL_DIRECTION_FILTERS)
  direction?: (typeof CALL_DIRECTION_FILTERS)[number];

  @ApiPropertyOptional({ enum: CALL_RESULT_FILTERS })
  @IsOptional()
  @IsIn(CALL_RESULT_FILTERS)
  result?: (typeof CALL_RESULT_FILTERS)[number];

  @ApiPropertyOptional({ description: "Part of the lead's name or phone number" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;

  @ApiPropertyOptional({ default: 50, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

export class ExportCallsDto extends CallHistoryQueryDto {
  @ApiProperty({ enum: ['xlsx', 'csv'] })
  @IsIn(['xlsx', 'csv'])
  format: 'xlsx' | 'csv';

  @ApiPropertyOptional({
    enum: ['calls', 'agents', 'days', 'hours', 'unreached'],
    description: 'CSV holds one table (default: every call). Excel has all of them as sheets.',
  })
  @IsOptional()
  @IsIn(['calls', 'agents', 'days', 'hours', 'unreached'])
  table?: 'calls' | 'agents' | 'days' | 'hours' | 'unreached';
}
