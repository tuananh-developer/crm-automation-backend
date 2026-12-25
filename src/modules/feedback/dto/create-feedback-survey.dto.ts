import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';

export class CreateFeedbackSurveyDto {
  @ApiPropertyOptional({
    description:
      'Whether to send the survey invitation link via backend SMTP immediately',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  sendEmail?: boolean;

  @ApiPropertyOptional({
    description:
      'Optional recipient email override; defaults to the customer email on file',
    example: 'customer@example.com',
  })
  @IsOptional()
  @IsEmail()
  recipientEmail?: string;

  @ApiPropertyOptional({
    description: 'Survey link validity duration in days (1-30, default 7)',
    default: 7,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  expiresInDays?: number;
}
