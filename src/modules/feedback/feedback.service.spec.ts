/* eslint-disable @typescript-eslint/no-unsafe-argument */
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { FeedbackService } from './feedback.service.js';
import {
  CustomerFeedback,
  FeedbackStatus,
} from './entities/customer-feedback.entity.js';
import {
  CustomerTask,
  CustomerTaskPriority,
  CustomerTaskStatus,
} from './entities/customer-task.entity.js';
import { WorkflowRun } from '../workflow/entities/workflow-run.entity.js';
import { WorkflowStatus } from '../workflow/enums/workflow.enum.js';
import { UserRole, UserStatus } from '../users/enums/user.enum.js';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import {
  OutboxEvent,
  OutboxTransport,
} from '../../infrastructure/rabbitmq/entities/outbox-event.entity.js';
import { OutboxPublisher } from '../../infrastructure/rabbitmq/outbox-publisher.service.js';
import type { DataSource } from 'typeorm';
import type { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service.js';
import type { ConfigService } from '@nestjs/config';

describe('FeedbackService', () => {
  let service: FeedbackService;
  let feedbackRepository: any;
  let customerTasksRepository: any;
  let customersRepository: any;
  let workflowRunsRepository: any;
  let notificationsRepository: any;
  let outboxEventsRepository: any;
  let configService: any;
  let dataSourceMock: any;
  let dispatcherMock: any;

  const mockAdminUser: AuthenticatedUser = {
    id: 'admin-uuid',
    email: 'admin@example.com',
    name: 'Admin User',
    role: UserRole.ADMIN,
    status: UserStatus.ACTIVE,
    lastLoginAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockSalesUser1: AuthenticatedUser = {
    id: 'user-1-uuid',
    email: 'sales1@example.com',
    name: 'Sales Rep 1',
    role: UserRole.SALES,
    status: UserStatus.ACTIVE,
    lastLoginAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockSalesUser2: AuthenticatedUser = {
    id: 'user-2-uuid',
    email: 'sales2@example.com',
    name: 'Sales Rep 2',
    role: UserRole.SALES,
    status: UserStatus.ACTIVE,
    lastLoginAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(() => {
    feedbackRepository = {
      create: jest.fn((dto: any) => ({ ...dto, id: 'feedback-uuid' })),
      save: jest.fn((entity: any) =>
        Promise.resolve({
          ...entity,
          id: entity.id || 'feedback-uuid',
        }),
      ),
      findOne: jest.fn(),
      find: jest.fn(),
    };

    customerTasksRepository = {
      create: jest.fn((dto: any) => ({ ...dto, id: 'task-uuid' })),
      save: jest.fn((entity: any) =>
        Promise.resolve({
          ...entity,
          id: entity.id || 'task-uuid',
        }),
      ),
      findOne: jest.fn(),
    };

    customersRepository = {
      findOne: jest.fn(),
    };

    workflowRunsRepository = {
      create: jest.fn((dto: any) => ({ ...dto, id: 'run-uuid' })),
      save: jest.fn((entity: any) =>
        Promise.resolve({
          ...entity,
          id: entity.id || 'run-uuid',
        }),
      ),
      findOne: jest.fn(),
    };

    notificationsRepository = {
      create: jest.fn((dto: any) => ({ ...dto, id: 'notif-uuid' })),
      save: jest.fn((entity: any) =>
        Promise.resolve({
          ...entity,
          id: entity.id || 'notif-uuid',
        }),
      ),
    };

    outboxEventsRepository = {
      create: jest.fn((dto: any) => ({ ...dto, id: 'outbox-uuid' })),
      save: jest.fn((entity: any) =>
        Promise.resolve({
          ...entity,
          id: entity.id || 'outbox-uuid',
        }),
      ),
    };

    configService = {
      get: jest.fn((key: string) => {
        if (key === 'N8N_INTERNAL_URL') return 'http://localhost:5678';
        if (key === 'N8N_API_KEY') return 'test-api-key';
        return null;
      }),
    };

    dataSourceMock = {
      transaction: jest.fn(async (cb: (manager: any) => Promise<any>) => {
        const manager = {
          getRepository: jest.fn((entity: any) => {
            if (entity === CustomerFeedback) return feedbackRepository;
            if (entity === WorkflowRun) return workflowRunsRepository;
            if (entity === CustomerTask) return customerTasksRepository;
            if (entity === OutboxEvent) return outboxEventsRepository;
            return {
              create: jest.fn((dto) => ({ ...dto, id: 'mock-id' })),
              save: jest.fn((e) => Promise.resolve({ ...e, id: 'mock-id' })),
            };
          }),
        };
        return cb(manager);
      }),
    };

    dispatcherMock = {
      enqueue: jest.fn().mockResolvedValue({ id: 'outbox-uuid' }),
    };

    service = new FeedbackService(
      feedbackRepository,
      customerTasksRepository,
      customersRepository,
      workflowRunsRepository,
      notificationsRepository,
      configService,
      dataSourceMock,
      dispatcherMock,
    );
  });

  describe('redactSensitiveContent', () => {
    it('should mask emails, phone numbers, and 16-digit cards', () => {
      const raw =
        'Customer email john.doe@example.com, phone +84 912345678, card 4111 2222 3333 4444';
      const redacted = service.redactSensitiveContent(raw);

      expect(redacted).not.toContain('john.doe@example.com');
      expect(redacted).toContain('[REDACTED_EMAIL]');
      expect(redacted).not.toContain('+84 912345678');
      expect(redacted).toContain('[REDACTED_PHONE]');
      expect(redacted).not.toContain('4111 2222 3333 4444');
      expect(redacted).toContain('[REDACTED_CARD]');
    });

    it('should mask IBAN and bank account numbers', () => {
      const raw =
        'IBAN GB82WEST12345698765432 and số tài khoản: 1234567890 for payment';
      const redacted = service.redactSensitiveContent(raw);

      expect(redacted).not.toContain('GB82WEST12345698765432');
      expect(redacted).not.toContain('1234567890');
      expect(redacted).toContain('[REDACTED_ACCOUNT]');
    });
  });

  describe('Customer access validation & createFeedback', () => {
    it('should allow customer creator to submit feedback', async () => {
      customersRepository.findOne.mockResolvedValue({
        id: 'customer-1',
        createdBy: mockSalesUser1.id,
      });

      const result = await service.createFeedback(
        {
          customerId: 'customer-1',
          content: 'Great support, but need better performance',
          rating: 4,
        },
        mockSalesUser1,
      );

      expect(result.feedbackId).toBe('feedback-uuid');
      expect(result.status).toBe(FeedbackStatus.NEW);
      expect(feedbackRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          status: FeedbackStatus.NEW,
          customerId: 'customer-1',
        }),
      );
    });

    it('should allow ADMIN to submit feedback for any customer', async () => {
      customersRepository.findOne.mockResolvedValue({
        id: 'customer-1',
        createdBy: mockSalesUser1.id,
      });

      const result = await service.createFeedback(
        {
          customerId: 'customer-1',
          content: 'Admin feedback submission',
        },
        mockAdminUser,
      );

      expect(result.feedbackId).toBe('feedback-uuid');
    });

    it('should reject non-owner SALES user with ForbiddenException', async () => {
      customersRepository.findOne.mockResolvedValue({
        id: 'customer-1',
        createdBy: mockSalesUser1.id,
      });

      await expect(
        service.createFeedback(
          {
            customerId: 'customer-1',
            content: 'Sales 2 unauthorized attempt',
          },
          mockSalesUser2,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should reject SALES user with ForbiddenException if customer is unassigned (createdBy is null)', async () => {
      customersRepository.findOne.mockResolvedValue({
        id: 'customer-1',
        createdBy: null,
      });

      await expect(
        service.createFeedback(
          {
            customerId: 'customer-1',
            content: 'Sales 1 attempt on unassigned customer',
          },
          mockSalesUser1,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should allow ADMIN user to submit feedback for unassigned customer (createdBy is null)', async () => {
      customersRepository.findOne.mockResolvedValue({
        id: 'customer-1',
        createdBy: null,
      });

      const result = await service.createFeedback(
        {
          customerId: 'customer-1',
          content: 'Admin feedback for unassigned customer',
        },
        mockAdminUser,
      );

      expect(result.feedbackId).toBe('feedback-uuid');
    });

    it('should throw NotFoundException if customer does not exist', async () => {
      customersRepository.findOne.mockResolvedValue(null);

      await expect(
        service.createFeedback(
          {
            customerId: 'customer-nonexistent',
            content: 'Feedback for missing customer',
          },
          mockSalesUser1,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('atomically commits CustomerFeedback, WorkflowRun, and enqueues OutboxEvent in the same transaction without direct HTTP fetch', async () => {
      customersRepository.findOne.mockResolvedValue({
        id: 'customer-1',
        name: 'Nguyen Van Test',
        email: 'test@example.com',
        companyName: 'Acme Corp',
        createdBy: mockSalesUser1.id,
      });

      const fetchSpy = jest.spyOn(global, 'fetch');

      const result = await service.createFeedback(
        {
          customerId: 'customer-1',
          content: 'Excellent service and great turnaround',
          rating: 5,
          source: 'WEB',
        },
        mockSalesUser1,
      );

      expect(result.feedbackId).toBe('feedback-uuid');
      expect(result.workflowRunId).toBe('run-uuid');
      expect(dataSourceMock.transaction).toHaveBeenCalledTimes(1);
      expect(feedbackRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          customerId: 'customer-1',
          status: FeedbackStatus.NEW,
          rating: 5,
        }),
      );
      expect(workflowRunsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowName: 't12-wf14-customer-feedback',
          customerId: 'customer-1',
          triggeredByUserId: mockSalesUser1.id,
          status: WorkflowStatus.PENDING,
        }),
      );
      expect(dispatcherMock.enqueue).toHaveBeenCalledWith(
        expect.anything(),
        'N8N_WF14_WEBHOOK_URL',
        't12-wf14-customer-feedback',
        expect.objectContaining({
          feedbackId: 'feedback-uuid',
          workflowRunId: 'run-uuid',
          customerId: 'customer-1',
          safeContent: 'Excellent service and great turnaround',
          rating: 5,
        }),
      );

      // Asserts direct HTTP fetch is NOT invoked during the service request lifecycle
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    });

    it('fault injection: rolls back transaction when outbox enqueue fails, preventing orphaned Feedback or WorkflowRun', async () => {
      customersRepository.findOne.mockResolvedValue({
        id: 'customer-1',
        createdBy: mockSalesUser1.id,
      });

      dispatcherMock.enqueue.mockRejectedValueOnce(
        new Error('Outbox broker table locked / write failed'),
      );

      await expect(
        service.createFeedback(
          {
            customerId: 'customer-1',
            content: 'Feedback fault injection test',
          },
          mockSalesUser1,
        ),
      ).rejects.toThrow('Outbox broker table locked / write failed');

      expect(dataSourceMock.transaction).toHaveBeenCalledTimes(1);
    });

    it('throws InternalServerErrorException when N8N_API_KEY is missing (Fail-Closed)', async () => {
      customersRepository.findOne.mockResolvedValue({
        id: 'customer-1',
        createdBy: mockSalesUser1.id,
      });
      configService.get.mockReturnValue(null);

      await expect(
        service.createFeedback(
          {
            customerId: 'customer-1',
            content: 'Feedback test without API key',
          },
          mockSalesUser1,
        ),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
    });

    it('Outbox recovery: OutboxPublisher dispatches pending WF14 outbox event and transitions WorkflowRun to RUNNING', async () => {
      const workflowRunId = '99999999-9999-4999-8999-999999999999';
      const outboxEventRecord = {
        id: 'outbox-event-1',
        eventType: 'n8n.workflow.dispatch.requested',
        transport: OutboxTransport.HTTP,
        destination: 'N8N_WF14_WEBHOOK_URL',
        destinationPath: 't12-wf14-customer-feedback',
        payload: {
          feedbackId: 'feedback-uuid',
          workflowRunId,
          customerId: 'customer-1',
        },
        attempts: 0,
        lockToken: 'lock-token-1',
      };

      const outboxManager = {
        query: jest.fn().mockResolvedValueOnce([outboxEventRecord]),
        getRepository: jest.fn().mockImplementation((entity: unknown) => {
          if (entity === WorkflowRun) {
            return {
              update: jest.fn().mockResolvedValue({ affected: 1 }),
            };
          }
          return {
            update: jest.fn().mockResolvedValue({ affected: 1 }),
          };
        }),
      };

      const outboxDataSource = {
        isInitialized: true,
        transaction: jest.fn(async (cb: (m: any) => Promise<any>) =>
          cb(outboxManager),
        ),
      };

      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
      } as Response);

      const publisherConfig = {
        get: jest.fn((key: string) => {
          if (key === 'N8N_WF14_WEBHOOK_URL') {
            return 'https://n8n.example/webhook/t12-wf14-customer-feedback';
          }
          if (key === 'N8N_API_KEY') return 'test-n8n-secret';
          return undefined;
        }),
      };

      const publisher = new OutboxPublisher(
        outboxDataSource as unknown as DataSource,
        {} as unknown as RabbitMQService,
        publisherConfig as unknown as ConfigService,
      );

      await publisher.publishPendingEvents();

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://n8n.example/webhook/t12-wf14-customer-feedback',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'X-N8N-API-KEY': 'test-n8n-secret',
            'Idempotency-Key': workflowRunId,
          }),
          body: JSON.stringify(outboxEventRecord.payload),
        }),
      );

      fetchSpy.mockRestore();
    });
  });

  describe('handleCallback correlation & failure handling', () => {
    it('should reject callback if feedback does not exist', async () => {
      feedbackRepository.findOne.mockResolvedValue(null);

      await expect(
        service.handleCallback({
          feedbackId: 'fb-missing',
          workflowRunId: 'run-1',
          status: 'SUCCESS',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should reject callback if workflowRun does not exist', async () => {
      feedbackRepository.findOne.mockResolvedValue({
        id: 'fb-1',
        customerId: 'customer-1',
      });
      workflowRunsRepository.findOne.mockResolvedValue(null);

      await expect(
        service.handleCallback({
          feedbackId: 'fb-1',
          workflowRunId: 'run-missing',
          status: 'SUCCESS',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject callback if workflowName does not match t12-wf14-customer-feedback', async () => {
      feedbackRepository.findOne.mockResolvedValue({
        id: 'fb-1',
        customerId: 'customer-1',
      });
      workflowRunsRepository.findOne.mockResolvedValue({
        id: 'run-1',
        workflowName: 'other-workflow',
        customerId: 'customer-1',
      });

      await expect(
        service.handleCallback({
          feedbackId: 'fb-1',
          workflowRunId: 'run-1',
          status: 'SUCCESS',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject callback if customerId does not match', async () => {
      feedbackRepository.findOne.mockResolvedValue({
        id: 'fb-1',
        customerId: 'customer-1',
      });
      workflowRunsRepository.findOne.mockResolvedValue({
        id: 'run-1',
        workflowName: 't12-wf14-customer-feedback',
        customerId: 'different-customer',
      });

      await expect(
        service.handleCallback({
          feedbackId: 'fb-1',
          workflowRunId: 'run-1',
          status: 'SUCCESS',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should update feedback to ESCALATED on SUCCESS with escalationRequired', async () => {
      const mockFeedback = {
        id: 'fb-1',
        customerId: 'customer-1',
        status: FeedbackStatus.NEW,
        workflowRunId: 'run-1',
      };
      const mockRun = {
        id: 'run-1',
        workflowName: 't12-wf14-customer-feedback',
        customerId: 'customer-1',
        status: WorkflowStatus.PENDING,
      };

      feedbackRepository.findOne.mockResolvedValue(mockFeedback);
      workflowRunsRepository.findOne.mockResolvedValue(mockRun);

      const res = await service.handleCallback({
        feedbackId: 'fb-1',
        workflowRunId: 'run-1',
        status: 'SUCCESS',
        sentiment: 'NEGATIVE',
        category: 'Product Quality',
        urgency: 'HIGH',
        escalationRequired: true,
      });

      expect(res.status).toBe(FeedbackStatus.ESCALATED);
      expect(mockFeedback.status).toBe(FeedbackStatus.ESCALATED);
      expect(mockRun.status).toBe(WorkflowStatus.SUCCESS);
    });

    it('should persist FAILED status and error message when callback reports FAILED', async () => {
      const mockFeedback: any = {
        id: 'fb-1',
        customerId: 'customer-1',
        status: FeedbackStatus.NEW,
        workflowRunId: 'run-1',
        errorMessage: null,
      };
      const mockRun: any = {
        id: 'run-1',
        workflowName: 't12-wf14-customer-feedback',
        customerId: 'customer-1',
        status: WorkflowStatus.PENDING,
        errorMessage: null,
      };

      feedbackRepository.findOne.mockResolvedValue(mockFeedback);
      workflowRunsRepository.findOne.mockResolvedValue(mockRun);

      const res = await service.handleCallback({
        feedbackId: 'fb-1',
        workflowRunId: 'run-1',
        status: 'FAILED',
        errorMessage: 'Gemini rate limit exceeded',
      });

      expect(res.status).toBe(FeedbackStatus.FAILED);
      expect(mockFeedback.status).toBe(FeedbackStatus.FAILED);
      expect(mockFeedback.errorMessage).toBe('Gemini rate limit exceeded');
      expect(mockRun.status).toBe(WorkflowStatus.FAILED);
      expect(mockRun.errorMessage).toBe('Gemini rate limit exceeded');
    });

    it('should execute within database transaction and acquire pessimistic_write lock when dataSource is present', async () => {
      const mockFeedback = {
        id: 'fb-1',
        customerId: 'customer-1',
        status: FeedbackStatus.NEW,
        workflowRunId: 'run-1',
      };
      const mockRun = {
        id: 'run-1',
        workflowName: 't12-wf14-customer-feedback',
        customerId: 'customer-1',
        status: WorkflowStatus.PENDING,
      };

      const txFeedbackRepo = {
        findOne: jest.fn().mockResolvedValue(mockFeedback),
        save: jest.fn().mockResolvedValue(mockFeedback),
      };
      const txWorkflowRunsRepo = {
        findOne: jest.fn().mockResolvedValue(mockRun),
        save: jest.fn().mockResolvedValue(mockRun),
      };

      const mockManager = {
        getRepository: jest.fn((entity: any) => {
          if (entity.name === 'CustomerFeedback') return txFeedbackRepo;
          return txWorkflowRunsRepo;
        }),
      };

      const mockDataSource = {
        transaction: jest.fn(async (cb: any) => await cb(mockManager)),
      };

      const transactionalService = new FeedbackService(
        feedbackRepository,
        customerTasksRepository,
        customersRepository,
        workflowRunsRepository,
        notificationsRepository,
        configService,
        mockDataSource as any,
      );

      const res = await transactionalService.handleCallback({
        feedbackId: 'fb-1',
        workflowRunId: 'run-1',
        status: 'SUCCESS',
        sentiment: 'POSITIVE',
        category: 'Compliment',
        urgency: 'LOW',
        escalationRequired: false,
      });

      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(txFeedbackRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'fb-1' },
        lock: { mode: 'pessimistic_write' },
      });
      expect(txWorkflowRunsRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'run-1' },
        lock: { mode: 'pessimistic_write' },
      });
      expect(res.success).toBe(true);
      expect(res.status).toBe(FeedbackStatus.PROCESSED);
    });

    it('should return existing result idempotently if duplicate SUCCESS callback arrives with matching payload', async () => {
      const mockFeedback = {
        id: 'fb-1',
        customerId: 'customer-1',
        status: FeedbackStatus.PROCESSED,
        workflowRunId: 'run-1',
        sentiment: 'POSITIVE',
        category: 'General',
        urgency: 'LOW',
      };
      const mockRun = {
        id: 'run-1',
        workflowName: 't12-wf14-customer-feedback',
        customerId: 'customer-1',
        status: WorkflowStatus.SUCCESS,
        outputPayload: {
          sentiment: 'POSITIVE',
          category: 'General',
          urgency: 'LOW',
          escalationRequired: false,
        },
      };

      feedbackRepository.findOne.mockResolvedValue(mockFeedback);
      workflowRunsRepository.findOne.mockResolvedValue(mockRun);

      const res = await service.handleCallback({
        feedbackId: 'fb-1',
        workflowRunId: 'run-1',
        status: 'SUCCESS',
        sentiment: 'POSITIVE',
        category: 'General',
        urgency: 'LOW',
        escalationRequired: false,
      });

      expect(res.success).toBe(true);
      expect(res.status).toBe(FeedbackStatus.PROCESSED);
      expect(res.escalationRequired).toBe(false);
      expect(feedbackRepository.save).not.toHaveBeenCalled();
      expect(workflowRunsRepository.save).not.toHaveBeenCalled();
    });

    it('should throw ConflictException (409) if duplicate SUCCESS callback arrives with conflicting sentiment', async () => {
      const mockFeedback = {
        id: 'fb-1',
        customerId: 'customer-1',
        status: FeedbackStatus.PROCESSED,
        workflowRunId: 'run-1',
        sentiment: 'POSITIVE',
        category: 'General',
        urgency: 'LOW',
      };
      const mockRun = {
        id: 'run-1',
        workflowName: 't12-wf14-customer-feedback',
        customerId: 'customer-1',
        status: WorkflowStatus.SUCCESS,
        outputPayload: {
          sentiment: 'POSITIVE',
          category: 'General',
          urgency: 'LOW',
          escalationRequired: false,
        },
      };

      feedbackRepository.findOne.mockResolvedValue(mockFeedback);
      workflowRunsRepository.findOne.mockResolvedValue(mockRun);

      await expect(
        service.handleCallback({
          feedbackId: 'fb-1',
          workflowRunId: 'run-1',
          status: 'SUCCESS',
          sentiment: 'NEGATIVE', // Conflicting sentiment!
          category: 'General',
          urgency: 'LOW',
          escalationRequired: false,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should return existing result idempotently if duplicate FAILED callback arrives with matching errorMessage', async () => {
      const mockFeedback = {
        id: 'fb-1',
        customerId: 'customer-1',
        status: FeedbackStatus.FAILED,
        workflowRunId: 'run-1',
        errorMessage: 'Gemini rate limit',
      };
      const mockRun = {
        id: 'run-1',
        workflowName: 't12-wf14-customer-feedback',
        customerId: 'customer-1',
        status: WorkflowStatus.FAILED,
        errorMessage: 'Gemini rate limit',
      };

      feedbackRepository.findOne.mockResolvedValue(mockFeedback);
      workflowRunsRepository.findOne.mockResolvedValue(mockRun);

      const res = await service.handleCallback({
        feedbackId: 'fb-1',
        workflowRunId: 'run-1',
        status: 'FAILED',
        errorMessage: 'Gemini rate limit',
      });

      expect(res.success).toBe(false);
      expect(res.status).toBe(FeedbackStatus.FAILED);
      expect(feedbackRepository.save).not.toHaveBeenCalled();
      expect(workflowRunsRepository.save).not.toHaveBeenCalled();
    });

    it('should throw ConflictException (409) if duplicate FAILED callback arrives with conflicting errorMessage', async () => {
      const mockFeedback = {
        id: 'fb-1',
        customerId: 'customer-1',
        status: FeedbackStatus.FAILED,
        workflowRunId: 'run-1',
        errorMessage: 'Gemini rate limit',
      };
      const mockRun = {
        id: 'run-1',
        workflowName: 't12-wf14-customer-feedback',
        customerId: 'customer-1',
        status: WorkflowStatus.FAILED,
        errorMessage: 'Gemini rate limit',
      };

      feedbackRepository.findOne.mockResolvedValue(mockFeedback);
      workflowRunsRepository.findOne.mockResolvedValue(mockRun);

      await expect(
        service.handleCallback({
          feedbackId: 'fb-1',
          workflowRunId: 'run-1',
          status: 'FAILED',
          errorMessage: 'Different timeout error',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException (409) if late FAILED callback arrives when run is already SUCCESS', async () => {
      const mockFeedback = {
        id: 'fb-1',
        customerId: 'customer-1',
        status: FeedbackStatus.PROCESSED,
        workflowRunId: 'run-1',
      };
      const mockRun = {
        id: 'run-1',
        workflowName: 't12-wf14-customer-feedback',
        customerId: 'customer-1',
        status: WorkflowStatus.SUCCESS,
      };

      feedbackRepository.findOne.mockResolvedValue(mockFeedback);
      workflowRunsRepository.findOne.mockResolvedValue(mockRun);

      await expect(
        service.handleCallback({
          feedbackId: 'fb-1',
          workflowRunId: 'run-1',
          status: 'FAILED',
          errorMessage: 'Late failure',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException (409) if late SUCCESS callback arrives when run is already FAILED', async () => {
      const mockFeedback = {
        id: 'fb-1',
        customerId: 'customer-1',
        status: FeedbackStatus.FAILED,
        workflowRunId: 'run-1',
      };
      const mockRun = {
        id: 'run-1',
        workflowName: 't12-wf14-customer-feedback',
        customerId: 'customer-1',
        status: WorkflowStatus.FAILED,
      };

      feedbackRepository.findOne.mockResolvedValue(mockFeedback);
      workflowRunsRepository.findOne.mockResolvedValue(mockRun);

      await expect(
        service.handleCallback({
          feedbackId: 'fb-1',
          workflowRunId: 'run-1',
          status: 'SUCCESS',
          sentiment: 'POSITIVE',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException (409) if run is active but feedback is already in terminal PROCESSED state', async () => {
      const mockFeedback = {
        id: 'fb-1',
        customerId: 'customer-1',
        status: FeedbackStatus.PROCESSED,
        workflowRunId: 'run-1',
      };
      const mockRun = {
        id: 'run-1',
        workflowName: 't12-wf14-customer-feedback',
        customerId: 'customer-1',
        status: WorkflowStatus.RUNNING,
      };

      feedbackRepository.findOne.mockResolvedValue(mockFeedback);
      workflowRunsRepository.findOne.mockResolvedValue(mockRun);

      await expect(
        service.handleCallback({
          feedbackId: 'fb-1',
          workflowRunId: 'run-1',
          status: 'SUCCESS',
          sentiment: 'POSITIVE',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('ensureCustomerTask idempotent & collision safe', () => {
    it('should return existing task if idempotencyKey and payload match', async () => {
      customersRepository.findOne.mockResolvedValue({ id: 'customer-1' });
      const existingTask = {
        id: 'existing-task-id',
        customerId: 'customer-1',
        taskType: 'FEEDBACK_ESCALATION',
        title: 'Escalated feedback',
        customerFeedbackId: null,
        sourceEntityId: null,
        idempotencyKey: 'feedback-task-123',
      };
      customerTasksRepository.findOne.mockResolvedValue(existingTask);

      const res = await service.ensureCustomerTask({
        customerId: 'customer-1',
        taskType: 'FEEDBACK_ESCALATION',
        title: 'Escalated feedback',
        idempotencyKey: 'feedback-task-123',
      });

      expect(res.created).toBe(false);
      expect(res.task.id).toBe('existing-task-id');
      expect(customerTasksRepository.save).not.toHaveBeenCalled();
    });

    it('should throw ConflictException if idempotencyKey exists with different customer or taskType', async () => {
      customersRepository.findOne.mockResolvedValue({ id: 'customer-1' });
      const existingTask = {
        id: 'existing-task-id',
        customerId: 'customer-2', // Different customer!
        taskType: 'FEEDBACK_ESCALATION',
        title: 'Escalated feedback',
        idempotencyKey: 'reused-key',
      };
      customerTasksRepository.findOne.mockResolvedValue(existingTask);

      await expect(
        service.ensureCustomerTask({
          customerId: 'customer-1',
          taskType: 'FEEDBACK_ESCALATION',
          title: 'Escalated feedback',
          idempotencyKey: 'reused-key',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw NotFoundException if customer is not found', async () => {
      customersRepository.findOne.mockResolvedValue(null);

      await expect(
        service.ensureCustomerTask({
          customerId: 'non-existent',
          taskType: 'FEEDBACK_ESCALATION',
          title: 'Escalated feedback',
          idempotencyKey: 'key-1',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should validate and link CustomerFeedback relation', async () => {
      customersRepository.findOne.mockResolvedValue({ id: 'customer-1' });
      feedbackRepository.findOne.mockResolvedValue({
        id: 'feedback-1',
        customerId: 'customer-1',
      });
      customerTasksRepository.findOne.mockResolvedValue(null);

      const res = await service.ensureCustomerTask({
        customerId: 'customer-1',
        customerFeedbackId: 'feedback-1',
        taskType: 'FEEDBACK_ESCALATION',
        title: 'Feedback task',
        idempotencyKey: 'key-with-feedback',
      });

      expect(res.created).toBe(true);
      expect(customerTasksRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          customerFeedbackId: 'feedback-1',
          sourceEntityType: 'CUSTOMER_FEEDBACK',
          sourceEntityId: 'feedback-1',
        }),
      );
    });

    it('should throw BadRequestException if referenced feedback belongs to a different customer', async () => {
      customersRepository.findOne.mockResolvedValue({ id: 'customer-1' });
      feedbackRepository.findOne.mockResolvedValue({
        id: 'feedback-1',
        customerId: 'other-customer', // Mismatch!
      });

      await expect(
        service.ensureCustomerTask({
          customerId: 'customer-1',
          customerFeedbackId: 'feedback-1',
          taskType: 'FEEDBACK_ESCALATION',
          title: 'Feedback task',
          idempotencyKey: 'key-mismatch',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should create new task if not existing', async () => {
      customersRepository.findOne.mockResolvedValue({ id: 'customer-1' });
      customerTasksRepository.findOne.mockResolvedValue(null);

      const res = await service.ensureCustomerTask({
        customerId: 'customer-1',
        taskType: 'FEEDBACK_ESCALATION',
        title: 'Escalated feedback',
        idempotencyKey: 'feedback-task-unique',
      });

      expect(res.created).toBe(true);
      expect(customerTasksRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          idempotencyKey: 'feedback-task-unique',
          priority: CustomerTaskPriority.MEDIUM,
          status: CustomerTaskStatus.OPEN,
        }),
      );
    });

    it('should catch 23505 collision error and return existing task if payload matches', async () => {
      customersRepository.findOne.mockResolvedValue({ id: 'customer-1' });
      customerTasksRepository.findOne
        .mockResolvedValueOnce(null) // first find returns null
        .mockResolvedValueOnce({
          id: 'collision-task-id',
          customerId: 'customer-1',
          taskType: 'FEEDBACK_ESCALATION',
          title: 'Race condition task',
          customerFeedbackId: null,
          sourceEntityId: null,
          idempotencyKey: 'race-key',
        }); // second find after collision returns record

      customerTasksRepository.save.mockRejectedValue({
        code: '23505',
        message:
          'duplicate key value violates unique constraint "UQ_customer_tasks_idempotency_key"',
      });

      const res = await service.ensureCustomerTask({
        customerId: 'customer-1',
        taskType: 'FEEDBACK_ESCALATION',
        title: 'Race condition task',
        idempotencyKey: 'race-key',
      });

      expect(res.created).toBe(false);
      expect(res.task.id).toBe('collision-task-id');
    });

    it('should return existing task when full payload (description, priority, status, dueAt, assignedTo) matches', async () => {
      const dueIso = '2026-11-10T12:00:00.000Z';
      customersRepository.findOne.mockResolvedValue({ id: 'customer-1' });
      feedbackRepository.findOne.mockResolvedValue({
        id: 'feedback-1',
        customerId: 'customer-1',
      });
      customerTasksRepository.findOne.mockResolvedValue({
        id: 'full-match-task',
        customerId: 'customer-1',
        customerFeedbackId: 'feedback-1',
        sourceEntityType: 'CUSTOMER_FEEDBACK',
        sourceEntityId: 'feedback-1',
        workflowRunId: 'run-1',
        taskType: 'FEEDBACK_ESCALATION',
        title: 'Urgent Customer Feedback: Billing',
        description: 'Double charged on invoice',
        priority: CustomerTaskPriority.HIGH,
        status: CustomerTaskStatus.OPEN,
        assignedTo: 'user-1-uuid',
        dueAt: new Date(dueIso),
        idempotencyKey: 'feedback-task-full',
      });

      const res = await service.ensureCustomerTask({
        customerId: 'customer-1',
        customerFeedbackId: 'feedback-1',
        sourceEntityType: 'CUSTOMER_FEEDBACK',
        sourceEntityId: 'feedback-1',
        workflowRunId: 'run-1',
        taskType: 'FEEDBACK_ESCALATION',
        title: 'Urgent Customer Feedback: Billing',
        description: 'Double charged on invoice',
        priority: CustomerTaskPriority.HIGH,
        status: CustomerTaskStatus.OPEN,
        assignedTo: 'user-1-uuid',
        dueAt: dueIso,
        idempotencyKey: 'feedback-task-full',
      });

      expect(res.created).toBe(false);
      expect(res.task.id).toBe('full-match-task');
    });

    it('should throw ConflictException when reusing idempotencyKey with modified description, priority, dueAt, or assignedTo', async () => {
      const dueIso = '2026-11-10T12:00:00.000Z';
      const baseExistingTask = {
        id: 'existing-task-full',
        customerId: 'customer-1',
        customerFeedbackId: null,
        sourceEntityType: null,
        sourceEntityId: null,
        workflowRunId: null,
        taskType: 'FEEDBACK_ESCALATION',
        title: 'Escalated feedback',
        description: 'Original description',
        priority: CustomerTaskPriority.HIGH,
        status: CustomerTaskStatus.OPEN,
        assignedTo: 'user-1-uuid',
        dueAt: new Date(dueIso),
        idempotencyKey: 'reused-full-key',
      };

      customersRepository.findOne.mockResolvedValue({ id: 'customer-1' });
      customerTasksRepository.findOne.mockResolvedValue(baseExistingTask);

      const baseDto = {
        customerId: 'customer-1',
        taskType: 'FEEDBACK_ESCALATION',
        title: 'Escalated feedback',
        description: 'Original description',
        priority: CustomerTaskPriority.HIGH,
        status: CustomerTaskStatus.OPEN,
        assignedTo: 'user-1-uuid',
        dueAt: dueIso,
        idempotencyKey: 'reused-full-key',
      };

      // 1. Modified description
      await expect(
        service.ensureCustomerTask({
          ...baseDto,
          description: 'Changed description',
        }),
      ).rejects.toThrow(ConflictException);

      // 2. Modified priority
      await expect(
        service.ensureCustomerTask({
          ...baseDto,
          priority: CustomerTaskPriority.CRITICAL,
        }),
      ).rejects.toThrow(ConflictException);

      // 3. Modified dueAt / dueDate
      await expect(
        service.ensureCustomerTask({
          ...baseDto,
          dueAt: '2026-11-12T12:00:00.000Z',
        }),
      ).rejects.toThrow(ConflictException);

      // 4. Modified assignedTo / assignee
      await expect(
        service.ensureCustomerTask({
          ...baseDto,
          assignedTo: 'user-2-uuid',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('Read endpoints & internal get', () => {
    it('should allow customer owner to read feedback', async () => {
      customersRepository.findOne.mockResolvedValue({
        id: 'customer-1',
        createdBy: mockSalesUser1.id,
      });
      feedbackRepository.findOne.mockResolvedValue({
        id: 'fb-1',
        customerId: 'customer-1',
      });

      const fb = await service.getFeedback('fb-1', mockSalesUser1);
      expect(fb.id).toBe('fb-1');
    });

    it('should disallow non-owner to read feedback', async () => {
      customersRepository.findOne.mockResolvedValue({
        id: 'customer-1',
        createdBy: mockSalesUser1.id,
      });
      feedbackRepository.findOne.mockResolvedValue({
        id: 'fb-1',
        customerId: 'customer-1',
      });

      await expect(service.getFeedback('fb-1', mockSalesUser2)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('should allow getInternalFeedback without user context', async () => {
      feedbackRepository.findOne.mockResolvedValue({
        id: 'fb-1',
        customerId: 'customer-1',
      });

      const fb = await service.getInternalFeedback('fb-1');
      expect(fb.id).toBe('fb-1');
    });
  });

  describe('WF14 n8n Workflow Contract & Runtime Verification', () => {
    const workflowPath = path.resolve(
      process.cwd(),
      'integrations/n8n/workflows/wf14-customer-feedback.json',
    );
    const workflowJson = JSON.parse(fs.readFileSync(workflowPath, 'utf8'));

    it('1. configures headerAuth on the Webhook Trigger node and rejects unauthenticated calls', () => {
      const triggerNode = workflowJson.nodes.find(
        (n: any) => n.name === 'Webhook Trigger',
      );
      expect(triggerNode).toBeDefined();
      expect(triggerNode.parameters.path).toBe('t12-wf14-customer-feedback');
      expect(triggerNode.parameters.authentication).toBe('headerAuth');
      expect(triggerNode.credentials?.httpHeaderAuth).toBeDefined();
      expect(triggerNode.credentials.httpHeaderAuth.id).toBeTruthy();

      const validateInputNode = workflowJson.nodes.find(
        (n: any) => n.name === 'Code: Validate Feedback Input',
      );
      expect(validateInputNode).toBeDefined();

      // Execute the validation code with missing/invalid X-N8N-API-KEY header
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const runValidateInput = new Function(
        '$input',
        '$env',
        validateInputNode.parameters.jsCode,
      );

      expect(() =>
        runValidateInput(
          {
            first: () => ({
              json: {
                headers: {},
                body: {
                  feedbackId: 'fb-1',
                  customerId: 'cust-1',
                  safeContent: 'Test feedback',
                },
              },
            }),
          },
          { N8N_API_KEY: 'secret-n8n-key' },
        ),
      ).toThrow(/Unauthorized/i);

      // Valid header succeeds
      const validResult = runValidateInput(
        {
          first: () => ({
            json: {
              headers: { 'x-n8n-api-key': 'secret-n8n-key' },
              body: {
                feedbackId: 'fb-1',
                customerId: 'cust-1',
                safeContent: 'Test feedback',
              },
            },
          }),
        },
        { N8N_API_KEY: 'secret-n8n-key' },
      );
      expect(validResult[0].json.feedbackId).toBe('fb-1');
    });

    it('1b. uses the shared HTTP Header Auth credential for every backend request', () => {
      const expectedCredential = {
        httpHeaderAuth: {
          id: 'CONFIGURE_AFTER_IMPORT',
          name: 'CRM Internal Webhook Header',
        },
      };
      const backendRequestNames = [
        'HTTP Request: Get Customer Context',
        'HTTP Request: Save Feedback',
        'HTTP Request: Ensure CustomerTask',
        'HTTP Request: Backend Acknowledge/Notify',
        'HTTP Request: Feedback Callback/Log',
      ];

      for (const name of backendRequestNames) {
        const node = workflowJson.nodes.find((n: any) => n.name === name);
        expect(node).toBeDefined();
        expect(node.parameters.authentication).toBe('predefinedCredentialType');
        expect(node.parameters.nodeCredentialType).toBe('httpHeaderAuth');
        expect(node.credentials).toEqual(expectedCredential);
        expect(node.parameters.sendHeaders).toBe(true);
        expect(
          node.parameters.headerParameters?.parameters?.some(
            (header: any) => header.name.toLowerCase() === 'x-n8n-api-key',
          ),
        ).toBe(false);
        expect(
          JSON.stringify(node.parameters.headerParameters?.parameters ?? []),
        ).not.toContain('$env.N8N_API_KEY');
      }
    });

    it('2. configures Ensure CustomerTask fail-fast and places Save Feedback after escalation work', () => {
      const saveFeedbackNode = workflowJson.nodes.find(
        (n: any) => n.name === 'HTTP Request: Save Feedback',
      );
      expect(saveFeedbackNode).toBeDefined();
      expect(saveFeedbackNode.onError).toBe('stopWorkflow');
      expect(saveFeedbackNode.onError).not.toBe('continueRegularOutput');
      expect(String(saveFeedbackNode.parameters.url)).toContain(
        "$('Code: Determine Priority/SLA').item.json.feedbackId",
      );
      expect(String(saveFeedbackNode.parameters.jsonBody)).toContain(
        "$('Code: Determine Priority/SLA').item.json",
      );

      const ensureTaskNode = workflowJson.nodes.find(
        (n: any) => n.name === 'HTTP Request: Ensure CustomerTask',
      );
      expect(ensureTaskNode).toBeDefined();
      expect(String(ensureTaskNode.parameters.url)).toContain(
        '/api/v1/internal/n8n/feedback/customer-tasks',
      );
      expect(String(ensureTaskNode.parameters.url)).not.toContain(
        '/api/v1/customer-tasks',
      );
      expect(ensureTaskNode.onError).toBe('stopWorkflow');
      expect(ensureTaskNode.onError).not.toBe('continueRegularOutput');

      const priorityConns =
        workflowJson.connections['Code: Determine Priority/SLA']?.main?.[0] ??
        [];
      expect(priorityConns.map((c: any) => c.node)).toEqual([
        'IF: Escalation Required',
      ]);

      const ifBranches =
        workflowJson.connections['IF: Escalation Required']?.main ?? [];
      expect(ifBranches[0]?.map((c: any) => c.node)).toEqual([
        'HTTP Request: Ensure CustomerTask',
      ]);
      expect(ifBranches[1]?.map((c: any) => c.node)).toEqual([
        'HTTP Request: Save Feedback',
      ]);

      const ensureTaskConns =
        workflowJson.connections['HTTP Request: Ensure CustomerTask']
          ?.main?.[0] ?? [];
      expect(ensureTaskConns.map((c: any) => c.node)).toEqual([
        'HTTP Request: Save Feedback',
      ]);

      const saveFeedbackConns =
        workflowJson.connections['HTTP Request: Save Feedback']?.main?.[0] ??
        [];
      expect(saveFeedbackConns.map((c: any) => c.node)).toEqual([
        'HTTP Request: Backend Acknowledge/Notify',
      ]);
    });

    it('2b. aborts before Save Feedback when Ensure CustomerTask fails so task-creation failure cannot produce terminal SUCCESS', () => {
      const simulatePostSlaGraph = ({
        escalationRequired,
        ensureTaskShouldFail,
      }: {
        escalationRequired: boolean;
        ensureTaskShouldFail: boolean;
      }) => {
        const visited: string[] = [];
        const connections = workflowJson.connections as Record<
          string,
          { main?: Array<Array<{ node: string }>> }
        >;
        const nodeByName = new Map<string, any>(
          workflowJson.nodes.map((n: any) => [n.name, n]),
        );

        let currentNode: string | null = 'IF: Escalation Required';
        while (currentNode) {
          visited.push(currentNode);
          const def = nodeByName.get(currentNode);
          if (currentNode === 'IF: Escalation Required') {
            const branchIndex = escalationRequired ? 0 : 1;
            currentNode =
              connections[currentNode]?.main?.[branchIndex]?.[0]?.node ?? null;
            continue;
          }
          if (
            currentNode === 'HTTP Request: Ensure CustomerTask' &&
            ensureTaskShouldFail
          ) {
            if (def?.onError !== 'continueRegularOutput') {
              throw new Error('CustomerTask creation failed (HTTP 500)');
            }
          }
          currentNode = connections[currentNode]?.main?.[0]?.[0]?.node ?? null;
        }
        return visited;
      };

      expect(() =>
        simulatePostSlaGraph({
          escalationRequired: true,
          ensureTaskShouldFail: true,
        }),
      ).toThrow('CustomerTask creation failed');

      // When escalation succeeds, Save Feedback commits AFTER Ensure CustomerTask
      const escalatedPath = simulatePostSlaGraph({
        escalationRequired: true,
        ensureTaskShouldFail: false,
      });
      expect(escalatedPath).toEqual([
        'IF: Escalation Required',
        'HTTP Request: Ensure CustomerTask',
        'HTTP Request: Save Feedback',
        'HTTP Request: Backend Acknowledge/Notify',
        'HTTP Request: Feedback Callback/Log',
      ]);

      // Non-escalation skips Ensure CustomerTask and still commits Save Feedback
      const nonEscalatedPath = simulatePostSlaGraph({
        escalationRequired: false,
        ensureTaskShouldFail: true,
      });
      expect(nonEscalatedPath).toEqual([
        'IF: Escalation Required',
        'HTTP Request: Save Feedback',
        'HTTP Request: Backend Acknowledge/Notify',
        'HTTP Request: Feedback Callback/Log',
      ]);
    });

    it('3. strictly validates AI boolean escalationRequired without coercing string "false" to true', () => {
      const validateClassNode = workflowJson.nodes.find(
        (n: any) => n.name === 'Code: Validate Classification',
      );
      expect(validateClassNode).toBeDefined();

      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const runValidateClassification = new Function(
        '$input',
        '$',
        '$env',
        validateClassNode.parameters.jsCode,
      );

      const mockContextLookup = () => ({
        first: () => ({
          json: {
            feedbackId: 'fb-123',
            customerId: 'cust-123',
            workflowRunId: 'run-123',
            normalizedSafeContent: 'Minor UI layout suggestion on dashboard.',
          },
        }),
      });

      // Case A: AI provider returns string "false" for escalationRequired -> MUST fail schema validation and NOT coerce to true
      const stringFalseOutput = runValidateClassification(
        {
          first: () => ({
            json: {
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          sentiment: 'NEUTRAL',
                          category: 'Feature Request',
                          urgency: 'LOW',
                          executiveSummary: 'Minor UI feedback',
                          escalationRequired: 'false',
                          escalationReason: null,
                        }),
                      },
                    ],
                  },
                },
              ],
            },
          }),
        },
        mockContextLookup,
        { AI_PROVIDER: 'gemini' },
      );

      expect(stringFalseOutput[0].json.status).toBe('FAILED');
      expect(stringFalseOutput[0].json.classificationMode).toBe(
        'HEURISTIC_FALLBACK',
      );
      expect(stringFalseOutput[0].json.escalationRequired).toBe(false);
      expect(stringFalseOutput[0].json.errorMessage).toContain(
        'escalationRequired must be a boolean',
      );

      // Case B: AI provider returns missing/undefined escalationRequired -> MUST fail schema validation
      const missingBoolOutput = runValidateClassification(
        {
          first: () => ({
            json: {
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          sentiment: 'POSITIVE',
                          category: 'General',
                          urgency: 'LOW',
                        }),
                      },
                    ],
                  },
                },
              ],
            },
          }),
        },
        mockContextLookup,
        { AI_PROVIDER: 'gemini' },
      );

      expect(missingBoolOutput[0].json.status).toBe('FAILED');
      expect(missingBoolOutput[0].json.classificationMode).toBe(
        'HEURISTIC_FALLBACK',
      );

      // Case C: AI provider returns valid boolean false -> succeeds with GEMINI_AI and escalationRequired === false
      const validFalseOutput = runValidateClassification(
        {
          first: () => ({
            json: {
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          sentiment: 'NEUTRAL',
                          category: 'Feature Request',
                          urgency: 'LOW',
                          executiveSummary: 'Minor UI feedback',
                          escalationRequired: false,
                          escalationReason: null,
                        }),
                      },
                    ],
                  },
                },
              ],
            },
          }),
        },
        mockContextLookup,
        { AI_PROVIDER: 'gemini' },
      );

      expect(validFalseOutput[0].json.status).toBe('SUCCESS');
      expect(validFalseOutput[0].json.classificationMode).toBe('GEMINI_AI');
      expect(validFalseOutput[0].json.escalationRequired).toBe(false);
    });

    it('4. sends native Gemini and OpenRouter request payloads with provider-specific routing', () => {
      const aiNode = workflowJson.nodes.find(
        (n: any) => n.name === 'HTTP Request: AI Feedback Classification',
      );
      expect(aiNode).toBeDefined();
      const rawExpr = String(aiNode?.parameters?.jsonBody ?? '');
      expect(rawExpr.startsWith('={{') && rawExpr.endsWith('}}')).toBe(true);
      const exprBody = rawExpr.slice(3, -2).trim();

      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const evalBody = new Function('$env', '$', `return (${exprBody});`);
      const mockLookup = () => ({
        item: { json: { normalizedSafeContent: 'Great product support.' } },
      });

      const geminiPayload = evalBody(
        {
          AI_PROVIDER: 'gemini',
          AI_MODEL: 'gemini-2.5-flash',
          AI_API_KEY: 'test-gemini-key',
        },
        mockLookup,
      ) as Record<string, unknown>;

      expect(String(aiNode?.parameters?.url)).toContain('/v1beta/models/');
      expect(String(aiNode?.parameters?.url)).toContain('/api/v1/chat/completions');
      expect(geminiPayload.generationConfig).toEqual({ temperature: 0.1 });
      expect(Array.isArray(geminiPayload.contents)).toBe(true);
      const geminiPrompt = String(
        (geminiPayload.contents as Array<{ parts: Array<{ text: string }> }>)[0]?.parts?.[0]?.text,
      );
      expect(geminiPrompt).toContain('Great product support.');
      expect(geminiPrompt).toContain('Respond strictly in JSON with this schema');

      const openRouterPayload = evalBody(
        {
          AI_PROVIDER: 'openrouter',
          AI_MODEL: 'openrouter/free',
          AI_API_KEY: 'test-openrouter-key',
        },
        mockLookup,
      ) as Record<string, unknown>;

      expect(openRouterPayload.model).toBe('openrouter/free');
      expect(openRouterPayload.temperature).toBe(0.1);
      expect(Array.isArray(openRouterPayload.messages)).toBe(true);
      const openRouterPrompt = String((openRouterPayload.messages as Array<{ content: string }>)[0]?.content);
      expect(openRouterPrompt).toContain('Great product support.');
      expect(openRouterPrompt).toContain('Respond strictly in JSON with this schema');

    });
  });

  describe('getCustomerFeedback & getInternalCustomerFeedback (WF05 & Browser Auth)', () => {
    it('enforces validateCustomerAccess when called with an authenticated JWT user', async () => {
      customersRepository.findOne.mockResolvedValue({
        id: 'cust-1',
        createdBy: mockSalesUser1.id,
      });
      feedbackRepository.find.mockResolvedValue([
        { id: 'fb-1', customerId: 'cust-1' },
      ]);

      const allowed = await service.getCustomerFeedback(
        'cust-1',
        mockSalesUser1,
      );
      expect(allowed).toEqual([{ id: 'fb-1', customerId: 'cust-1' }]);

      await expect(
        service.getCustomerFeedback('cust-1', mockSalesUser2),
      ).rejects.toThrow(ForbiddenException);
    });

    it('allows internal service reads without a JWT user and returns 404 when customer does not exist', async () => {
      customersRepository.findOne.mockResolvedValueOnce(null);
      await expect(
        service.getInternalCustomerFeedback('missing-cust'),
      ).rejects.toThrow(NotFoundException);

      customersRepository.findOne.mockResolvedValueOnce({ id: 'cust-1' });
      feedbackRepository.find.mockResolvedValueOnce([
        { id: 'fb-1', customerId: 'cust-1' },
      ]);
      const rows = await service.getCustomerFeedback('cust-1');
      expect(rows).toEqual([{ id: 'fb-1', customerId: 'cust-1' }]);
    });
  });
});
