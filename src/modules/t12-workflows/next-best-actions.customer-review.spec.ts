import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { DataSource, Repository } from 'typeorm';
import { AuditLog } from '../audit/entities/audit-log.entity.js';
import { Customer } from '../customers/entities/customer.entity.js';
import { NextBestActionRecommendation } from './entities/next-best-action-recommendation.entity.js';
import { NextBestActionsService, WF10_NAME } from './next-best-actions.service.js';
import { ReviewDecision } from '../review/enums/review.enum.js';
import { ResolveReviewTaskDto } from '../review/dto/resolve-review-task.dto.js';
import { WorkflowRun } from '../workflow/entities/workflow-run.entity.js';
import { WorkflowStatus } from '../workflow/enums/workflow.enum.js';
import { UserRole } from '../users/enums/user.enum.js';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';

describe('NextBestActionsService Customer human review', () => {
  const workflowRunId = '11111111-1111-4111-8111-111111111111';
  const customerId = '22222222-2222-4222-8222-222222222222';
  const ownerId = '33333333-3333-4333-8333-333333333333';
  const reviewer = { id: ownerId, role: UserRole.SALES } as AuthenticatedUser;

  const createHarness = () => {
    const run = {
      id: workflowRunId,
      workflowName: WF10_NAME,
      leadId: null,
      customerId,
      status: WorkflowStatus.PARTIAL,
      claimExpiresAt: null,
      finishedAt: null,
      errorMessage: null,
      outputPayload: {
        recommendationId: '44444444-4444-4444-8444-444444444444',
        reviewTaskId: null,
      },
    } as unknown as WorkflowRun;

    const recommendation = {
      id: '44444444-4444-4444-8444-444444444444',
      workflowRunId,
      entityType: 'Customer',
      entityId: customerId,
      recommendations: [],
      requiresHumanApproval: true,
      status: 'PENDING_APPROVAL',
      reviewTaskId: null,
    } as unknown as NextBestActionRecommendation;

    const workflowRuns = {
      findOne: jest.fn().mockResolvedValue(run),
    };
    const customers = {
      findOne: jest.fn().mockResolvedValue({ id: customerId, createdBy: ownerId }),
    };
    const runRepository = {
      findOne: jest.fn().mockResolvedValue(run),
      save: jest.fn().mockImplementation(async (value: WorkflowRun) => value),
    };
    const customerRepository = {
      findOne: jest.fn().mockResolvedValue({ id: customerId, createdBy: ownerId }),
    };
    const recommendationRepository = {
      findOne: jest.fn().mockResolvedValue(recommendation),
      save: jest
        .fn()
        .mockImplementation(async (value: NextBestActionRecommendation) => value),
    };
    const auditLogRepository = {
      create: jest.fn().mockImplementation((value: Partial<AuditLog>) => value),
      save: jest.fn().mockImplementation(async (value: AuditLog) => value),
    };

    const manager = {
      getRepository: jest.fn().mockImplementation((entity: unknown) => {
        const name =
          typeof entity === 'function'
            ? (entity as { name: string }).name
            : String(entity);
        if (name === 'WorkflowRun') return runRepository;
        if (name === 'Customer') return customerRepository;
        if (name === 'NextBestActionRecommendation') return recommendationRepository;
        if (name === 'AuditLog') return auditLogRepository;
        throw new Error(`Unexpected repository: ${name}`);
      }),
    };
    const dataSource = {
      transaction: jest.fn().mockImplementation(
        async (callback: (transactionManager: typeof manager) => Promise<unknown>) =>
          callback(manager),
      ),
    };

    const service = new NextBestActionsService(
      workflowRuns as never,
      {} as never,
      customers as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      dataSource as unknown as DataSource,
      {} as never,
      {} as never,
    );

    return {
      service,
      run,
      recommendation,
      workflowRuns,
      customers,
      runRepository,
      customerRepository,
      recommendationRepository,
      auditLogRepository,
      dataSource,
    };
  };

  it('records Customer approval and completes the WF10 run without executing an action', async () => {
    const harness = createHarness();
    const dto = {
      decision: ReviewDecision.APPROVE,
      reviewComment: 'Approved for manual follow-up',
    } as ResolveReviewTaskDto;

    const result = await harness.service.resolveCustomerReviewRequest(
      workflowRunId,
      dto,
      reviewer,
    );

    expect(result).toMatchObject({
      workflowRunId,
      status: WorkflowStatus.SUCCESS,
      recommendationId: harness.recommendation.id,
      reviewTaskId: null,
      decision: ReviewDecision.APPROVE,
      recommendationStatus: 'APPROVED',
      reviewerId: ownerId,
    });
    expect(harness.recommendationRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'APPROVED' }),
    );
    expect(harness.runRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: WorkflowStatus.SUCCESS,
        finishedAt: expect.any(Date),
        outputPayload: expect.objectContaining({
          humanReview: expect.objectContaining({
            reviewTaskId: null,
            decision: ReviewDecision.APPROVE,
            recommendationStatus: 'APPROVED',
          }),
        }),
      }),
    );
    expect(harness.auditLogRepository.save).toHaveBeenCalled();
  });

  it('records REJECT and MODIFY as separate terminal recommendation outcomes', async () => {
    const cases = [
      [ReviewDecision.REJECT, 'REJECTED'],
      [ReviewDecision.MODIFY, 'MODIFICATION_REQUESTED'],
    ] as const;

    for (const [decision, recommendationStatus] of cases) {
      const harness = createHarness();
      await harness.service.resolveCustomerReviewRequest(
        workflowRunId,
        {
          decision,
          reviewComment: 'Reviewer feedback',
        } as ResolveReviewTaskDto,
        reviewer,
      );
      expect(harness.recommendationRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: recommendationStatus }),
      );
    }
  });

  it('does not disclose a Customer review request to a different creator', async () => {
    const harness = createHarness();
    harness.customers.findOne.mockResolvedValue({
      id: customerId,
      createdBy: 'another-user',
    });

    await expect(
      harness.service.resolveCustomerReviewRequest(
        workflowRunId,
        {
          decision: ReviewDecision.APPROVE,
          reviewComment: 'Approved',
        } as ResolveReviewTaskDto,
        reviewer,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(harness.dataSource.transaction).not.toHaveBeenCalled();
  });

  it('rejects an already completed Customer review', async () => {
    const harness = createHarness();
    harness.runRepository.findOne.mockResolvedValue({
      ...harness.run,
      status: WorkflowStatus.SUCCESS,
    });

    await expect(
      harness.service.resolveCustomerReviewRequest(
        workflowRunId,
        {
          decision: ReviewDecision.APPROVE,
          reviewComment: 'Approved',
        } as ResolveReviewTaskDto,
        reviewer,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('requires a comment for REJECT and MODIFY decisions', async () => {
    const harness = createHarness();

    await expect(
      harness.service.resolveCustomerReviewRequest(
        workflowRunId,
        { decision: ReviewDecision.MODIFY } as ResolveReviewTaskDto,
        reviewer,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(harness.dataSource.transaction).not.toHaveBeenCalled();
  });
});
