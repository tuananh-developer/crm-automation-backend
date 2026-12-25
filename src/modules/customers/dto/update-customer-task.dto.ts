import { IsDateString, IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { CustomerTaskPriority, CustomerTaskStatus } from '../entities/customer-task.entity.js';

export class UpdateCustomerTaskDto {
  @IsOptional() @IsEnum(CustomerTaskStatus) status?: CustomerTaskStatus;
  @IsOptional() @IsEnum(CustomerTaskPriority) priority?: CustomerTaskPriority;
  @IsOptional() @IsUUID() assignedTo?: string | null;
  @IsOptional() @IsDateString() dueAt?: string | null;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string | null;
}
