import { NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import { Lead } from '../leads/entities/lead.entity.js';
import { Customer } from '../customers/entities/customer.entity.js';
import { UserRole, UserStatus } from '../users/enums/user.enum.js';
import { WorkflowRun } from './entities/workflow-run.entity.js';
import { WorkflowStatus } from './enums/workflow.enum.js';
import { WorkflowRunsService } from './workflow-runs.service.js';

describe('WorkflowRunsService', () => {
  const owner: AuthenticatedUser = {
    id: 'user-owner',
    name: 'Sales Owner',
    email: 'owner@example.test',
    role: UserRole.SALES,
    status: UserStatus.ACTIVE,
    lastLoginAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  };
  const otherSalesUser: AuthenticatedUser = {
    ...owner,
    id: 'user-other',
    email: 'other@example.test',
  };
  const admin: AuthenticatedUser = {
    ...owner,
    id: 'user-admin',
    role: UserRole.ADMIN,
    email: 'admin@example.test',
  };

  let run: WorkflowRun;
  let repository: { findOne: jest.Mock };
  let service: WorkflowRunsService;

  beforeEach(() => {
    run = {
      id: '11111111-1111-4111-8111-111111111111',
      workflowName: 'lead-qualification',
      n8nExecutionId: null,
      claimExpiresAt: null,
      leadId: '22222222-2222-4222-8222-222222222222',
      customerId: null,
      triggeredByUserId: owner.id,
      status: WorkflowStatus.RUNNING,
      inputPayload: { private: 'must-not-be-returned' },
      outputPayload: { private: 'must-not-be-returned' },
      errorMessage: null,
      startedAt: new Date('2026-12-02T08:00:00.000Z'),
      finishedAt: null,
      idempotencyKey: null,
      createdAt: new Date('2026-12-02T08:00:00.000Z'),
      lead: Object.assign(new Lead(), { ownerId: owner.id }),
    };

    repository = {
      findOne: jest.fn().mockResolvedValue(run),
    };
    service = new WorkflowRunsService(
      repository as unknown as Repository<WorkflowRun>,
    );
  });

  it('returns only status metadata for an authorized lead owner', async () => {
    const result = await service.getById(run.id, owner);

    expect(repository.findOne).toHaveBeenCalledWith({
      where: { id: run.id },
      relations: { lead: true, customer: { convertedLeads: true } },
    });
    expect(result).toEqual({
      id: run.id,
      workflowName: 'lead-qualification',
      status: WorkflowStatus.RUNNING,
      leadId: run.leadId,
      customerId: run.customerId,
      startedAt: run.startedAt,
      finishedAt: null,
      createdAt: run.createdAt,
      errorMessage: null,
    });
    expect(result).not.toHaveProperty('inputPayload');
    expect(result).not.toHaveProperty('outputPayload');
  });

  it('allows an owner to read a run started by an administrator', async () => {
    run.triggeredByUserId = admin.id;
    await expect(service.getById(run.id, owner)).resolves.toMatchObject({
      status: WorkflowStatus.RUNNING,
    });
  });

  it('allows administrators to read workflow runs', async () => {
    run.triggeredByUserId = otherSalesUser.id;
    run.lead = Object.assign(new Lead(), { ownerId: otherSalesUser.id });
    await expect(service.getById(run.id, admin)).resolves.toMatchObject({
      id: run.id,
    });
  });

  it('allows a sales owner to read a run linked to a customer they own', async () => {
    run.lead = undefined;
    run.customer = Object.assign(new Customer(), { createdBy: owner.id, convertedLeads: [] });
    run.customerId = '33333333-3333-4333-8333-333333333333';

    await expect(service.getById(run.id, owner)).resolves.toMatchObject({
      customerId: run.customerId,
    });
    expect(repository.findOne).toHaveBeenCalledWith({
      where: { id: run.id },
      relations: { lead: true, customer: { convertedLeads: true } },
    });
  });

  it('allows a sales owner to read a run linked to a customer converted from their lead', async () => {
    run.lead = undefined;
    run.customer = Object.assign(new Customer(), {
      createdBy: otherSalesUser.id,
      convertedLeads: [Object.assign(new Lead(), { ownerId: owner.id, convertedBy: otherSalesUser.id })],
    });
    run.customerId = '33333333-3333-4333-8333-333333333333';

    await expect(service.getById(run.id, owner)).resolves.toMatchObject({
      customerId: run.customerId,
    });
  });

  it('does not disclose runs belonging to another sales user', async () => {
    run.triggeredByUserId = owner.id;
    run.lead = Object.assign(new Lead(), { ownerId: owner.id });

    await expect(service.getById(run.id, otherSalesUser)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('returns a sanitized failure message from the shared n8n Error Handler', async () => {
    run.status = WorkflowStatus.FAILED;
    run.errorMessage = 'N8N_EXECUTION_FAILED:UPSTREAM_TIMEOUT: Gemini Qualification';

    await expect(service.getById(run.id, owner)).resolves.toMatchObject({
      status: WorkflowStatus.FAILED,
      errorMessage: run.errorMessage,
    });
  });

  it('hides arbitrary provider errors and stack traces', async () => {
    run.status = WorkflowStatus.FAILED;
    run.errorMessage = 'API key sk-secret\nError: provider stack trace';

    await expect(service.getById(run.id, owner)).resolves.toMatchObject({
      errorMessage:
        'Workflow execution failed. Check the workflow execution details.',
    });
  });

  it('returns not found when the workflow run does not exist', async () => {
    repository.findOne.mockResolvedValue(null);

    await expect(service.getById(run.id, owner)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
