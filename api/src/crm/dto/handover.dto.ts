import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { IsDateOnly } from '../../finance/dto/common.dto.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const ID_OR_NONE = /^(none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export class HandoverQueryDto {
  @ApiPropertyOptional({ description: 'Admin (leads.read_all): whose handovers. Telecallers always see their own; another id is refused.' })
  @IsOptional()
  @IsUUID()
  telecallerId?: string;

  @ApiPropertyOptional({ description: "Only leads now with this salesperson; 'none' = nobody on it" })
  @IsOptional()
  @Matches(ID_OR_NONE, { message: "salespersonId must be a user id or 'none'" })
  salespersonId?: string;

  @ApiPropertyOptional({ description: 'Only leads in this lead status (pipeline stage id)' })
  @IsOptional()
  @IsUUID()
  stageId?: string;

  @ApiPropertyOptional({ description: "Only leads at this construction stage; 'none' = Not known" })
  @IsOptional()
  @Matches(ID_OR_NONE, { message: "constructionStageId must be a construction stage id or 'none'" })
  constructionStageId?: string;

  @ApiPropertyOptional({ example: '2026-11-01', description: 'Handed over on or after this day (business time zone)' })
  @IsOptional()
  @IsDateOnly()
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30', description: 'Handed over on or before this day (inclusive)' })
  @IsOptional()
  @IsDateOnly()
  to?: string;

  @ApiPropertyOptional({ description: 'Matches name, phone or city' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 30, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 30;
}
