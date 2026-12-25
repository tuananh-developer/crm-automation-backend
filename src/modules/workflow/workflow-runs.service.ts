import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import { UserRole } from '../users/enums/user.enum.js';
import { WorkflowRun } from './entities/workflow-run.entity.js';
import { WorkflowStatus } from './enums/workflow.enum.js';

export interface WorkflowRunStatus {
  id: string;
  workflowName: string;
  status: WorkflowStatus;
  leadId: string | null;
  customerId: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  errorMessage: string | null;
}

const SAFE_N8N_FAILURE_PATTERN =
  /^N8N_EXECUTION_FAILED:([A-Z0-9_]{2,80}): ([^\r\n]{1,120})$/;

@Injectable()
export class WorkflowRunsService {
  constructor(
    @InjectRepository(WorkflowRun)
    private readonly workflowRunsRepository: Repository<WorkflowRun>,
  ) {}

  async list(
    query: { page?: number; limit?: number; status?: string; workflowName?: string },
    actor: AuthenticatedUser,
  ): Promise<{
    data: WorkflowRunStatus[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.floor(query.limit ?? 20)));
    const qb = this.workflowRunsRepository
      .createQueryBuilder('run')
      .leftJoin('run.lead', 'lead')
      .leftJoin('run.customer', 'customer')
      .leftJoin('customer.convertedLeads', 'convertedLead');
    if (actor.role === UserRole.SALES) {
      qb.andWhere(
        '(run.triggeredByUserId = :actorId OR lead.ownerId = :actorId OR customer.createdBy = :actorId OR convertedLead.ownerId = :actorId OR convertedLead.convertedBy = :actorId)',
        { actorId: actor.id },
      );
    }
    if (query.status) qb.andWhere('run.status = :status', { status: query.status });
    if (query.workflowName) qb.andWhere('run.workflowName = :workflowName', { workflowName: query.workflowName });
    qb.orderBy('run.createdAt', 'DESC').skip((page - 1) * limit).take(limit);
    const [runs, total] = await qb.distinct(true).getManyAndCount();
    return {
      data: runs.map((run) => ({
        id: run.id,
        workflowName: run.workflowName,
        status: run.status,
        leadId: run.leadId,
        customerId: run.customerId,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        createdAt: run.createdAt,
        errorMessage: this.getSafeErrorMessage(run),
      })),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async getById(
    runId: string,
    actor: AuthenticatedUser,
  ): Promise<WorkflowRunStatus> {
    const run = await this.workflowRunsRepository.findOne({
      where: { id: runId },
      relations: { lead: true, customer: { convertedLeads: true } },
    });

    // Avoid disclosing whether another user's workflow run exists.
    if (!run) {
      throw new NotFoundException('Workflow run not found');
    }

    const ownsLinkedCustomer =
      run.customer?.createdBy === actor.id ||
      Boolean(
        run.customer?.convertedLeads?.some(
          (lead) => lead.ownerId === actor.id || lead.convertedBy === actor.id,
        ),
      );

    if (
      actor.role === UserRole.SALES &&
      run.triggeredByUserId !== actor.id &&
      run.lead?.ownerId !== actor.id &&
      !ownsLinkedCustomer
    ) {
      throw new NotFoundException('Workflow run not found');
    }

    return {
      id: run.id,
      workflowName: run.workflowName,
      status: run.status,
      leadId: run.leadId,
      customerId: run.customerId,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      createdAt: run.createdAt,
      errorMessage: this.getSafeErrorMessage(run),
    };
  }

  private getSafeErrorMessage(run: WorkflowRun): string | null {
    if (run.status !== WorkflowStatus.FAILED || !run.errorMessage) {
      return null;
    }

    // Only expose the structured failure emitted by the shared n8n Error
    // Handler. Never send arbitrary provider messages, stack traces or inputs
    // to the browser.
    return SAFE_N8N_FAILURE_PATTERN.test(run.errorMessage)
      ? run.errorMessage
      : 'Workflow execution failed. Check the workflow execution details.';
  }
}
