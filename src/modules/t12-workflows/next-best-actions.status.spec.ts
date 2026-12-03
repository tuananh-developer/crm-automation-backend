import { NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import { Customer } from '../customers/entities/customer.entity.js';
import { Lead } from '../leads/entities/lead.entity.js';
import { UserRole } from '../users/enums/user.enum.js';
import { WorkflowRun } from '../workflow/entities/workflow-run.entity.js';
import { NextBestActionsService, WF10_NAME } from './next-best-actions.service.js';

describe('NextBestActionsService request status', () => {
  const workflowRunId = '11111111-1111-4111-8111-111111111111';
  const leadId = '22222222-2222-4222-8222-222222222222';
  const customerId = '33333333-3333-4333-8333-333333333333';
  const ownerId = '44444444-4444-4444-8444-444444444444';

  let workflowRuns: { findOne: jest.Mock };
  let leads: { findOne: jest.Mock };
  let customers: { findOne: jest.Mock };
  let service: NextBestActionsService;

  const run = (overrides: Partial<WorkflowRun> = {}) =>
    ({
      id: workflowRunId,
      workflowName: WF10_NAME,
      leadId,
      customerId: null,
      status: 'PARTIAL',
      outputPayload: {
        recommendationId: '55555555-5555-4555-8555-555555555555',
        reviewTaskId: '66666666-6666-4666-8666-666666666666',
        notificationFound: true,
      },
      errorMessage: null,
      finishedAt: null,
      ...overrides,
    }) as WorkflowRun;

  const actor = (id = ownerId, role = UserRole.SALES) =>
    ({ id, role }) as AuthenticatedUser;

  beforeEach(() => {
    workflowRuns = { findOne: jest.fn().mockResolvedValue(run()) };
    leads = { findOne: jest.fn().mockResolvedValue({ id: leadId, ownerId }) };
    customers = {
      findOne: jest.fn().mockResolvedValue({ id: customerId, createdBy: ownerId }),
    };

    service = new NextBestActionsService(
      workflowRuns as never,
      leads as never,
      customers as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  });

  it('returns the current WF10 state and persisted identifiers to the Lead owner', async () => {
    await expect(service.getRequestStatus(workflowRunId, actor())).resolves.toEqual({
      workflowRunId,
      status: 'PARTIAL',
      recommendationId: '55555555-5555-4555-8555-555555555555',
      reviewTaskId: '66666666-6666-4666-8666-666666666666',
      notificationFound: true,
      errorMessage: null,
      finishedAt: null,
    });

    expect(workflowRuns.findOne).toHaveBeenCalledWith({
      where: { id: workflowRunId, workflowName: WF10_NAME },
    });
    expect(leads.findOne).toHaveBeenCalledWith({
      where: { id: leadId },
      select: { id: true, ownerId: true },
    });
  });

  it('does not disclose a Lead run to another Sales user', async () => {
    await expect(
      service.getRequestStatus(workflowRunId, actor('other-user')),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('authorizes Customer runs against createdBy', async () => {
    workflowRuns.findOne.mockResolvedValue(
      run({ leadId: null, customerId }),
    );

    await expect(service.getRequestStatus(workflowRunId, actor())).resolves.toMatchObject({
      workflowRunId,
      status: 'PARTIAL',
      notificationFound: true,
    });
    expect(customers.findOne).toHaveBeenCalledWith({
      where: { id: customerId },
      select: { id: true, createdBy: true },
    });
    expect(leads.findOne).not.toHaveBeenCalled();
  });

  it('does not disclose a Customer run to a different creator', async () => {
    workflowRuns.findOne.mockResolvedValue(
      run({ leadId: null, customerId }),
    );
    customers.findOne.mockResolvedValue({
      id: customerId,
      createdBy: 'someone-else',
    });

    await expect(
      service.getRequestStatus(workflowRunId, actor()),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('allows Admin to inspect the run without loading its entity owner', async () => {
    await expect(
      service.getRequestStatus(workflowRunId, actor('admin-user', UserRole.ADMIN)),
    ).resolves.toMatchObject({ workflowRunId, status: 'PARTIAL' });
    expect(leads.findOne).not.toHaveBeenCalled();
    expect(customers.findOne).not.toHaveBeenCalled();
  });

  it('rejects missing and non-WF10 runs', async () => {
    workflowRuns.findOne.mockResolvedValue(null);
    await expect(
      service.getRequestStatus(workflowRunId, actor()),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('normalizes missing output fields to null while the workflow is pending', async () => {
    workflowRuns.findOne.mockResolvedValue(
      run({
        status: 'PENDING' as WorkflowRun['status'],
        outputPayload: null,
        errorMessage: null,
      }),
    );

    await expect(service.getRequestStatus(workflowRunId, actor())).resolves.toEqual({
      workflowRunId,
      status: 'PENDING',
      recommendationId: null,
      reviewTaskId: null,
      notificationFound: null,
      errorMessage: null,
      finishedAt: null,
    });
  });
});
