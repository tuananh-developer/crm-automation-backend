import { InternalServerErrorException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { OutboxTransport } from '../../infrastructure/rabbitmq/entities/outbox-event.entity.js';
import { N8nWorkflowDispatchService } from './n8n-workflow-dispatch.service.js';

describe('N8nWorkflowDispatchService', () => {
  const paths = [
    'internal/t12-wf10-next-best-action',
    'internal/t12-wf11-sales-meeting',
    'internal/t12-wf12-quote-proposal',
  ] as const;

  let service: N8nWorkflowDispatchService;
  let recordRepository: {
    create: jest.Mock;
    save: jest.Mock;
  };
  let manager: { getRepository: jest.Mock };

  beforeEach(() => {
    recordRepository = {
      create: jest.fn((record: unknown) => record),
      save: jest.fn((record: unknown) => Promise.resolve(record)),
    };
    manager = {
      getRepository: jest.fn().mockReturnValue(recordRepository),
    };
    service = new N8nWorkflowDispatchService();
  });

  it.each(paths)('uses N8N_BASE_URL for %s', async (workflowPath) => {
    const payload = { workflowRunId: 'run-1' };

    const event = await service.enqueue(
      manager as unknown as EntityManager,
      'N8N_BASE_URL',
      workflowPath,
      payload,
    );

    expect(event).toMatchObject({
      transport: OutboxTransport.HTTP,
      destination: 'N8N_BASE_URL',
      destinationPath: workflowPath,
      payload,
    });
    expect(recordRepository.save).toHaveBeenCalledWith(event);
  });

  it('rejects a workflow path that is not allowlisted for the shared base URL', async () => {
    await expect(
      service.enqueue(
        manager as unknown as EntityManager,
        'N8N_BASE_URL',
        'internal/unapproved-workflow',
        {},
      ),
    ).rejects.toBeInstanceOf(InternalServerErrorException);

    expect(recordRepository.create).not.toHaveBeenCalled();
    expect(recordRepository.save).not.toHaveBeenCalled();
  });
});
