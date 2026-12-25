import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * Evidence items built from canonical CRM records. Each accepted key carries
 * validation metadata because the global ValidationPipe uses whitelist and
 * forbidNonWhitelisted.
 */
export class ChurnEvidenceDto {
  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional()
  @IsString()
  signal?: string;

  @IsOptional()
  @IsString()
  field?: string;

  @IsOptional()
  value?: unknown;

  @IsOptional()
  @IsDateString()
  observedAt?: string;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsUUID('4')
  customerId?: string;

  @IsOptional()
  @IsUUID('4')
  leadId?: string;

  @IsOptional()
  @IsUUID('4')
  interactionId?: string;

  @IsOptional()
  @IsUUID('4')
  enrollmentId?: string;

  @IsOptional()
  @IsUUID('4')
  executionId?: string;
}

export class CreateChurnAssessmentDto {
  @IsNumber()
  @Min(0)
  @Max(100)
  @Type(() => Number)
  @IsOptional()
  score?: number;

  @IsOptional()
  @IsIn(['LOW', 'MEDIUM', 'HIGH', 'INSUFFICIENT_DATA'])
  riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'INSUFFICIENT_DATA';

  @IsOptional()
  @IsDateString()
  asOfDate?: string;

  @IsOptional()
  @IsString()
  policyVersion?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChurnEvidenceDto)
  evidence?: ChurnEvidenceDto[];

  @IsOptional()
  @IsObject()
  coverage?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @IsOptional()
  @IsUUID()
  workflowRunId?: string;
}

export class ChurnWorkflowCallbackDto {
  @IsUUID()
  workflowRunId!: string;

  @IsOptional()
  @IsUUID()
  assessmentId?: string;

  @IsOptional()
  @IsIn(['SUCCESS', 'FAILED'])
  status?: 'SUCCESS' | 'FAILED';

  @IsOptional()
  @IsString()
  explanation?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  explanationEvidence?: string[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  @Type(() => Number)
  explanationConfidence?: number;

  @IsOptional()
  retentionTaskCreated?: boolean;

  @IsOptional()
  @IsUUID()
  taskId?: string;

  @IsOptional()
  @IsString()
  errorMessage?: string;
}
