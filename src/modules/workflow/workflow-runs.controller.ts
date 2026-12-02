import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import {
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import { WorkflowRunsService } from './workflow-runs.service.js';

@ApiTags('Workflow runs')
@Controller('workflow-runs')
@UseGuards(JwtAuthGuard)
export class WorkflowRunsController {
  constructor(private readonly workflowRunsService: WorkflowRunsService) {}

  @Get(':runId')
  @ApiOperation({
    summary: 'Get the status of a workflow run',
    description:
      'Returns lifecycle timestamps and a sanitized failure detail for a run visible to the authenticated user. Raw workflow input/output payloads are never exposed.',
  })
  @ApiParam({ name: 'runId', description: 'UUID of the workflow run' })
  @ApiResponse({ status: 200, description: 'Workflow run status.' })
  @ApiResponse({ status: 404, description: 'Workflow run not found.' })
  async getById(
    @Param('runId', ParseUUIDPipe) runId: string,
    @CurrentUser() actor: AuthenticatedUser | null,
  ) {
    if (!actor) {
      throw new NotFoundException('Workflow run not found');
    }
    return this.workflowRunsService.getById(runId, actor);
  }
}
