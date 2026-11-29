import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class UpdateStrategicStatusDto {
  @ApiProperty({
    description: 'Whether the customer is explicitly designated as a strategic account',
  })
  @IsBoolean()
  isStrategic!: boolean;
}
