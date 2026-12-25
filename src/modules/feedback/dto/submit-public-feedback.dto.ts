import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class SubmitPublicFeedbackDto {
  @ApiProperty({
    description: 'Customer feedback text submitted via single-use survey link',
    example: 'Support team resolved our onboarding question very quickly.',
  })
  @IsNotEmpty()
  @IsString()
  @MaxLength(10000)
  content!: string;

  @ApiPropertyOptional({
    description: 'Customer satisfaction rating (1.0 to 5.0)',
    example: 5,
  })
  @IsOptional()
  @IsNumber()
  @Min(1.0)
  @Max(5.0)
  rating?: number;
}
