import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export class AskAssistantDto {
  @ApiProperty({ example: 'How many calls did I make today?', description: 'The question as heard or typed ("Hey Precon" is removed). English, Tamil or Tanglish.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  text!: string;

  @ApiProperty({ enum: ['en', 'ta'], description: 'The language picked on the screen. A question with Tamil script is answered in Tamil either way.' })
  @IsIn(['en', 'ta'])
  lang!: 'en' | 'ta';
}

export class AssistantExamplesQueryDto {
  @ApiPropertyOptional({ enum: ['en', 'ta'], default: 'en' })
  @IsOptional()
  @IsIn(['en', 'ta'])
  lang?: 'en' | 'ta';
}

export class UnansweredQueryDto {
  @ApiPropertyOptional({ default: 200, maximum: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;
}

export class SetMeaningDto {
  @ApiProperty({
    nullable: true,
    example: 'Site visits by Prasath today',
    description: 'What the question meant, worded so Precon understands it (one of the suggested meanings, or your own). null clears it.',
  })
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(300)
  meaning!: string | null;
}
