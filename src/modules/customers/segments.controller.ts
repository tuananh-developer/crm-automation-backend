import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SegmentsService } from './segments.service.js';
import {
  CreateSegmentDto,
  EvaluateSegmentBulkDto,
  EvaluateSegmentDto,
  QuerySegmentDto,
  UpdateSegmentDto,
} from './dto/index.js';
import {
  ApiPaginatedResponse,
  PaginatedResponseDto,
} from '../../common/index.js';
import {
  EvaluateSegmentBulkResponseDto,
  EvaluateSegmentResponseDto,
  DeleteSegmentResponseDto,
  SegmentResponseDto,
} from './dto/segment-response.dto.js';
import { CustomerResponseDto } from './dto/customer-response.dto.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { UserRole } from '../users/enums/user.enum.js';

@ApiTags('Segments')
@Controller('segments')
@UseGuards(JwtAuthGuard)
export class SegmentsController {
  constructor(private readonly segmentsService: SegmentsService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a new segment',
    description: 'Creates a new customer segment with the specified criteria.',
  })
  @ApiBody({ type: CreateSegmentDto })
  @ApiResponse({
    status: 201,
    description: 'The segment has been successfully created.',
    type: SegmentResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed or missing required fields.',
  })
  @ApiResponse({
    status: 409,
    description: 'A segment with this name already exists.',
  })
  create(
    @Body() dto: CreateSegmentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<SegmentResponseDto> {
    return this.segmentsService.create(dto, actor);
  }

  @Get()
  @ApiOperation({
    summary: 'Get paginated list of segments',
    description:
      'Retrieve segments with optional filtering by status, search, and pagination.',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    description: 'Search term for segment name or description',
  })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({
    name: 'isActive',
    required: false,
    enum: [true, false],
    description: 'Filter segments by active status',
  })
  @ApiPaginatedResponse(SegmentResponseDto, 'Paginated list of segments.')
  findAll(
    @Query() query: QuerySegmentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PaginatedResponseDto<SegmentResponseDto>> {
    return this.segmentsService.findAll(query, actor);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get segment details by ID' })
  @ApiParam({ name: 'id', description: 'UUID of the segment' })
  @ApiResponse({
    status: 200,
    description: 'Segment found.',
    type: SegmentResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Segment not found.' })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<SegmentResponseDto> {
    return this.segmentsService.findOne(id, actor);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update an existing segment' })
  @ApiParam({ name: 'id', description: 'UUID of the segment to update' })
  @ApiBody({ type: UpdateSegmentDto })
  @ApiResponse({
    status: 200,
    description: 'Segment updated successfully.',
    type: SegmentResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Segment not found.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSegmentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<SegmentResponseDto> {
    return this.segmentsService.update(id, dto, actor);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Delete a segment' })
  @ApiParam({ name: 'id', description: 'UUID of the segment to delete' })
  @ApiResponse({
    status: 200,
    description: 'Segment deleted successfully.',
    type: DeleteSegmentResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Segment not found.' })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<DeleteSegmentResponseDto> {
    return this.segmentsService.remove(id, actor);
  }

  @Get(':id/customers')
  @ApiOperation({
    summary: 'Get customers in a segment',
    description:
      'Retrieve customers that belong to a specific segment with optional search and pagination.',
  })
  @ApiParam({ name: 'id', description: 'UUID of the segment' })
  @ApiQuery({
    name: 'search',
    required: false,
    description: 'Search term for customer name, email, or company name',
  })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiPaginatedResponse(
    CustomerResponseDto,
    'Paginated list of customers in the segment.',
  )
  getCustomers(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: QuerySegmentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<PaginatedResponseDto<CustomerResponseDto>> {
    return this.segmentsService.getCustomers(id, query, actor);
  }

  @Post(':id/evaluate')
  @ApiOperation({
    summary: 'Evaluate a customer against a segment',
    description:
      'Evaluates whether a specific customer matches the criteria of a segment.',
  })
  @ApiParam({ name: 'id', description: 'UUID of the segment' })
  @ApiBody({ type: EvaluateSegmentDto })
  @ApiResponse({
    status: 200,
    description: 'Evaluation result indicating match status and confidence.',
    type: EvaluateSegmentResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed or missing required fields.',
  })
  @ApiResponse({
    status: 404,
    description: 'Segment or customer not found.',
  })
  evaluateCustomer(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EvaluateSegmentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<EvaluateSegmentResponseDto> {
    return this.segmentsService.evaluateCustomer(id, dto, actor);
  }

  @Post(':id/evaluate-all')
  @ApiOperation({
    summary: 'Evaluate all customers against a segment',
    description:
      'Evaluates all customers (or a specified subset) against the criteria of a segment.',
  })
  @ApiParam({ name: 'id', description: 'UUID of the segment' })
  @ApiBody({ type: EvaluateSegmentBulkDto })
  @ApiResponse({
    status: 200,
    description:
      'Batch evaluation results including counts of matched customers.',
    type: EvaluateSegmentBulkResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed or missing required fields.',
  })
  evaluateAll(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EvaluateSegmentBulkDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<EvaluateSegmentBulkResponseDto> {
    return this.segmentsService.evaluateAll(id, dto, actor);
  }

  @Post(':id/workflow-trigger')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      'Trigger complete n8n WF07 Customer Segmentation workflow for an active segment',
  })
  @ApiParam({ name: 'id', description: 'UUID of the segment' })
  triggerWorkflow(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.segmentsService.triggerSegmentWorkflow(
      id,
      actor,
      idempotencyKey,
    );
  }

  @Get(':id/workflow-summary')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary:
      'Get latest WF07 Customer Segmentation workflow run status and persisted summary',
  })
  @ApiParam({ name: 'id', description: 'UUID of the segment' })
  @ApiQuery({ name: 'runId', required: false, type: String })
  getWorkflowSummary(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Query('runId') runId?: string,
  ) {
    return this.segmentsService.getSegmentWorkflowSummary(id, actor, runId);
  }
}
