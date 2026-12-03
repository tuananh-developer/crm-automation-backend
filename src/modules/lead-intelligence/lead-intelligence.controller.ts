import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { LeadIntelligenceService } from './lead-intelligence.service.js';
import {
  EnrichmentResponseDto,
  MockEnrichmentResponseDto,
  QualificationCallbackDto,
  QualificationCallbackResponseDto,
  QualificationResponseDto,
  TriggerEnrichmentDto,
  TriggerEnrichmentResponseDto,
  TriggerQualificationDto,
  TriggerQualificationResponseDto,
} from './dto/index.js';
import { N8nAuthGuard } from './guards/n8n-auth.guard.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { JwtOrN8nAuthGuard } from '../../common/guards/jwt-or-n8n-auth.guard.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import { QualificationMapper, EnrichmentMapper } from './mappers/index.js';

@ApiTags('Lead Intelligence')
@Controller('lead-intelligence')
export class LeadIntelligenceController {
  constructor(
    private readonly leadIntelligenceService: LeadIntelligenceService,
  ) {}

  // ── Lead Qualification Endpoints (UC02) ────────────────────────────────────

  @Post('qualify/:leadId')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Trigger AI Lead Qualification (UC02)',
    description:
      'Initiates AI qualification workflow for the lead, creates a WorkflowRun in PENDING state, and publishes lead.qualification.requested to RabbitMQ for n8n processing.',
  })
  @ApiParam({ name: 'leadId', description: 'UUID of the lead to qualify' })
  @ApiBody({ type: TriggerQualificationDto, required: false })
  @ApiResponse({
    status: 202,
    description: 'Qualification request accepted and queued.',
    type: TriggerQualificationResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Lead not found.' })
  async triggerQualification(
    @Param('leadId', ParseUUIDPipe) leadId: string,
    @Body() dto?: TriggerQualificationDto,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<TriggerQualificationResponseDto> {
    return this.leadIntelligenceService.triggerQualification(leadId, dto, user);
  }

  @Post(['qualification/callback', '/internal/n8n/lead-qualification/callback'])
  @UseGuards(N8nAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Receive AI Qualification Callback from n8n / AI Service',
    description:
      'Receives qualification analysis result. If confidence > 0.8, automatically transitions Lead status. If confidence <= 0.8 or review required, creates a ReviewTask for manual evaluation.',
  })
  @ApiBody({ type: QualificationCallbackDto })
  @ApiResponse({
    status: 200,
    description: 'Qualification callback processed successfully.',
    type: QualificationCallbackResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Lead not found.' })
  async handleCallback(
    @Body() dto: QualificationCallbackDto,
  ): Promise<QualificationCallbackResponseDto> {
    const result =
      await this.leadIntelligenceService.handleQualificationCallback(dto);
    return QualificationMapper.toCallbackResponseDto(result);
  }

  @Get('qualifications/:leadId')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get all qualification history for a lead' })
  @ApiParam({ name: 'leadId', description: 'UUID of the lead' })
  @ApiResponse({
    status: 200,
    description: 'List of all qualification records for the lead.',
    type: [QualificationResponseDto],
  })
  async getQualifications(
    @Param('leadId', ParseUUIDPipe) leadId: string,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<QualificationResponseDto[]> {
    const records = await this.leadIntelligenceService.getQualificationsByLead(
      leadId,
      user,
    );
    return QualificationMapper.toResponseDtoList(records);
  }

  @Get('qualifications/:leadId/latest/internal')
  @UseGuards(N8nAuthGuard)
  @ApiOperation({
    summary: 'Internal endpoint to get latest qualification for n8n workflows',
  })
  @ApiParam({ name: 'leadId', description: 'UUID of the lead' })
  @ApiResponse({
    status: 200,
    description: 'Latest qualification assessment details.',
    type: QualificationResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Unauthorized n8n request.' })
  @ApiResponse({
    status: 404,
    description: 'No qualification found for this lead.',
  })
  async getLatestQualificationInternal(
    @Param('leadId', ParseUUIDPipe) leadId: string,
  ): Promise<QualificationResponseDto | null> {
    const record =
      await this.leadIntelligenceService.getLatestQualification(leadId);
    return record ? QualificationMapper.toResponseDto(record) : null;
  }

  @Get('qualifications/:leadId/workflow-runs/:workflowRunId')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: 'Get qualification assessment for a specific workflow run',
  })
  @ApiParam({ name: 'leadId', description: 'UUID of the lead' })
  @ApiParam({ name: 'workflowRunId', description: 'UUID of the qualification workflow run' })
  @ApiResponse({
    status: 200,
    description: 'Qualification assessment for the requested workflow run, or null when none exists.',
    type: QualificationResponseDto,
  })
  async getQualificationByWorkflowRun(
    @Param('leadId', ParseUUIDPipe) leadId: string,
    @Param('workflowRunId', ParseUUIDPipe) workflowRunId: string,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<QualificationResponseDto | null> {
    const record =
      await this.leadIntelligenceService.getQualificationByWorkflowRun(
        leadId,
        workflowRunId,
        user,
      );
    return record ? QualificationMapper.toResponseDto(record) : null;
  }

  @Get('qualifications/:leadId/latest')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get latest qualification assessment for a lead' })
  @ApiParam({ name: 'leadId', description: 'UUID of the lead' })
  @ApiResponse({
    status: 200,
    description: 'Latest qualification assessment details.',
    type: QualificationResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'No qualification found for this lead.',
  })
  async getLatestQualification(
    @Param('leadId', ParseUUIDPipe) leadId: string,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<QualificationResponseDto | null> {
    const record = await this.leadIntelligenceService.getLatestQualification(
      leadId,
      user,
    );
    return record ? QualificationMapper.toResponseDto(record) : null;
  }

  @Get('qualifications/:leadId/internal')
  @UseGuards(N8nAuthGuard)
  @ApiOperation({
    summary: 'Internal service: Get all qualification history for a lead',
  })
  @ApiParam({ name: 'leadId', description: 'UUID of the lead' })
  async getQualificationsInternal(
    @Param('leadId', ParseUUIDPipe) leadId: string,
  ): Promise<QualificationResponseDto[]> {
    const records =
      await this.leadIntelligenceService.getQualificationsByLead(leadId);
    return QualificationMapper.toResponseDtoList(records);
  }

  @Get('mock-enrichment')
  @UseGuards(JwtOrN8nAuthGuard)
  @ApiOperation({
    summary: 'Mock external enrichment service for testing & n8n',
    description:
      'Simulates an external enrichment provider (Clearbit / Apollo / Mock) for local development and n8n workflows.',
  })
  @ApiQuery({
    name: 'domain',
    required: false,
    description: 'Company domain to enrich',
  })
  @ApiQuery({
    name: 'email',
    required: false,
    description: 'Contact email to extract domain from',
  })
  @ApiQuery({
    name: 'provider',
    required: false,
    description: 'Enrichment provider name (default: mock)',
  })
  @ApiQuery({
    name: 'fail',
    required: false,
    description:
      'Set to "true" to simulate an external 500 error for retry testing',
  })
  @ApiResponse({
    status: 200,
    description: 'Mock enrichment payload returned successfully.',
    type: MockEnrichmentResponseDto,
  })
  @HttpCode(HttpStatus.OK)
  mockEnrichment(
    @Query('domain') domain?: string,
    @Query('email') email?: string,
    @Query('provider') provider?: string,
    @Query('fail') fail?: string,
  ): MockEnrichmentResponseDto {
    if (process.env.NODE_ENV === 'production') {
      throw new ForbiddenException(
        'Mock enrichment endpoint is disabled in production',
      );
    }
    return this.leadIntelligenceService.mockEnrichment({
      domain,
      email,
      provider,
      fail,
    });
  }

  // ── Lead Enrichment Endpoints (UC03) ────────────────────────────────────────

  @Post('enrich/:leadId')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Trigger AI Lead Enrichment (UC03)',
    description:
      'Initiates AI lead enrichment workflow, creates WorkflowRun and LeadEnrichment records in PENDING state, and publishes lead.enrichment.requested to RabbitMQ.',
  })
  @ApiParam({ name: 'leadId', description: 'UUID of the lead to enrich' })
  @ApiBody({ type: TriggerEnrichmentDto, required: false })
  @ApiResponse({
    status: 202,
    description: 'Enrichment request accepted and queued.',
    type: TriggerEnrichmentResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Lead not found.' })
  async triggerEnrichment(
    @Param('leadId', ParseUUIDPipe) leadId: string,
    @Body() dto?: TriggerEnrichmentDto,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<TriggerEnrichmentResponseDto> {
    return this.leadIntelligenceService.triggerEnrichment(leadId, dto, user);
  }

  @Get('enrichments/:leadId')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get all enrichment history for a lead' })
  @ApiParam({ name: 'leadId', description: 'UUID of the lead' })
  @ApiResponse({
    status: 200,
    description: 'List of all enrichment records for the lead.',
    type: [EnrichmentResponseDto],
  })
  async getEnrichments(
    @Param('leadId', ParseUUIDPipe) leadId: string,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<EnrichmentResponseDto[]> {
    const records = await this.leadIntelligenceService.getEnrichmentsByLead(
      leadId,
      user,
    );
    return EnrichmentMapper.toResponseDtoList(records);
  }

  @Get('enrichments/:leadId/latest')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get latest enrichment result for a lead' })
  @ApiParam({ name: 'leadId', description: 'UUID of the lead' })
  @ApiResponse({
    status: 200,
    description: 'Latest enrichment result details.',
    type: EnrichmentResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'No enrichment found for this lead.',
  })
  async getLatestEnrichment(
    @Param('leadId', ParseUUIDPipe) leadId: string,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<EnrichmentResponseDto | null> {
    const record = await this.leadIntelligenceService.getLatestEnrichment(
      leadId,
      user,
    );
    return record ? EnrichmentMapper.toResponseDto(record) : null;
  }

  @Get('enrichments/:leadId/internal')
  @UseGuards(N8nAuthGuard)
  @ApiOperation({
    summary: 'Internal service: Get all enrichment history for a lead',
  })
  @ApiParam({ name: 'leadId', description: 'UUID of the lead' })
  async getEnrichmentsInternal(
    @Param('leadId', ParseUUIDPipe) leadId: string,
  ): Promise<EnrichmentResponseDto[]> {
    const records =
      await this.leadIntelligenceService.getEnrichmentsByLead(leadId);
    return EnrichmentMapper.toResponseDtoList(records);
  }

  @Get('enrichments/:leadId/latest/internal')
  @UseGuards(N8nAuthGuard)
  @ApiOperation({
    summary: 'Internal service: Get latest enrichment result for a lead',
  })
  @ApiParam({ name: 'leadId', description: 'UUID of the lead' })
  async getLatestEnrichmentInternal(
    @Param('leadId', ParseUUIDPipe) leadId: string,
  ): Promise<EnrichmentResponseDto | null> {
    const record =
      await this.leadIntelligenceService.getLatestEnrichment(leadId);
    return record ? EnrichmentMapper.toResponseDto(record) : null;
  }
}
