import { IsDateString, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InteractionType } from '../enums/lead.enum.js';

export class CreateLeadInteractionDto {
  @ApiProperty({ description: 'Kind of real activity recorded for this Lead', enum: InteractionType, example: InteractionType.CALL })
  @IsEnum(InteractionType)
  type!: InteractionType;

  @ApiPropertyOptional({ description: 'Activity channel such as PHONE, EMAIL, ZOOM or LINKEDIN', maxLength: 50, example: 'PHONE' })
  @IsString()
  @IsOptional()
  @MaxLength(50)
  channel?: string;

  @ApiPropertyOptional({ description: 'Short activity title', maxLength: 255, example: 'Discovery call' })
  @IsString()
  @IsOptional()
  @MaxLength(255)
  subject?: string;

  @ApiProperty({ description: 'Actual activity notes; do not store credentials or sensitive payment data', maxLength: 10000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10000)
  content!: string;

  @ApiPropertyOptional({ description: 'When the activity occurred; defaults to now', example: '2026-12-26T10:30:00.000Z' })
  @IsDateString()
  @IsOptional()
  occurredAt?: string;
}
