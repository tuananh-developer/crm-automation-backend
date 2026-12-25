import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateContractDto {
  @ApiProperty({ description: 'Customer UUID', format: 'uuid' })
  @IsUUID('all')
  @IsNotEmpty()
  customerId!: string;

  @ApiProperty({ description: 'Unique contract number', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  contractNumber!: string;

  @ApiPropertyOptional({
    description: 'Contract status',
    default: 'ACTIVE',
    maxLength: 30,
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  status?: string;

  @ApiProperty({ description: 'Contract start date (ISO-8601)' })
  @IsDateString()
  @IsNotEmpty()
  startDate!: string;

  @ApiProperty({ description: 'Contract end date (ISO-8601)' })
  @IsDateString()
  @IsNotEmpty()
  endDate!: string;

  @ApiPropertyOptional({
    description: 'Scheduled renewal date (ISO-8601)',
  })
  @IsOptional()
  @IsDateString()
  renewalDate?: string;

  @ApiPropertyOptional({ description: 'Contract monetary value', minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount?: number;
}

export class UpdateContractDto {
  @ApiPropertyOptional({ description: 'Contract status', maxLength: 30 })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  status?: string;

  @ApiPropertyOptional({ description: 'Contract end date (ISO-8601)' })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({ description: 'Scheduled renewal date (ISO-8601)' })
  @IsOptional()
  @IsDateString()
  renewalDate?: string;

  @ApiPropertyOptional({ description: 'Contract monetary value', minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount?: number;
}

export class CalculateUrgencyDto {
  @ApiPropertyOptional({
    description: 'Contract renewal date (ISO-8601)',
    format: 'date-time',
  })
  @IsOptional()
  @IsDateString()
  renewalDate?: string;
}

export class SaveRenewalDraftDto {
  @ApiProperty({ description: 'Target contract UUID', format: 'uuid' })
  @IsUUID('all')
  @IsNotEmpty()
  contractId!: string;

  @ApiProperty({ description: 'Target customer UUID', format: 'uuid' })
  @IsUUID('all')
  @IsNotEmpty()
  customerId!: string;

  @ApiPropertyOptional({ description: 'Renewal date (ISO-8601)' })
  @IsOptional()
  @IsDateString()
  renewalDate?: string;

  @ApiPropertyOptional({ description: 'Computed urgency level', maxLength: 20 })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  urgency?: string;

  @ApiPropertyOptional({ description: 'AI generated renewal recommendation' })
  @IsOptional()
  @IsString()
  recommendation?: string;

  @ApiPropertyOptional({ description: 'AI drafted renewal proposal content' })
  @IsOptional()
  @IsString()
  draftContent?: string;

  @ApiPropertyOptional({
    description: 'Draft status (ignored on create; backend owns transitions)',
    default: 'DRAFT',
    maxLength: 30,
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  status?: string;

  @ApiProperty({
    description: 'Idempotency key to prevent duplicate drafts on retry',
    maxLength: 255,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  idempotencyKey!: string;

  @ApiPropertyOptional({
    description: 'AI model used for draft',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  aiModel?: string;

  @ApiPropertyOptional({
    description:
      'Grounding metadata only; consent/template/policy/approval flags are stripped and backend-owned',
  })
  @IsOptional()
  @IsObject()
  validationResult?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Error code if any', maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  errorCode?: string;

  @ApiPropertyOptional({ description: 'Detailed error message if any' })
  @IsOptional()
  @IsString()
  errorMessage?: string;

  @ApiPropertyOptional({
    description: 'Associated workflow execution ID',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  workflowExecutionId?: string;

  @ApiPropertyOptional({
    description: 'Associated communication delivery ID',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  communicationId?: string;
}

export class UpdateRenewalDraftDto {
  @ApiProperty({
    description:
      'Edited email content, including an optional first-line Subject: header',
    maxLength: 20000,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  draftContent!: string;
}

export class ApproveRenewalDraftDto {
  @ApiProperty({
    description:
      'Human attestation that explicit customer consent was verified using the referenced evidence source. A valid email/no opt-out is not consent by itself.',
  })
  @IsBoolean()
  consentGranted!: boolean;

  @ApiProperty({
    description:
      'Auditable reference to the consent evidence (e.g. CRM note, signed form or consent record ID)',
    maxLength: 200,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  consentEvidenceReference!: string;

  @ApiProperty({ description: 'Verified approved communication template' })
  @IsBoolean()
  templateApproved!: boolean;

  @ApiProperty({ description: 'Verified commercial/renewal policy compliance' })
  @IsBoolean()
  policyApproved!: boolean;

  @ApiPropertyOptional({ description: 'Optional reviewer comment' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class CheckEligibilityDto {
  @ApiProperty({ description: 'Contract UUID', format: 'uuid' })
  @IsUUID('all')
  @IsNotEmpty()
  contractId!: string;

  @ApiProperty({ description: 'Customer UUID', format: 'uuid' })
  @IsUUID('all')
  @IsNotEmpty()
  customerId!: string;

  @ApiPropertyOptional({ description: 'Renewal draft UUID', format: 'uuid' })
  @IsOptional()
  @IsUUID('all')
  draftId?: string;

  @ApiPropertyOptional({
    description:
      'Advisory caller boolean. NEVER trusted by backend; authoritative consent record required.',
  })
  @IsOptional()
  @IsBoolean()
  hasConsent?: boolean;

  @ApiPropertyOptional({
    description:
      'Advisory caller boolean. NEVER trusted by backend; approved template record required.',
  })
  @IsOptional()
  @IsBoolean()
  hasTemplate?: boolean;

  @ApiPropertyOptional({
    description:
      'Advisory caller boolean. NEVER trusted by backend; policy permission required.',
  })
  @IsOptional()
  @IsBoolean()
  policyAllows?: boolean;

  @ApiPropertyOptional({
    description:
      'Advisory caller boolean. NEVER trusted by backend; human approval record required.',
  })
  @IsOptional()
  @IsBoolean()
  needsApproval?: boolean;
}

export class SendRenewalMessageDto {
  @ApiProperty({ description: 'Contract UUID', format: 'uuid' })
  @IsUUID('all')
  @IsNotEmpty()
  contractId!: string;

  @ApiProperty({ description: 'Customer UUID', format: 'uuid' })
  @IsUUID('all')
  @IsNotEmpty()
  customerId!: string;

  @ApiProperty({ description: 'Approved renewal draft UUID', format: 'uuid' })
  @IsUUID('all')
  @IsNotEmpty()
  draftId!: string;

  @ApiProperty({
    description: 'Idempotency key for message delivery',
    maxLength: 255,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  idempotencyKey!: string;
}

export class EnsureRenewalApprovalTaskDto {
  @ApiProperty({ description: 'Contract UUID', format: 'uuid' })
  @IsUUID('all')
  @IsNotEmpty()
  contractId!: string;

  @ApiProperty({ description: 'Customer UUID', format: 'uuid' })
  @IsUUID('all')
  @IsNotEmpty()
  customerId!: string;

  @ApiPropertyOptional({ description: 'Renewal draft UUID', format: 'uuid' })
  @IsOptional()
  @IsUUID('all')
  draftId?: string;

  @ApiProperty({
    description: 'Idempotency key for approval task creation',
    maxLength: 255,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  idempotencyKey!: string;
}

export class RecordRenewalAttemptDto {
  @ApiProperty({ description: 'Contract UUID', format: 'uuid' })
  @IsUUID('all')
  @IsNotEmpty()
  contractId!: string;

  @ApiPropertyOptional({ description: 'Customer UUID', format: 'uuid' })
  @IsOptional()
  @IsUUID('all')
  customerId?: string;

  @ApiPropertyOptional({ description: 'Renewal draft UUID', format: 'uuid' })
  @IsOptional()
  @IsUUID('all')
  draftId?: string;

  @ApiProperty({
    description: 'Attempt outcome status: SENT, FAILED, or PENDING_APPROVAL',
  })
  @IsString()
  @IsNotEmpty()
  status!: string;

  @ApiProperty({
    description: 'Idempotency key for attempt recording',
    maxLength: 255,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  idempotencyKey!: string;

  @ApiPropertyOptional({ description: 'Communication delivery ID' })
  @IsOptional()
  @IsString()
  communicationId?: string;

  @ApiPropertyOptional({ description: 'Error code' })
  @IsOptional()
  @IsString()
  errorCode?: string;

  @ApiPropertyOptional({ description: 'Error message' })
  @IsOptional()
  @IsString()
  errorMessage?: string;
}
