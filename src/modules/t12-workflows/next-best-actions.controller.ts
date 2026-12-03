import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import { StartNextBestActionDto } from './dto/index.js';
import { ResolveReviewTaskDto } from '../review/dto/resolve-review-task.dto.js';
import { NextBestActionsService } from './next-best-actions.service.js';

@ApiTags('Next Best Actions')
@Controller('next-best-actions')
@UseGuards(JwtAuthGuard)
export class NextBestActionsController {
  constructor(private readonly service: NextBestActionsService) {}

  @Get('requests/:workflowRunId')
  @ApiOperation({
    summary:
      'Read the current state of an authorized Next Best Action workflow request',
  })
  @ApiResponse({
    status: 200,
    description:
      'Current workflow status and any persisted recommendation/review identifiers.',
  })
  getRequestStatus(
    @Param('workflowRunId', ParseUUIDPipe) workflowRunId: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.service.getRequestStatus(workflowRunId, actor);
  }

  @Patch('requests/:workflowRunId/review')
  @ApiOperation({
    summary: 'Resolve the human review for a Customer WF10 request',
    description:
      'Records an authorized Customer owner/Admin decision. Approval does not execute the suggested CRM actions.',
  })
  @ApiBody({ type: ResolveReviewTaskDto })
  @ApiResponse({
    status: 200,
    description: 'Customer WF10 recommendation review recorded.',
  })
  resolveCustomerRequestReview(
    @Param('workflowRunId', ParseUUIDPipe) workflowRunId: string,
    @Body() dto: ResolveReviewTaskDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.service.resolveCustomerReviewRequest(workflowRunId, dto, actor);
  }

  @Get(':recommendationId')
  @ApiOperation({
    summary:
      'Read a recommendation visible to its Lead/Customer owner or Admin',
  })
  getRecommendation(
    @Param('recommendationId', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.service.getRecommendation(id, actor);
  }

  @Post('requests')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      'Request an AI Next Best Action analysis for an authorized Lead or Customer',
  })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: StartNextBestActionDto })
  @ApiResponse({
    status: 202,
    description: 'WorkflowRun created or reused and dispatched to n8n.',
  })
  request(
    @Body() dto: StartNextBestActionDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.service.request(dto, actor, idempotencyKey);
  }
}
