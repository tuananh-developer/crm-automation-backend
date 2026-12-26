import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CONFIDENCE_THRESHOLD,
  DEFAULT_ENRICHMENT_PROVIDER,
  LeadIntelligenceService,
} from './lead-intelligence.service.js';
import { EnrichmentCallbackDto } from './dto/enrichment-callback.dto.js';
import { LEAD_ENRICHMENT_QUEUE } from '../../infrastructure/rabbitmq/rabbitmq.constants.js';
import { LeadStatus } from '../leads/enums/lead.enum.js';
import {
  EnrichmentStatus,
  QualificationStatus,
  ScoreLabel,
} from './enums/lead-intelligence.enum.js';
import { WorkflowStatus } from '../workflow/enums/workflow.enum.js';
import { ReviewStatus } from '../review/enums/review.enum.js';
import type { DataSource, Repository } from 'typeorm';
import type { LeadQualification } from './entities/lead-qualification.entity.js';
import type { LeadEnrichment } from './entities/lead-enrichment.entity.js';
import type { LeadScore } from './entities/lead-score.entity.js';
import type { Interaction } from '../leads/entities/interaction.entity.js';
import type { Lead } from '../leads/entities/lead.entity.js';
import type { WorkflowRun } from '../workflow/entities/workflow-run.entity.js';
import type { ReviewTask } from '../review/entities/review-task.entity.js';
import type { Notification } from '../notifications/entities/notification.entity.js';
import type { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service.js';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import { UserRole, UserStatus } from '../users/enums/user.enum.js';

describe('LeadIntelligenceService', () => {
  let service: LeadIntelligenceService;
  let qualificationsRepo: jest.Mocked<Partial<Repository<LeadQualification>>>;
  let enrichmentsRepo: jest.Mocked<Partial<Repository<LeadEnrichment>>>;
  let scoresRepo: jest.Mocked<Partial<Repository<LeadScore>>>;
  let interactionsRepo: jest.Mocked<Partial<Repository<Interaction>>>;
  let leadsRepo: jest.Mocked<Partial<Repository<Lead>>>;
  let workflowRunsRepo: jest.Mocked<Partial<Repository<WorkflowRun>>>;
  let reviewTasksRepo: jest.Mocked<Partial<Repository<ReviewTask>>>;
  let notificationsRepo: jest.Mocked<Partial<Repository<Notification>>>;
  let rabbitmqService: jest.Mocked<Partial<RabbitMQService>>;
  const actor: AuthenticatedUser = {
    id: 'user-owner-123',
    name: 'Sales Rep',
    email: 'sales@example.test',
    role: UserRole.SALES,
    status: UserStatus.ACTIVE,
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockLead: Lead = {
    id: 'lead-123',
    firstName: 'Alice',
    lastName: 'Smith',
    email: 'alice@example.com',
    phone: null,
    companyName: 'Tech Innovations',
    companyWebsite: null,
    jobTitle: 'CTO',
    companySize: 100,
    industry: 'Software',
    status: LeadStatus.NEW,
    sourceId: 'source-123',
    ownerId: 'user-owner-123',
    convertedCustomerId: null,
    convertedBy: null,
    convertedAt: null,
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockWorkflowRun: WorkflowRun = {
    id: 'wf-run-123',
    workflowName: 'lead-qualification',
    n8nExecutionId: null,
    leadId: 'lead-123',
    customerId: null,
    triggeredByUserId: null,
    status: WorkflowStatus.PENDING,
    inputPayload: {},
    outputPayload: null,
    errorMessage: null,
    startedAt: new Date(),
    finishedAt: null,
    createdAt: new Date(),
    idempotencyKey: null,
  };

  const mockQualification: LeadQualification = {
    id: 'qual-123',
    leadId: 'lead-123',
    workflowRunId: 'wf-run-123',
    status: QualificationStatus.QUALIFIED,
    intent: 'Looking for CRM automation',
    confidence: 0.95,
    reason: 'Clear B2B intent and high budget match',
    modelProvider: 'openai',
    modelName: 'gpt-4o',
    modelVersion: '2024-08-06',
    inputSnapshot: {},
    outputSnapshot: {},
    createdAt: new Date(),
  };

  const mockScore: LeadScore = {
    id: 'score-123',
    leadId: 'lead-123',
    workflowRunId: 'wf-run-123',
    score: 85,
    label: ScoreLabel.HOT,
    reason: 'High buying intent and strong company fit',
    scoringFeatures: { intent: 90, fit: 80 },
    modelProvider: 'openai',
    modelName: 'gpt-4o',
    modelVersion: '2024-08-06',
    inputSnapshot: {},
    outputSnapshot: {},
    createdAt: new Date(),
  };

  const mockEnrichment: LeadEnrichment = {
    id: 'enrich-123',
    leadId: 'lead-123',
    workflowRunId: 'wf-run-123',
    provider: 'mock',
    status: EnrichmentStatus.SUCCESS,
    companyName: 'Acme Corp',
    companyWebsite: 'https://acme.com',
    companyIndustry: 'Technology',
    companySize: 200,
    contactJobTitle: 'VP of Sales',
    contactLinkedinUrl: null,
    rawResponse: {},
    errorMessage: null,
    enrichedAt: new Date(),
    externalRequestId: 'ext-123',
    createdAt: new Date(),
  };

  const mockInteraction: Interaction = {
    id: 'interaction-123',
    leadId: 'lead-123',
    type: 'CALL',
    channel: 'PHONE',
    subject: 'Intro call',
    content: 'Discussed requirements',
    metadata: null,
    occurredAt: new Date(),
    createdBy: null,
    createdAt: new Date(),
  };

  beforeEach(() => {
    qualificationsRepo = {
      create: jest.fn(),
      save: jest.fn(),
      find: jest.fn(),
      findOne: jest.fn(),
    };

    leadsRepo = {
      findOne: jest.fn(),
      save: jest.fn(),
    };

    workflowRunsRepo = {
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn().mockImplementation((options) =>
        Promise.resolve({
          ...mockWorkflowRun,
          id: options?.where?.id ?? mockWorkflowRun.id,
          leadId: options?.where?.leadId ?? mockWorkflowRun.leadId,
          workflowName:
            options?.where?.workflowName ?? mockWorkflowRun.workflowName,
        }),
      ),
    };

    reviewTasksRepo = {
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn().mockResolvedValue(null),
    };

    notificationsRepo = {
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn(),
    };

    rabbitmqService = {
      publishLeadQualificationRequested: jest.fn().mockResolvedValue({
        eventId: 'event-123',
        eventType: 'lead.qualification.requested',
        version: 1,
        occurredAt: new Date().toISOString(),
        data: { leadId: 'lead-123', workflowRunId: 'wf-run-123' },
      }),
      publishLeadScoringRequested: jest.fn().mockResolvedValue({
        eventId: 'event-456',
        eventType: 'lead.scoring.requested',
        version: 1,
        occurredAt: new Date().toISOString(),
        data: { leadId: 'lead-123', workflowRunId: 'wf-run-123' },
      }),
      publishLeadEnrichmentRequested: jest.fn().mockResolvedValue({
        eventId: 'event-789',
        eventType: 'lead.enrichment.requested',
        version: 1,
        occurredAt: new Date().toISOString(),
        data: {
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          provider: 'mock',
        },
      }),
    };

    scoresRepo = {
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn(),
    };

    interactionsRepo = { find: jest.fn().mockResolvedValue([mockInteraction]) };

    enrichmentsRepo = {
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn(),
    };

    service = new LeadIntelligenceService(
      qualificationsRepo as Repository<LeadQualification>,
      leadsRepo as Repository<Lead>,
      workflowRunsRepo as Repository<WorkflowRun>,
      reviewTasksRepo as Repository<ReviewTask>,
      notificationsRepo as Repository<Notification>,
      rabbitmqService as RabbitMQService,
      scoresRepo as Repository<LeadScore>,
      interactionsRepo as Repository<Interaction>,
      enrichmentsRepo as Repository<LeadEnrichment>,
    );
  });

  describe('Mock enrichment production access', () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const originalMockEnabled = process.env.MOCK_ENRICHMENT_ENABLED;

    afterEach(() => {
      if (originalNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = originalNodeEnv;
      }

      if (originalMockEnabled === undefined) {
        delete process.env.MOCK_ENRICHMENT_ENABLED;
      } else {
        process.env.MOCK_ENRICHMENT_ENABLED = originalMockEnabled;
      }
    });

    it('allows synthetic mock enrichment in production when explicitly enabled', () => {
      process.env.NODE_ENV = 'production';
      process.env.MOCK_ENRICHMENT_ENABLED = 'true';

      const result = service.mockEnrichment({
        domain: 'acme.com',
        provider: 'mock',
      });

      expect(result.provider).toBe('mock');
      expect(result.company.name).toBe('Acme Solutions');
      expect(result.rawResponse.source).toBe('mock-enrichment-v1');
    });

    it('rejects synthetic mock enrichment in production when disabled', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.MOCK_ENRICHMENT_ENABLED;

      expect(() =>
        service.mockEnrichment({ domain: 'acme.com', provider: 'mock' }),
      ).toThrow(ForbiddenException);
    });

    it('rejects synthetic mock enrichment in production when the flag is false', () => {
      process.env.NODE_ENV = 'production';
      process.env.MOCK_ENRICHMENT_ENABLED = 'false';

      expect(() =>
        service.mockEnrichment({ domain: 'acme.com', provider: 'mock' }),
      ).toThrow(ForbiddenException);
    });
  });

  describe('WF01 internal n8n context endpoints', () => {
    it('returns only the projected Lead fields for an active qualification run', async () => {
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue(
        mockWorkflowRun,
      );
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);

      const result = await service.getLeadContextForN8n(
        'lead-123',
        'wf-run-123',
      );

      expect(workflowRunsRepo.findOne).toHaveBeenCalledWith({
        where: {
          id: 'wf-run-123',
          leadId: 'lead-123',
          workflowName: 'lead-qualification',
        },
      });
      expect(leadsRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'lead-123' },
        select: {
          id: true,
          companyName: true,
          companyWebsite: true,
          jobTitle: true,
          companySize: true,
          industry: true,
          status: true,
          createdAt: true,
        },
      });
      expect(result.data).toEqual(
        expect.objectContaining({
          id: 'lead-123',
          companyName: 'Tech Innovations',
        }),
      );
      for (const field of [
        'firstName',
        'lastName',
        'email',
        'phone',
        'notes',
        'ownerId',
      ]) {
        expect(result.data).not.toHaveProperty(field);
      }
    });

    it('rejects a context read for a terminal workflow run', async () => {
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        status: WorkflowStatus.SUCCESS,
      });

      await expect(
        service.getLeadContextForN8n('lead-123', 'wf-run-123'),
      ).rejects.toThrow(ConflictException);
      expect(leadsRepo.findOne).not.toHaveBeenCalled();
    });

    it('returns bounded recent interactions for an active qualification run', async () => {
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue(
        mockWorkflowRun,
      );
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
      (interactionsRepo.find as jest.Mock).mockResolvedValue([mockInteraction]);

      const result = await service.getLeadInteractionContextForN8n(
        'lead-123',
        'wf-run-123',
        20,
      );

      expect(interactionsRepo.find).toHaveBeenCalledWith({
        where: { leadId: 'lead-123' },
        select: {
          id: true,
          type: true,
          channel: true,
          occurredAt: true,
        },
        order: { occurredAt: 'DESC' },
        take: 20,
      });
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toEqual({
        id: mockInteraction.id,
        type: mockInteraction.type,
        channel: mockInteraction.channel,
        occurredAt: mockInteraction.occurredAt,
      });
      expect(result.items[0]).not.toHaveProperty('subject');
      expect(result.items[0]).not.toHaveProperty('content');
    });

    it('rejects interaction limits outside 1..100', async () => {
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue(
        mockWorkflowRun,
      );

      await expect(
        service.getLeadInteractionContextForN8n('lead-123', 'wf-run-123', 101),
      ).rejects.toThrow(BadRequestException);
      expect(interactionsRepo.find).not.toHaveBeenCalled();
    });

    it('returns an existing notification without creating another one', async () => {
      const existingNotification: Notification = {
        id: 'notification-123',
        userId: 'user-owner-123',
        type: 'REVIEW_REQUIRED',
        title: 'Review Required',
        content: 'Please review this Lead',
        severity: 'INFO',
        leadId: 'lead-123',
        customerId: null,
        reviewTaskId: 'review-123',
        isRead: false,
        readAt: null,
        createdAt: new Date(),
        idempotencyKey: null,
      };
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        status: WorkflowStatus.SUCCESS,
      });
      (qualificationsRepo.findOne as jest.Mock).mockResolvedValue(
        mockQualification,
      );
      (reviewTasksRepo.findOne as jest.Mock).mockResolvedValue({
        id: 'review-123',
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: ReviewStatus.PENDING,
      });
      (notificationsRepo.findOne as jest.Mock).mockResolvedValue(
        existingNotification,
      );

      const result = await service.ensureQualificationReviewerNotification(
        {
          eventId: 'event-123',
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          reviewTaskId: 'review-123',
          qualificationId: 'qual-123',
        },
        'wf-run-123',
      );

      expect(result.notificationFound).toBe(true);
      expect(result.notification?.id).toBe('notification-123');
      expect(notificationsRepo.create).not.toHaveBeenCalled();
      expect(notificationsRepo.save).not.toHaveBeenCalled();
    });

    it('rejects a notification receipt without the workflow-run idempotency key', async () => {
      await expect(
        service.ensureQualificationReviewerNotification(
          {
            eventId: 'event-123',
            leadId: 'lead-123',
            workflowRunId: 'wf-run-123',
            reviewTaskId: 'review-123',
          },
          undefined,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(workflowRunsRepo.findOne).not.toHaveBeenCalled();
    });
  });

  describe('getQualificationByWorkflowRun', () => {
    it('returns only the qualification associated with the requested lead and workflow run for the Lead owner', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
      (qualificationsRepo.findOne as jest.Mock).mockResolvedValue(
        mockQualification,
      );

      const result = await service.getQualificationByWorkflowRun(
        'lead-123',
        'wf-run-123',
        actor,
      );

      expect(leadsRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'lead-123' },
      });
      expect(reviewTasksRepo.findOne).not.toHaveBeenCalled();
      expect(qualificationsRepo.findOne).toHaveBeenCalledWith({
        where: { leadId: 'lead-123', workflowRunId: 'wf-run-123' },
        relations: { workflowRun: true },
      });
      expect(result?.workflowRunId).toBe('wf-run-123');
    });

    it('allows a Sales reviewer assigned to the exact review task to read its qualification', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockLead,
        ownerId: 'different-owner',
      });
      (reviewTasksRepo.findOne as jest.Mock).mockResolvedValue({
        id: 'review-task-123',
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        assignedTo: actor.id,
      });
      (qualificationsRepo.findOne as jest.Mock).mockResolvedValue(
        mockQualification,
      );

      const result = await service.getQualificationByWorkflowRun(
        'lead-123',
        'wf-run-123',
        actor,
      );

      expect(reviewTasksRepo.findOne).toHaveBeenCalledWith({
        where: {
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          assignedTo: actor.id,
        },
      });
      expect(qualificationsRepo.findOne).toHaveBeenCalledWith({
        where: { leadId: 'lead-123', workflowRunId: 'wf-run-123' },
        relations: { workflowRun: true },
      });
      expect(result?.workflowRunId).toBe('wf-run-123');
    });

    it('hides the qualification from a Sales user who neither owns the Lead nor is assigned to its review task', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockLead,
        ownerId: 'different-owner',
      });
      (reviewTasksRepo.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.getQualificationByWorkflowRun(
          'lead-123',
          'wf-run-123',
          { ...actor, id: 'unrelated-sales-user' },
        ),
      ).rejects.toThrow(NotFoundException);

      expect(qualificationsRepo.findOne).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when the Lead does not exist', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.getQualificationByWorkflowRun(
          'missing-lead',
          'wf-run-123',
          actor,
        ),
      ).rejects.toThrow(NotFoundException);

      expect(reviewTasksRepo.findOne).not.toHaveBeenCalled();
      expect(qualificationsRepo.findOne).not.toHaveBeenCalled();
    });
  });

  describe('triggerQualification', () => {
    it('should throw NotFoundException if lead does not exist', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.triggerQualification('invalid-id', undefined, actor),
      ).rejects.toThrow(NotFoundException);
    });

    it('should hide a Lead from a Sales actor who does not own it', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);

      await expect(
        service.triggerQualification('lead-123', undefined, {
          ...actor,
          id: 'another-user',
        }),
      ).rejects.toThrow(NotFoundException);
      expect(workflowRunsRepo.create).not.toHaveBeenCalled();
    });

    it('should hide an unassigned Lead from Sales users', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockLead,
        ownerId: null,
      });

      await expect(
        service.triggerQualification('lead-123', undefined, actor),
      ).rejects.toThrow(NotFoundException);
      expect(workflowRunsRepo.create).not.toHaveBeenCalled();
      expect(workflowRunsRepo.save).not.toHaveBeenCalled();
    });

    it('should set status to QUALIFYING, create WorkflowRun, and publish event', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({ ...mockLead });
      (leadsRepo.save as jest.Mock).mockImplementation((l) =>
        Promise.resolve(l),
      );
      (workflowRunsRepo.create as jest.Mock).mockReturnValue(mockWorkflowRun);
      (workflowRunsRepo.save as jest.Mock).mockResolvedValue(mockWorkflowRun);

      const result = await service.triggerQualification(
        'lead-123',
        undefined,
        actor,
      );

      expect(result.leadId).toBe('lead-123');
      expect(result.workflowRunId).toBe('wf-run-123');
      expect(leadsRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: LeadStatus.QUALIFYING }),
      );
      expect(workflowRunsRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowName: 'lead-qualification',
          leadId: 'lead-123',
          status: WorkflowStatus.PENDING,
        }),
      );
      expect(
        rabbitmqService.publishLeadQualificationRequested,
      ).toHaveBeenCalledWith({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
      });
    });
  });

  describe('handleQualificationCallback', () => {
    it('should throw NotFoundException if lead does not exist', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.handleQualificationCallback({
          leadId: 'invalid-id',
          workflowRunId: 'wf-run-123',
          status: QualificationStatus.QUALIFIED,
          confidence: 0.9,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should reject a callback whose WorkflowRun belongs to another Lead', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        leadId: 'another-lead',
      });

      await expect(
        service.handleQualificationCallback({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: QualificationStatus.QUALIFIED,
          confidence: 0.95,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(qualificationsRepo.save).not.toHaveBeenCalled();
    });

    it('should return a completed qualification callback idempotently', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockLead,
        status: LeadStatus.QUALIFIED,
      });
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        status: WorkflowStatus.SUCCESS,
      });
      (qualificationsRepo.findOne as jest.Mock).mockResolvedValue(
        mockQualification,
      );
      (reviewTasksRepo.findOne as jest.Mock).mockResolvedValue(null);

      const result = await service.handleQualificationCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: QualificationStatus.QUALIFIED,
        confidence: 0.95,
      });

      expect(result.qualification).toBe(mockQualification);
      expect(result.leadStatus).toBe(LeadStatus.QUALIFIED);
      expect(qualificationsRepo.save).not.toHaveBeenCalled();
      expect(leadsRepo.save).not.toHaveBeenCalled();
    });

    it('should automatically accept high confidence qualification and update lead status to QUALIFIED', async () => {
      const currentLead = { ...mockLead, status: LeadStatus.QUALIFYING };
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(currentLead);
      (qualificationsRepo.create as jest.Mock).mockReturnValue(
        mockQualification,
      );
      (qualificationsRepo.save as jest.Mock).mockResolvedValue(
        mockQualification,
      );
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
      });
      (workflowRunsRepo.save as jest.Mock).mockImplementation((w) =>
        Promise.resolve(w),
      );
      (leadsRepo.save as jest.Mock).mockImplementation((l) =>
        Promise.resolve(l),
      );

      const result = await service.handleQualificationCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: QualificationStatus.QUALIFIED,
        confidence: 0.95,
        reason: 'Strong intent',
      });

      expect(result.reviewRequired).toBe(false);
      expect(result.leadStatus).toBe(LeadStatus.QUALIFIED);
      expect(reviewTasksRepo.create).not.toHaveBeenCalled();
      expect(notificationsRepo.create).not.toHaveBeenCalled();
      expect(leadsRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: LeadStatus.QUALIFIED }),
      );
    });

    it('forces review when no Interaction existed at the workflow start', async () => {
      const currentLead = { ...mockLead, status: LeadStatus.QUALIFYING };
      const forcedReview = { ...mockQualification, status: QualificationStatus.NEEDS_REVIEW, confidence: 0.95, reason: 'No recorded Lead interactions existed when this qualification run started.' };
      (interactionsRepo.find as jest.Mock).mockResolvedValue([]);
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(currentLead);
      (qualificationsRepo.create as jest.Mock).mockReturnValue(forcedReview);
      (qualificationsRepo.save as jest.Mock).mockResolvedValue(forcedReview);
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({ ...mockWorkflowRun });
      (workflowRunsRepo.save as jest.Mock).mockImplementation((run) => Promise.resolve(run));
      (leadsRepo.save as jest.Mock).mockImplementation((lead) => Promise.resolve(lead));
      const task = { id: 'review-no-interaction', leadId: 'lead-123', workflowRunId: 'wf-run-123', assignedTo: 'user-owner-123', status: ReviewStatus.PENDING, reason: forcedReview.reason };
      (reviewTasksRepo.create as jest.Mock).mockReturnValue(task);
      (reviewTasksRepo.save as jest.Mock).mockResolvedValue(task);
      (notificationsRepo.create as jest.Mock).mockReturnValue({ id: 'notif-no-interaction' });
      (notificationsRepo.save as jest.Mock).mockResolvedValue({ id: 'notif-no-interaction' });
      const result = await service.handleQualificationCallback({ leadId: 'lead-123', workflowRunId: 'wf-run-123', status: QualificationStatus.QUALIFIED, confidence: 0.95, reason: 'Strong profile fit' });
      expect(qualificationsRepo.create).toHaveBeenCalledWith(expect.objectContaining({ status: QualificationStatus.NEEDS_REVIEW, reason: expect.stringContaining('No recorded Lead interactions') }));
      expect(result).toMatchObject({ reviewRequired: true, leadStatus: LeadStatus.QUALIFYING, reviewTaskId: task.id });
      expect(reviewTasksRepo.create).toHaveBeenCalledWith(expect.objectContaining({ reason: expect.stringContaining('No recorded Lead interactions') }));
    });

    it('should automatically accept DISQUALIFIED with high confidence and update status to LOST', async () => {
      const currentLead = { ...mockLead, status: LeadStatus.QUALIFYING };
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(currentLead);
      (qualificationsRepo.create as jest.Mock).mockReturnValue({
        ...mockQualification,
        status: QualificationStatus.DISQUALIFIED,
      });
      (qualificationsRepo.save as jest.Mock).mockResolvedValue({
        ...mockQualification,
        status: QualificationStatus.DISQUALIFIED,
      });
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
      });
      (workflowRunsRepo.save as jest.Mock).mockImplementation((w) =>
        Promise.resolve(w),
      );
      (leadsRepo.save as jest.Mock).mockImplementation((l) =>
        Promise.resolve(l),
      );

      const result = await service.handleQualificationCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: QualificationStatus.DISQUALIFIED,
        confidence: 0.88,
      });

      expect(result.reviewRequired).toBe(false);
      expect(result.leadStatus).toBe(LeadStatus.LOST);
    });

    it('should trigger human review and create ReviewTask and Notification when confidence < 0.80', async () => {
      const currentLead = { ...mockLead, status: LeadStatus.QUALIFYING };
      const lowConfidenceQual = {
        ...mockQualification,
        confidence: 0.65,
        status: QualificationStatus.QUALIFIED,
      };

      (leadsRepo.findOne as jest.Mock).mockResolvedValue(currentLead);
      (qualificationsRepo.create as jest.Mock).mockReturnValue(
        lowConfidenceQual,
      );
      (qualificationsRepo.save as jest.Mock).mockResolvedValue(
        lowConfidenceQual,
      );
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
      });
      (workflowRunsRepo.save as jest.Mock).mockImplementation((w) =>
        Promise.resolve(w),
      );
      (leadsRepo.save as jest.Mock).mockImplementation((l) =>
        Promise.resolve(l),
      );

      const mockReviewTask: ReviewTask = {
        id: 'review-task-123',
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        assignedTo: 'user-owner-123',
        status: ReviewStatus.PENDING,
        reason: 'Low confidence',
        decision: null,
        reviewComment: null,
        createdAt: new Date(),
        startedAt: null,
        resolvedAt: null,
      };

      (reviewTasksRepo.create as jest.Mock).mockReturnValue(mockReviewTask);
      (reviewTasksRepo.save as jest.Mock).mockResolvedValue(mockReviewTask);
      (notificationsRepo.create as jest.Mock).mockReturnValue({
        id: 'notif-123',
      });
      (notificationsRepo.save as jest.Mock).mockResolvedValue({
        id: 'notif-123',
      });

      const result = await service.handleQualificationCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: QualificationStatus.QUALIFIED,
        confidence: 0.65,
        reason: 'Ambiguous job title and budget not specified',
      });

      expect(result.reviewRequired).toBe(true);
      expect(result.reviewTaskId).toBe('review-task-123');
      expect(reviewTasksRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          leadId: 'lead-123',
          assignedTo: 'user-owner-123',
          status: ReviewStatus.PENDING,
        }),
      );
      expect(notificationsRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-owner-123',
          type: 'REVIEW_REQUIRED',
          leadId: 'lead-123',
          reviewTaskId: 'review-task-123',
        }),
      );
    });

    it('should trigger human review and create ReviewTask when confidence is exactly equal to threshold (0.80)', async () => {
      const currentLead = { ...mockLead, status: LeadStatus.QUALIFYING };
      const boundaryQual = {
        ...mockQualification,
        confidence: 0.8,
        status: QualificationStatus.QUALIFIED,
      };

      (leadsRepo.findOne as jest.Mock).mockResolvedValue(currentLead);
      (qualificationsRepo.create as jest.Mock).mockReturnValue(boundaryQual);
      (qualificationsRepo.save as jest.Mock).mockResolvedValue(boundaryQual);
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
      });
      (workflowRunsRepo.save as jest.Mock).mockImplementation((w) =>
        Promise.resolve(w),
      );
      (leadsRepo.save as jest.Mock).mockImplementation((l) =>
        Promise.resolve(l),
      );

      const mockReviewTask: ReviewTask = {
        id: 'review-task-boundary-80',
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        assignedTo: 'user-owner-123',
        status: ReviewStatus.PENDING,
        reason: 'Confidence 0.80',
        decision: null,
        reviewComment: null,
        createdAt: new Date(),
        startedAt: null,
        resolvedAt: null,
      };

      (reviewTasksRepo.create as jest.Mock).mockReturnValue(mockReviewTask);
      (reviewTasksRepo.save as jest.Mock).mockResolvedValue(mockReviewTask);
      (notificationsRepo.create as jest.Mock).mockReturnValue({
        id: 'notif-boundary',
      });
      (notificationsRepo.save as jest.Mock).mockResolvedValue({
        id: 'notif-boundary',
      });

      const result = await service.handleQualificationCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: QualificationStatus.QUALIFIED,
        confidence: 0.8,
      });

      expect(result.reviewRequired).toBe(true);
      expect(result.reviewTaskId).toBe('review-task-boundary-80');
      expect(reviewTasksRepo.create).toHaveBeenCalled();
    });

    it('should automatically accept qualification and update lead status to QUALIFIED when confidence is 0.8001 (strictly above threshold 0.80)', async () => {
      const currentLead = { ...mockLead, status: LeadStatus.QUALIFYING };
      const aboveBoundaryQual = {
        ...mockQualification,
        confidence: 0.8001,
        status: QualificationStatus.QUALIFIED,
      };

      (leadsRepo.findOne as jest.Mock).mockResolvedValue(currentLead);
      (qualificationsRepo.create as jest.Mock).mockReturnValue(
        aboveBoundaryQual,
      );
      (qualificationsRepo.save as jest.Mock).mockResolvedValue(
        aboveBoundaryQual,
      );
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
      });
      (workflowRunsRepo.save as jest.Mock).mockImplementation((w) =>
        Promise.resolve(w),
      );
      (leadsRepo.save as jest.Mock).mockImplementation((l) =>
        Promise.resolve(l),
      );

      const result = await service.handleQualificationCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: QualificationStatus.QUALIFIED,
        confidence: 0.8001,
      });

      expect(result.reviewRequired).toBe(false);
      expect(result.reviewTaskId).toBeUndefined();
      expect(result.leadStatus).toBe(LeadStatus.QUALIFIED);
      expect(reviewTasksRepo.create).not.toHaveBeenCalled();
      expect(notificationsRepo.create).not.toHaveBeenCalled();
      expect(leadsRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: LeadStatus.QUALIFIED }),
      );
    });

    it('should reuse existing pending ReviewTask on duplicate callback retry (Idempotency)', async () => {
      const currentLead = { ...mockLead, status: LeadStatus.QUALIFYING };
      const lowConfidenceQual = {
        ...mockQualification,
        confidence: 0.6,
        status: QualificationStatus.NEEDS_REVIEW,
      };

      (leadsRepo.findOne as jest.Mock).mockResolvedValue(currentLead);
      (qualificationsRepo.create as jest.Mock).mockReturnValue(
        lowConfidenceQual,
      );
      (qualificationsRepo.save as jest.Mock).mockResolvedValue(
        lowConfidenceQual,
      );
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
      });
      (workflowRunsRepo.save as jest.Mock).mockImplementation((w) =>
        Promise.resolve(w),
      );
      (leadsRepo.save as jest.Mock).mockImplementation((l) =>
        Promise.resolve(l),
      );

      const existingTask: ReviewTask = {
        id: 'existing-task-999',
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        assignedTo: 'user-owner-123',
        status: ReviewStatus.PENDING,
        reason: 'Existing low confidence reason',
        decision: null,
        reviewComment: null,
        createdAt: new Date(),
        startedAt: null,
        resolvedAt: null,
      };

      // Mock that a pending review task already exists
      (reviewTasksRepo.findOne as jest.Mock).mockResolvedValue(existingTask);

      const result = await service.handleQualificationCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: QualificationStatus.NEEDS_REVIEW,
        confidence: 0.6,
      });

      expect(result.reviewRequired).toBe(true);
      expect(result.reviewTaskId).toBe('existing-task-999');
      // Must NOT create a new task or send duplicate notification
      expect(reviewTasksRepo.create).not.toHaveBeenCalled();
      expect(notificationsRepo.create).not.toHaveBeenCalled();
    });

    it('locks the Lead and does not reuse a pending task from another workflow run', async () => {
      const pendingTaskFromAnotherRun: ReviewTask = {
        id: 'pending-task-for-another-run',
        leadId: 'lead-123',
        workflowRunId: 'another-workflow-run',
        assignedTo: 'user-owner-123',
        status: ReviewStatus.PENDING,
        reason: 'Existing pending review from another run',
        decision: null,
        reviewComment: null,
        createdAt: new Date(),
        startedAt: null,
        resolvedAt: null,
      };
      const taskForCurrentRun: ReviewTask = {
        id: 'pending-task-for-current-run',
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        assignedTo: 'user-owner-123',
        status: ReviewStatus.PENDING,
        reason: 'Current qualification needs human review',
        decision: null,
        reviewComment: null,
        createdAt: new Date(),
        startedAt: null,
        resolvedAt: null,
      };

      (leadsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockLead,
        status: LeadStatus.QUALIFYING,
      });
      (qualificationsRepo.create as jest.Mock).mockReturnValue(
        mockQualification,
      );
      (qualificationsRepo.save as jest.Mock).mockResolvedValue(
        mockQualification,
      );
      (workflowRunsRepo.save as jest.Mock).mockImplementation((run) =>
        Promise.resolve(run),
      );
      (reviewTasksRepo.findOne as jest.Mock).mockImplementation((options) =>
        Promise.resolve(
          options?.where?.workflowRunId ===
            pendingTaskFromAnotherRun.workflowRunId
            ? pendingTaskFromAnotherRun
            : null,
        ),
      );
      (reviewTasksRepo.create as jest.Mock).mockReturnValue(taskForCurrentRun);
      (reviewTasksRepo.save as jest.Mock).mockResolvedValue(taskForCurrentRun);
      (notificationsRepo.create as jest.Mock).mockReturnValue({});
      (notificationsRepo.save as jest.Mock).mockResolvedValue({});
      (leadsRepo.save as jest.Mock).mockImplementation((lead) =>
        Promise.resolve(lead),
      );

      const repositories: Record<string, unknown> = {
        Lead: leadsRepo,
        LeadQualification: qualificationsRepo,
        WorkflowRun: workflowRunsRepo,
        ReviewTask: reviewTasksRepo,
        Notification: notificationsRepo,
      };
      const manager = {
        getRepository: jest.fn(
          (entity: { name: string }) => repositories[entity.name],
        ),
      };
      const transactionalDataSource = {
        transaction: jest.fn(
          (callback: (value: typeof manager) => Promise<unknown>) =>
            callback(manager),
        ),
      };
      const transactionalService = new LeadIntelligenceService(
        qualificationsRepo as Repository<LeadQualification>,
        leadsRepo as Repository<Lead>,
        workflowRunsRepo as Repository<WorkflowRun>,
        reviewTasksRepo as Repository<ReviewTask>,
        notificationsRepo as Repository<Notification>,
        rabbitmqService as RabbitMQService,
        scoresRepo as Repository<LeadScore>,
        interactionsRepo as Repository<Interaction>,
        enrichmentsRepo as Repository<LeadEnrichment>,
        transactionalDataSource as unknown as DataSource,
      );

      const result = await transactionalService.handleQualificationCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: QualificationStatus.NEEDS_REVIEW,
        confidence: 0.6,
      });

      expect(leadsRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'lead-123' },
        lock: { mode: 'pessimistic_write' },
      });
      expect(reviewTasksRepo.findOne).toHaveBeenCalledWith({
        where: {
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: ReviewStatus.PENDING,
        },
      });
      expect(reviewTasksRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: ReviewStatus.PENDING,
        }),
      );
      expect(reviewTasksRepo.save).toHaveBeenCalledWith(taskForCurrentRun);
      expect(result.reviewTaskId).toBe(taskForCurrentRun.id);
    });
  });

  describe('triggerScoring', () => {
    it('should throw NotFoundException if lead does not exist', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.triggerScoring('invalid-lead', undefined, actor),
      ).rejects.toThrow(NotFoundException);
    });

    it('should hide an unassigned Lead from Sales users', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockLead,
        ownerId: null,
      });

      await expect(
        service.triggerScoring('lead-123', undefined, actor),
      ).rejects.toThrow(NotFoundException);
      expect(workflowRunsRepo.create).not.toHaveBeenCalled();
      expect(scoresRepo.create).not.toHaveBeenCalled();
    });

    it('should aggregate context, create WorkflowRun, and publish event', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
      (qualificationsRepo.findOne as jest.Mock).mockResolvedValue(
        mockQualification,
      );
      (enrichmentsRepo.findOne as jest.Mock).mockResolvedValue(null);
      (interactionsRepo.find as jest.Mock).mockResolvedValue([mockInteraction]);
      (workflowRunsRepo.create as jest.Mock).mockReturnValue(mockWorkflowRun);
      (workflowRunsRepo.save as jest.Mock).mockResolvedValue(mockWorkflowRun);

      const result = await service.triggerScoring('lead-123', undefined, actor);

      expect(workflowRunsRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowName: 'lead-scoring',
          leadId: 'lead-123',
          status: WorkflowStatus.PENDING,
        }),
      );
      expect(rabbitmqService.publishLeadScoringRequested).toHaveBeenCalledWith(
        expect.objectContaining({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
        }),
      );
      expect(result).toEqual({
        message: 'Lead scoring workflow triggered successfully',
        workflowRunId: 'wf-run-123',
        leadId: 'lead-123',
      });
    });
  });

  describe('handleScoringCallback', () => {
    it('should throw NotFoundException if lead does not exist', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.handleScoringCallback({
          leadId: 'invalid-lead',
          workflowRunId: 'wf-run-123',
          status: 'SUCCESS',
          score: 80,
          label: ScoreLabel.HOT,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException if workflowRun does not exist', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.handleScoringCallback({
          leadId: 'lead-123',
          workflowRunId: 'unknown-run',
          status: 'SUCCESS',
          score: 80,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should reject a scoring callback for a different WorkflowRun or wrong workflowName/leadId', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'different-workflow',
        leadId: 'lead-123',
      });

      await expect(
        service.handleScoringCallback({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: 'SUCCESS',
          score: 80,
        }),
      ).rejects.toThrow(NotFoundException);

      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-scoring',
        leadId: 'another-lead',
      });

      await expect(
        service.handleScoringCallback({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: 'SUCCESS',
          score: 90,
          label: ScoreLabel.HOT,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(scoresRepo.save).not.toHaveBeenCalled();
    });

    it('should return existing score idempotently if workflowRun is already finished', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-scoring',
        leadId: 'lead-123',
        status: WorkflowStatus.SUCCESS,
      });
      (scoresRepo.findOne as jest.Mock).mockResolvedValue(mockScore);

      const result = await service.handleScoringCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: 'SUCCESS',
        score: 85,
        label: ScoreLabel.HOT,
      });

      expect(result.score).toEqual(mockScore);
      expect(result.workflowRunUpdated).toBe(false);
      expect(scoresRepo.save).not.toHaveBeenCalled();
    });

    it('should throw ConflictException (409) on duplicate callback with conflicting score', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-scoring',
        leadId: 'lead-123',
        status: WorkflowStatus.SUCCESS,
      });
      (scoresRepo.findOne as jest.Mock).mockResolvedValue(mockScore);

      await expect(
        service.handleScoringCallback({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: 'SUCCESS',
          score: 50,
          label: ScoreLabel.WARM,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException (409) on duplicate FAILED callback with conflicting errorMessage', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-scoring',
        leadId: 'lead-123',
        status: WorkflowStatus.FAILED,
        errorMessage: 'Original error message',
      });
      (scoresRepo.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.handleScoringCallback({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: 'FAILED',
          errorMessage: 'Conflicting new error',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException (409) on late callback attempting transition from terminal state (e.g. FAILED after SUCCESS)', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-scoring',
        leadId: 'lead-123',
        status: WorkflowStatus.SUCCESS,
      });
      (scoresRepo.findOne as jest.Mock).mockResolvedValue(mockScore);

      await expect(
        service.handleScoringCallback({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: 'FAILED',
          errorMessage: 'Late failure',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException (409) when workflowRun is not active', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-scoring',
        leadId: 'lead-123',
        status: WorkflowStatus.CANCELLED,
      });

      await expect(
        service.handleScoringCallback({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: 'SUCCESS',
          score: 85,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should update WorkflowRun to FAILED and not create score when status is FAILED', async () => {
      const runningWorkflowRun = {
        ...mockWorkflowRun,
        workflowName: 'lead-scoring',
        leadId: 'lead-123',
        status: WorkflowStatus.PENDING,
      };
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue(
        runningWorkflowRun,
      );
      (scoresRepo.findOne as jest.Mock).mockResolvedValue(null);
      (workflowRunsRepo.save as jest.Mock).mockResolvedValue(
        runningWorkflowRun,
      );

      const result = await service.handleScoringCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: 'FAILED',
        errorMessage: 'AI model service unavailable',
      });

      expect(workflowRunsRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          status: WorkflowStatus.FAILED,
          errorMessage: 'AI model service unavailable',
        }),
      );
      expect(scoresRepo.create).not.toHaveBeenCalled();
      expect(result.score).toBeNull();
      expect(result.workflowRunUpdated).toBe(true);
    });

    it('should insert LeadScore and update WorkflowRun to SUCCESS when status is SUCCESS', async () => {
      const runningWorkflowRun = {
        ...mockWorkflowRun,
        workflowName: 'lead-scoring',
        leadId: 'lead-123',
        status: WorkflowStatus.PENDING,
      };
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue(
        runningWorkflowRun,
      );
      (scoresRepo.findOne as jest.Mock).mockResolvedValue(null);
      (scoresRepo.create as jest.Mock).mockReturnValue(mockScore);
      (scoresRepo.save as jest.Mock).mockResolvedValue(mockScore);
      (workflowRunsRepo.save as jest.Mock).mockResolvedValue({
        ...runningWorkflowRun,
        status: WorkflowStatus.SUCCESS,
      });

      const result = await service.handleScoringCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: 'SUCCESS',
        score: 85,
        label: ScoreLabel.HOT,
        reason: 'High buying intent and strong company fit',
        scoringFeatures: { intent: 90, fit: 80 },
        modelInfo: {
          provider: 'openai',
          model: 'gpt-4o',
          version: '2024-08-06',
        },
        inputOutputSnapshot: {
          input: { leadId: 'lead-123' },
          output: { score: 85 },
        },
      });

      expect(scoresRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          score: 85,
          label: ScoreLabel.HOT,
          reason: 'High buying intent and strong company fit',
          modelProvider: 'openai',
          modelName: 'gpt-4o',
          modelVersion: '2024-08-06',
          scoringFeatures: { intent: 90, fit: 80 },
          inputSnapshot: { leadId: 'lead-123' },
          outputSnapshot: { score: 85 },
        }),
      );
      expect(scoresRepo.save).toHaveBeenCalled();
      expect(workflowRunsRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          status: WorkflowStatus.SUCCESS,
        }),
      );
      expect(result.score).toEqual(mockScore);
      expect(result.workflowRunUpdated).toBe(true);
    });

    it('should execute inside database transaction if dataSource is present', async () => {
      const mockSavedScore = { ...mockScore };
      const mockScoreRepo = {
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockReturnValue(mockSavedScore),
        save: jest.fn().mockResolvedValue(mockSavedScore),
      };
      const mockLeadRepo = {
        findOne: jest.fn().mockResolvedValue(mockLead),
        save: jest.fn().mockResolvedValue(mockLead),
      };
      const mockWfRepo = {
        findOne: jest.fn().mockImplementation((options: any) =>
          Promise.resolve({
            ...mockWorkflowRun,
            id: options?.where?.id ?? mockWorkflowRun.id,
            leadId: options?.where?.leadId ?? mockWorkflowRun.leadId,
            workflowName: options?.where?.workflowName ?? 'lead-scoring',
            status: WorkflowStatus.PENDING,
          }),
        ),
        save: jest.fn().mockResolvedValue({
          ...mockWorkflowRun,
          workflowName: 'lead-scoring',
          leadId: 'lead-123',
          status: WorkflowStatus.SUCCESS,
        }),
      };

      const mockDataSource = {
        transaction: jest
          .fn()
          .mockImplementation(
            (
              cb: (manager: {
                getRepository: (entity: unknown) => unknown;
              }) => Promise<unknown>,
            ) => {
              return cb({
                getRepository: jest.fn().mockImplementation((entity) => {
                  if (
                    entity &&
                    (entity as { name?: string }).name === 'LeadScore'
                  ) {
                    return mockScoreRepo;
                  }
                  if (entity && (entity as { name?: string }).name === 'Lead') {
                    return mockLeadRepo;
                  }
                  return mockWfRepo;
                }),
              });
            },
          ),
      };

      const transactionalService = new LeadIntelligenceService(
        qualificationsRepo as Repository<LeadQualification>,
        leadsRepo as Repository<Lead>,
        workflowRunsRepo as Repository<WorkflowRun>,
        reviewTasksRepo as Repository<ReviewTask>,
        notificationsRepo as Repository<Notification>,
        rabbitmqService as RabbitMQService,
        scoresRepo as Repository<LeadScore>,
        interactionsRepo as Repository<Interaction>,
        enrichmentsRepo as Repository<LeadEnrichment>,
        mockDataSource as unknown as DataSource,
      );

      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-scoring',
        leadId: 'lead-123',
        status: WorkflowStatus.PENDING,
      });
      (scoresRepo.findOne as jest.Mock).mockResolvedValue(null);

      const result = await transactionalService.handleScoringCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: 'SUCCESS',
        score: 85,
        label: ScoreLabel.HOT,
      });

      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockWfRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
      );
      expect(result.score).toBeDefined();
    });
  });

  describe('getScoresByLead & getLatestScore', () => {
    beforeEach(() => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
    });

    it('should return all scores for a lead ordered by createdAt DESC', async () => {
      (scoresRepo.find as jest.Mock).mockResolvedValue([mockScore]);

      const scores = await service.getScoresByLead('lead-123', actor);
      expect(scores).toEqual([mockScore]);
      expect(scoresRepo.find).toHaveBeenCalledWith({
        where: { leadId: 'lead-123' },
        order: { createdAt: 'DESC' },
        relations: { workflowRun: true },
      });
    });

    it('should return latest score for a lead', async () => {
      (scoresRepo.findOne as jest.Mock).mockResolvedValue(mockScore);

      const latest = await service.getLatestScore('lead-123', actor);
      expect(latest).toEqual(mockScore);
      expect(scoresRepo.findOne).toHaveBeenCalledWith({
        where: { leadId: 'lead-123' },
        order: { createdAt: 'DESC' },
        relations: { workflowRun: true },
      });
    });

    it('should hide score history for a Lead owned by another Sales user', async () => {
      await expect(
        service.getScoresByLead('lead-123', { ...actor, id: 'other-user' }),
      ).rejects.toThrow(NotFoundException);
      expect(scoresRepo.find).not.toHaveBeenCalled();
    });
  });

  describe('triggerEnrichment', () => {
    it('should throw NotFoundException if lead does not exist', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.triggerEnrichment('invalid-id', undefined, actor),
      ).rejects.toThrow(NotFoundException);
    });

    it('should hide an unassigned Lead from Sales users', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockLead,
        ownerId: null,
      });

      await expect(
        service.triggerEnrichment('lead-123', undefined, actor),
      ).rejects.toThrow(NotFoundException);
      expect(workflowRunsRepo.create).not.toHaveBeenCalled();
      expect(enrichmentsRepo.create).not.toHaveBeenCalled();
    });

    it('should create WorkflowRun, create pending LeadEnrichment, and publish event with default provider', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({ ...mockLead });
      (workflowRunsRepo.create as jest.Mock).mockReturnValue({
        ...mockWorkflowRun,
        id: 'wf-run-enrich-1',
        workflowName: 'lead-enrichment',
      });
      (workflowRunsRepo.save as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        id: 'wf-run-enrich-1',
        workflowName: 'lead-enrichment',
      });
      (enrichmentsRepo.create as jest.Mock).mockReturnValue({
        ...mockEnrichment,
        id: 'enrich-1',
        workflowRunId: 'wf-run-enrich-1',
      });
      (enrichmentsRepo.save as jest.Mock).mockResolvedValue({
        ...mockEnrichment,
        id: 'enrich-1',
        workflowRunId: 'wf-run-enrich-1',
      });

      const result = await service.triggerEnrichment(
        'lead-123',
        undefined,
        actor,
      );

      expect(result.leadId).toBe('lead-123');
      expect(result.workflowRunId).toBe('wf-run-enrich-1');
      expect(result.enrichmentId).toBe('enrich-1');
      expect(workflowRunsRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowName: 'lead-enrichment',
          leadId: 'lead-123',
          status: WorkflowStatus.PENDING,
          inputPayload: expect.objectContaining({
            leadId: 'lead-123',
            provider: DEFAULT_ENRICHMENT_PROVIDER,
            email: 'alice@example.com',
          }),
        }),
      );
      expect(enrichmentsRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-enrich-1',
          provider: DEFAULT_ENRICHMENT_PROVIDER,
          status: EnrichmentStatus.PENDING,
        }),
      );
      expect(
        rabbitmqService.publishLeadEnrichmentRequested,
      ).toHaveBeenCalledWith({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-enrich-1',
        provider: DEFAULT_ENRICHMENT_PROVIDER,
        email: 'alice@example.com',
        companyName: 'Tech Innovations',
        companyWebsite: undefined,
        domain: 'example.com',
        website: undefined,
      });
    });

    it('should derive run attribution from the authenticated actor, not the DTO', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({ ...mockLead });
      (workflowRunsRepo.create as jest.Mock).mockReturnValue({
        ...mockWorkflowRun,
        id: 'wf-run-enrich-custom',
      });
      (workflowRunsRepo.save as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        id: 'wf-run-enrich-custom',
      });
      (enrichmentsRepo.create as jest.Mock).mockReturnValue({
        ...mockEnrichment,
        id: 'enrich-custom',
        provider: 'clearbit',
      });
      (enrichmentsRepo.save as jest.Mock).mockResolvedValue({
        ...mockEnrichment,
        id: 'enrich-custom',
        provider: 'clearbit',
      });

      const result = await service.triggerEnrichment(
        'lead-123',
        { provider: 'clearbit' },
        actor,
      );

      expect(result.workflowRunId).toBe('wf-run-enrich-custom');
      expect(workflowRunsRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          triggeredByUserId: actor.id,
        }),
      );
      expect(enrichmentsRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'clearbit',
        }),
      );
    });
  });

  describe('handleEnrichmentCallback', () => {
    it('should throw NotFoundException if lead does not exist', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.handleEnrichmentCallback({
          leadId: 'invalid-lead-id',
          workflowRunId: 'wf-run-123',
          status: EnrichmentStatus.SUCCESS,
          provider: 'mock',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should reject callback when workflowRunId is missing and never fall back to latest pending enrichment', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({ ...mockLead });

      await expect(
        service.handleEnrichmentCallback({
          leadId: 'lead-123',
          workflowRunId: '',
          status: EnrichmentStatus.SUCCESS,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(enrichmentsRepo.findOne).not.toHaveBeenCalled();
      expect(enrichmentsRepo.save).not.toHaveBeenCalled();

      const dtoWithoutRunId = plainToInstance(EnrichmentCallbackDto, {
        leadId: '11111111-1111-4111-8111-111111111111',
        status: EnrichmentStatus.SUCCESS,
      });
      const validationErrors = await validate(dtoWithoutRunId);
      expect(
        validationErrors.some((err) => err.property === 'workflowRunId'),
      ).toBe(true);
    });

    it('should throw NotFoundException if workflowRun does not exist', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({ ...mockLead });
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.handleEnrichmentCallback({
          leadId: 'lead-123',
          workflowRunId: 'unknown-wf-run',
          status: EnrichmentStatus.SUCCESS,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should reject an enrichment callback for the wrong workflow type or mismatched leadId', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({ ...mockLead });
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-scoring',
        leadId: 'lead-123',
      });

      await expect(
        service.handleEnrichmentCallback({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: EnrichmentStatus.SUCCESS,
        }),
      ).rejects.toThrow(NotFoundException);

      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-enrichment',
        leadId: 'different-lead-999',
      });

      await expect(
        service.handleEnrichmentCallback({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: EnrichmentStatus.SUCCESS,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(enrichmentsRepo.save).not.toHaveBeenCalled();
    });

    it('should update LeadEnrichment to SUCCESS, update WorkflowRun to SUCCESS, and update lead profile fields', async () => {
      const currentLead = { ...mockLead, companyWebsite: null };
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(currentLead);
      (leadsRepo.save as jest.Mock).mockImplementation((l) =>
        Promise.resolve(l),
      );

      const pendingEnrichment = { ...mockEnrichment };
      (enrichmentsRepo.findOne as jest.Mock).mockResolvedValue(
        pendingEnrichment,
      );
      (enrichmentsRepo.save as jest.Mock).mockImplementation((e) =>
        Promise.resolve(e),
      );

      const pendingWfRun = {
        ...mockWorkflowRun,
        workflowName: 'lead-enrichment',
      };
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue(pendingWfRun);
      (workflowRunsRepo.save as jest.Mock).mockImplementation((w) =>
        Promise.resolve(w),
      );

      const callbackDto = {
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: EnrichmentStatus.SUCCESS,
        provider: 'mock',
        externalRequestId: 'ext-req-789',
        companyName: 'Tech Innovations Global',
        companyWebsite: 'https://techinnovations.io',
        companyIndustry: 'Cloud Computing',
        companySize: 250,
        contactJobTitle: 'Chief Technology Officer',
        contactLinkedinUrl: 'https://linkedin.com/in/alicesmith',
        rawResponse: { source: 'mock-test', valid: true },
      };

      const result = await service.handleEnrichmentCallback(callbackDto);

      expect(result.workflowRunUpdated).toBe(true);
      expect(result.enrichment.status).toBe(EnrichmentStatus.SUCCESS);
      expect(result.enrichment.companyName).toBe('Tech Innovations Global');
      expect(result.enrichment.companyWebsite).toBe(
        'https://techinnovations.io',
      );
      expect(result.enrichment.companyIndustry).toBe('Cloud Computing');
      expect(result.enrichment.companySize).toBe(250);

      expect(leadsRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          companyName: 'Tech Innovations Global',
          companyWebsite: 'https://techinnovations.io',
          industry: 'Cloud Computing',
          companySize: 250,
          jobTitle: 'Chief Technology Officer',
        }),
      );

      expect(workflowRunsRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          status: WorkflowStatus.SUCCESS,
          errorMessage: null,
        }),
      );
    });

    it('should update LeadEnrichment and WorkflowRun to FAILED and record error message on failure', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({ ...mockLead });
      const pendingEnrichment = { ...mockEnrichment };
      (enrichmentsRepo.findOne as jest.Mock).mockResolvedValue(
        pendingEnrichment,
      );
      (enrichmentsRepo.save as jest.Mock).mockImplementation((e) =>
        Promise.resolve(e),
      );

      const pendingWfRun = {
        ...mockWorkflowRun,
        workflowName: 'lead-enrichment',
      };
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue(pendingWfRun);
      (workflowRunsRepo.save as jest.Mock).mockImplementation((w) =>
        Promise.resolve(w),
      );

      const result = await service.handleEnrichmentCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: EnrichmentStatus.FAILED,
        provider: 'clearbit',
        errorMessage: 'Domain not found or API rate limited',
      });

      expect(result.workflowRunUpdated).toBe(true);
      expect(result.enrichment.status).toBe(EnrichmentStatus.FAILED);
      expect(result.enrichment.errorMessage).toBe(
        'Domain not found or API rate limited',
      );
      expect(workflowRunsRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          status: WorkflowStatus.FAILED,
          errorMessage: 'Domain not found or API rate limited',
        }),
      );
    });

    it('should handle PARTIAL enrichment status and still save data to Lead and LeadEnrichment', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({ ...mockLead });
      (enrichmentsRepo.findOne as jest.Mock).mockResolvedValue(null);
      (enrichmentsRepo.create as jest.Mock).mockReturnValue({
        ...mockEnrichment,
      });
      (enrichmentsRepo.save as jest.Mock).mockImplementation((e) =>
        Promise.resolve(e),
      );
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-enrichment',
        leadId: 'lead-123',
        status: WorkflowStatus.PENDING,
      });
      (workflowRunsRepo.save as jest.Mock).mockImplementation((w) =>
        Promise.resolve(w),
      );

      const result = await service.handleEnrichmentCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: EnrichmentStatus.PARTIAL,
        provider: 'mock',
        companyName: 'Partially Enriched Co',
      });

      expect(enrichmentsRepo.create).toHaveBeenCalled();
      expect(result.enrichment.status).toBe(EnrichmentStatus.PARTIAL);
      expect(workflowRunsRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: WorkflowStatus.PARTIAL }),
      );
    });

    it('should be idempotent and return existing enrichment when already completed', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({ ...mockLead });
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-enrichment',
        status: WorkflowStatus.SUCCESS,
      });
      (enrichmentsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockEnrichment,
        status: EnrichmentStatus.SUCCESS,
      });

      const result = await service.handleEnrichmentCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: EnrichmentStatus.SUCCESS,
      });

      expect(result.workflowRunUpdated).toBe(false);
      expect(result.enrichment.status).toBe(EnrichmentStatus.SUCCESS);
      expect(enrichmentsRepo.save).not.toHaveBeenCalled();
    });

    it('should throw ConflictException (409) on duplicate callback with conflicting provider', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({ ...mockLead });
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-enrichment',
        status: WorkflowStatus.SUCCESS,
        outputPayload: { provider: 'clearbit' },
      });
      (enrichmentsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockEnrichment,
        provider: 'clearbit',
        status: EnrichmentStatus.SUCCESS,
      });

      await expect(
        service.handleEnrichmentCallback({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: EnrichmentStatus.SUCCESS,
          provider: 'apollo',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException (409) on duplicate FAILED callback with conflicting errorMessage', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({ ...mockLead });
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-enrichment',
        status: WorkflowStatus.FAILED,
        errorMessage: 'Original error message',
      });
      (enrichmentsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockEnrichment,
        status: EnrichmentStatus.FAILED,
      });

      await expect(
        service.handleEnrichmentCallback({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: EnrichmentStatus.FAILED,
          errorMessage: 'Conflicting new error',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException (409) on late callback attempting transition from terminal state (e.g. FAILED after SUCCESS)', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({ ...mockLead });
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-enrichment',
        status: WorkflowStatus.SUCCESS,
      });
      (enrichmentsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockEnrichment,
        status: EnrichmentStatus.SUCCESS,
      });

      await expect(
        service.handleEnrichmentCallback({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: EnrichmentStatus.FAILED,
          errorMessage: 'Late failure',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException (409) when workflowRun is not active', async () => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue({ ...mockLead });
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-enrichment',
        status: WorkflowStatus.CANCELLED,
      });

      await expect(
        service.handleEnrichmentCallback({
          leadId: 'lead-123',
          workflowRunId: 'wf-run-123',
          status: EnrichmentStatus.SUCCESS,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should map alternate field names (industry, jobTitle, linkedInUrl) correctly', async () => {
      const currentLead = { ...mockLead };
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(currentLead);
      (leadsRepo.save as jest.Mock).mockImplementation((l) =>
        Promise.resolve(l),
      );
      (enrichmentsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockEnrichment,
        status: EnrichmentStatus.PENDING,
      });
      (enrichmentsRepo.save as jest.Mock).mockImplementation((e) =>
        Promise.resolve(e),
      );
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-enrichment',
        status: WorkflowStatus.PENDING,
      });
      (workflowRunsRepo.save as jest.Mock).mockImplementation((w) =>
        Promise.resolve(w),
      );

      const result = await service.handleEnrichmentCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: EnrichmentStatus.SUCCESS,
        industry: 'FinTech',
        jobTitle: 'Head of Growth',
        linkedInUrl: 'https://linkedin.com/in/growth-head',
        companySize: 85,
      });

      expect(result.enrichment.companyIndustry).toBe('FinTech');
      expect(result.enrichment.contactJobTitle).toBe('Head of Growth');
      expect(result.enrichment.contactLinkedinUrl).toBe(
        'https://linkedin.com/in/growth-head',
      );
      expect(result.enrichment.companySize).toBe(85);
      expect(leadsRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          industry: 'FinTech',
          jobTitle: 'Head of Growth',
          companySize: 85,
        }),
      );
    });

    it('should execute inside DB transaction when dataSource is provided', async () => {
      const currentLead = { ...mockLead };
      const mockLeadRepo = {
        findOne: jest.fn().mockResolvedValue(currentLead),
        save: jest.fn().mockImplementation((l) => Promise.resolve(l)),
      };
      const mockEnrichRepo = {
        findOne: jest.fn().mockResolvedValue({
          ...mockEnrichment,
          status: EnrichmentStatus.PENDING,
        }),
        save: jest.fn().mockImplementation((e) => Promise.resolve(e)),
      };
      const mockWfRepo = {
        findOne: jest.fn().mockImplementation((options: any) =>
          Promise.resolve({
            ...mockWorkflowRun,
            id: options?.where?.id ?? mockWorkflowRun.id,
            leadId: options?.where?.leadId ?? mockWorkflowRun.leadId,
            workflowName: options?.where?.workflowName ?? 'lead-enrichment',
            status: WorkflowStatus.PENDING,
          }),
        ),
        save: jest.fn().mockImplementation((w) => Promise.resolve(w)),
      };

      const mockDataSource = {
        transaction: jest
          .fn()
          .mockImplementation((cb: (manager: unknown) => Promise<unknown>) => {
            return cb({
              getRepository: (entity: { name?: string }) => {
                if (entity.name === 'Lead') return mockLeadRepo;
                if (entity.name === 'LeadEnrichment') return mockEnrichRepo;
                if (entity.name === 'WorkflowRun') return mockWfRepo;
                return {};
              },
            });
          }),
      };

      const transactionalService = new LeadIntelligenceService(
        qualificationsRepo as Repository<LeadQualification>,
        leadsRepo as Repository<Lead>,
        workflowRunsRepo as Repository<WorkflowRun>,
        reviewTasksRepo as Repository<ReviewTask>,
        notificationsRepo as Repository<Notification>,
        rabbitmqService as RabbitMQService,
        scoresRepo as Repository<LeadScore>,
        interactionsRepo as Repository<Interaction>,
        enrichmentsRepo as Repository<LeadEnrichment>,
        mockDataSource as unknown as DataSource,
      );

      (leadsRepo.findOne as jest.Mock).mockResolvedValue(currentLead);
      (workflowRunsRepo.findOne as jest.Mock).mockResolvedValue({
        ...mockWorkflowRun,
        workflowName: 'lead-enrichment',
        leadId: 'lead-123',
        status: WorkflowStatus.PENDING,
      });
      (enrichmentsRepo.findOne as jest.Mock).mockResolvedValue(null);

      const result = await transactionalService.handleEnrichmentCallback({
        leadId: 'lead-123',
        workflowRunId: 'wf-run-123',
        status: EnrichmentStatus.SUCCESS,
        companyName: 'Transactional Co',
      });

      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockWfRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
      );
      expect(mockEnrichRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ companyName: 'Transactional Co' }),
      );
      expect(result.enrichment.companyName).toBe('Transactional Co');
    });
  });

  describe('getEnrichmentsByLead & getLatestEnrichment', () => {
    beforeEach(() => {
      (leadsRepo.findOne as jest.Mock).mockResolvedValue(mockLead);
    });

    it('should return all enrichments for a lead ordered by createdAt DESC', async () => {
      (enrichmentsRepo.find as jest.Mock).mockResolvedValue([mockEnrichment]);

      const list = await service.getEnrichmentsByLead('lead-123', actor);
      expect(list).toEqual([mockEnrichment]);
      expect(enrichmentsRepo.find).toHaveBeenCalledWith({
        where: { leadId: 'lead-123' },
        order: { createdAt: 'DESC' },
        relations: { workflowRun: true },
      });
    });

    it('should return latest enrichment for a lead', async () => {
      (enrichmentsRepo.findOne as jest.Mock).mockResolvedValue(mockEnrichment);

      const latest = await service.getLatestEnrichment('lead-123', actor);
      expect(latest).toEqual(mockEnrichment);
      expect(enrichmentsRepo.findOne).toHaveBeenCalledWith({
        where: { leadId: 'lead-123' },
        order: { createdAt: 'DESC' },
        relations: { workflowRun: true },
      });
    });

    it('should hide enrichment history for a Lead owned by another Sales user', async () => {
      await expect(
        service.getEnrichmentsByLead('lead-123', {
          ...actor,
          id: 'other-user',
        }),
      ).rejects.toThrow(NotFoundException);
      expect(enrichmentsRepo.find).not.toHaveBeenCalled();
    });
  });

  describe('mockEnrichment', () => {
    it('should return mock company and contact details given domain and email', () => {
      const res = service.mockEnrichment({
        domain: 'acme-corp.com',
        email: 'john@acme-corp.com',
        provider: 'mock',
      });

      expect(res.provider).toBe('mock');
      expect(res.company.name).toContain('Acme-corp');
      expect(res.company.website).toBe('https://acme-corp.com');
      expect(res.company.size).toBe(150);
      expect(res.contact.jobTitle).toBe('Director of Operations');
      expect(res.rawResponse).toBeDefined();
    });

    it('should throw InternalServerErrorException when fail="true" or domain is fail-retry.test', () => {
      expect(() =>
        service.mockEnrichment({
          fail: 'true',
        }),
      ).toThrow(InternalServerErrorException);

      expect(() =>
        service.mockEnrichment({
          domain: 'fail-retry.test',
        }),
      ).toThrow(InternalServerErrorException);
    });
  });

  describe('CONFIDENCE_THRESHOLD', () => {
    it('should be exactly 0.80 as specified by business requirements', () => {
      expect(CONFIDENCE_THRESHOLD).toBe(0.8);
    });
  });

  /* eslint-disable @typescript-eslint/no-implied-eval */
  describe('UC03 n8n Workflow Producer-Consumer, Correlation & Degraded Lead-Read Contract', () => {
    interface N8nWorkflowNode {
      id: string;
      name: string;
      type: string;
      onError?: string;
      retryOnFail?: boolean;
      credentials?: Record<string, { id?: string; name?: string }>;
      parameters: {
        queue?: string;
        jsCode?: string;
        jsonBody?: string;
      };
    }

    const workflowPath = path.resolve(
      process.cwd(),
      'integrations/n8n/workflows/wf02-lead-enrichment.json',
    );
    const workflowJson = JSON.parse(fs.readFileSync(workflowPath, 'utf-8')) as {
      nodes: N8nWorkflowNode[];
    };

    const findNode = (name: string): N8nWorkflowNode => {
      const node = workflowJson.nodes.find((n) => n.name === name);
      if (!node) {
        throw new Error(`Node '${name}' not found in UC03 workflow`);
      }
      return node;
    };

    it('matches the RabbitMQ queue contract between backend publisher and n8n consumer', () => {
      const triggerNode = findNode('RabbitMQ Trigger');
      expect(triggerNode.parameters.queue).toBe(LEAD_ENRICHMENT_QUEUE);
      expect(triggerNode.parameters.queue).toBe('n8n.lead-enrichment.q');
      expect(triggerNode.credentials?.rabbitmq?.id).toBe(
        'CONFIGURE_AFTER_IMPORT',
      );
      expect(workflowJson.nodes).toHaveLength(12);

      const httpNodes = workflowJson.nodes.filter(
        (node) => node.type === 'n8n-nodes-base.httpRequest',
      );
      expect(httpNodes).toHaveLength(4);
      for (const node of httpNodes) {
        expect(node.retryOnFail).toBe(true);
      }

      const notifNode = findNode('HTTP Request: Backend Notification');
      expect(notifNode.parameters.jsonBody).toContain('JSON.stringify');
      expect(notifNode.parameters.jsonBody).toContain('idempotencyKey');
    });

    it('treats HTTP and adapter errors as terminal failures without fabricating firmographics', () => {
      const normalizeProviderNode = findNode('Code: Normalize Provider Result');
      const runNormalizeProvider = (response: Record<string, unknown>) => {
        const fn = new Function(
          '$input',
          '$',
          normalizeProviderNode.parameters.jsCode ?? '',
        ) as (
          input: { first: () => { json: Record<string, unknown> } },
          nodeLookup: (name: string) => {
            first: () => { json: Record<string, unknown> };
          },
        ) => Array<{ json: Record<string, unknown> }>;

        return fn({ first: () => ({ json: response }) }, () => ({
          first: () => ({
            json: {
              leadId: '11111111-1111-4111-8111-111111111111',
              workflowRunId: '22222222-2222-4222-8222-222222222222',
              leadSource: 'BACKEND_INTERNAL_API',
              degradedLeadRead: false,
              leadReadError: null,
            },
          }),
        }));
      };

      const http500Result = runNormalizeProvider({
        statusCode: 500,
        message: 'Adapter upstream failed',
      });
      expect(http500Result[0].json).toEqual(
        expect.objectContaining({
          isHttpError: true,
          companyName: null,
          industry: null,
          companySize: null,
          errorMessage: 'Adapter upstream failed',
        }),
      );

      const connErrResult = runNormalizeProvider({
        code: 'ECONNREFUSED',
        error: { message: 'connect ECONNREFUSED 127.0.0.1:3000' },
      });
      expect(connErrResult[0].json).toEqual(
        expect.objectContaining({
          isHttpError: true,
          companyName: null,
          errorMessage: 'connect ECONNREFUSED 127.0.0.1:3000',
        }),
      );
    });

    it('rejects RabbitMQ events missing a valid workflowRunId or leadId UUID in Code: Normalize Event', () => {
      const normalizeNode = findNode('Code: Normalize Event');
      const runNormalize = (inputJson: Record<string, unknown>) => {
        const fn = new Function(
          '$input',
          normalizeNode.parameters.jsCode ?? '',
        ) as (input: {
          first: () => { json: Record<string, unknown> };
        }) => Array<{ json: Record<string, unknown> }>;
        return fn({ first: () => ({ json: inputJson }) });
      };

      const validLeadId = '11111111-1111-4111-8111-111111111111';
      const validRunId = '22222222-2222-4222-8222-222222222222';

      // Missing workflowRunId
      expect(() =>
        runNormalize({
          data: {
            leadId: validLeadId,
          },
        }),
      ).toThrow(/workflowRunId/i);

      // Invalid workflowRunId UUID
      expect(() =>
        runNormalize({
          data: {
            leadId: validLeadId,
            workflowRunId: 'not-a-uuid',
          },
        }),
      ).toThrow(/workflowRunId/i);

      // Missing leadId
      expect(() =>
        runNormalize({
          data: {
            workflowRunId: validRunId,
          },
        }),
      ).toThrow(/leadId/i);

      // Valid leadId + workflowRunId
      const validResult = runNormalize({
        data: {
          leadId: validLeadId,
          workflowRunId: validRunId,
          provider: 'mock',
        },
      });
      expect(validResult[0].json).toEqual(
        expect.objectContaining({
          leadId: validLeadId,
          workflowRunId: validRunId,
          provider: 'MOCK',
        }),
      );
    });

    it('makes lead-read fallback explicit and auditable, and fails on unauthorized or invalid fallback', () => {
      const extractDomainNode = findNode('Code: Extract Domain');
      const validateCompletenessNode = findNode('Code: Validate Completeness');

      const runExtractDomain = (
        leadResponse: Record<string, unknown>,
        eventMeta: Record<string, unknown>,
      ) => {
        const fn = new Function(
          '$input',
          '$',
          extractDomainNode.parameters.jsCode ?? '',
        ) as (
          input: { first: () => { json: Record<string, unknown> } },
          selector: (nodeName: string) => {
            first: () => { json: Record<string, unknown> };
          },
        ) => Array<{ json: Record<string, unknown> }>;

        return fn(
          { first: () => ({ json: leadResponse }) },
          (nodeName: string) => {
            if (nodeName === 'Code: Normalize Event') {
              return { first: () => ({ json: eventMeta }) };
            }
            throw new Error(`Unexpected node selector: ${nodeName}`);
          },
        );
      };

      const runValidateCompleteness = (itemJson: Record<string, unknown>) => {
        const fn = new Function(
          '$input',
          validateCompletenessNode.parameters.jsCode ?? '',
        ) as (input: {
          first: () => { json: Record<string, unknown> };
        }) => Array<{ json: Record<string, unknown> }>;
        return fn({ first: () => ({ json: itemJson }) });
      };

      const validLeadId = '11111111-1111-4111-8111-111111111111';
      const validRunId = '22222222-2222-4222-8222-222222222222';

      // 1. Authoritative read succeeds -> leadSource = BACKEND_INTERNAL_API, degradedLeadRead = false
      const authResult = runExtractDomain(
        {
          id: validLeadId,
          email: 'cto@fpt.com.vn',
          companyWebsite: 'https://fpt.com.vn',
          companyName: 'FPT Corporation',
        },
        {
          leadId: validLeadId,
          workflowRunId: validRunId,
          provider: 'MOCK',
          rawEvent: {},
        },
      );
      expect(authResult[0].json).toEqual(
        expect.objectContaining({
          leadSource: 'BACKEND_INTERNAL_API',
          degradedLeadRead: false,
          leadReadError: null,
          domain: 'fpt.com.vn',
        }),
      );

      // 2. Unauthorized (401) or not-found (404) lead read fails immediately even if snapshot exists
      expect(() =>
        runExtractDomain(
          {
            statusCode: 401,
            message: 'Unauthorized',
          },
          {
            leadId: validLeadId,
            workflowRunId: validRunId,
            provider: 'MOCK',
            rawEvent: {
              data: {
                leadId: validLeadId,
                email: 'cto@fpt.com.vn',
              },
            },
          },
        ),
      ).toThrow(/HTTP 401/i);

      // 3. Transient error (503) with missing snapshot attributes fails immediately
      expect(() =>
        runExtractDomain(
          {
            statusCode: 503,
            message: 'Service Unavailable',
          },
          {
            leadId: validLeadId,
            workflowRunId: validRunId,
            provider: 'MOCK',
            rawEvent: {
              data: {
                leadId: validLeadId,
              },
            },
          },
        ),
      ).toThrow(/event snapshot fallback is missing valid lead attributes/i);

      // 4. Transient error (503) with validated event snapshot explicitly records EVENT_SNAPSHOT_FALLBACK in callback rawResponse
      const fallbackExtract = runExtractDomain(
        {
          statusCode: 503,
          message: 'Backend temporarily unavailable',
        },
        {
          leadId: validLeadId,
          workflowRunId: validRunId,
          provider: 'MOCK',
          rawEvent: {
            data: {
              leadId: validLeadId,
              email: 'cto@viettel.com.vn',
              companyName: 'Viettel',
            },
          },
        },
      );
      expect(fallbackExtract[0].json).toEqual(
        expect.objectContaining({
          leadSource: 'EVENT_SNAPSHOT_FALLBACK',
          degradedLeadRead: true,
          leadReadError: 'Backend temporarily unavailable',
          domain: 'viettel.com.vn',
        }),
      );

      const validatedCallbackPayload = runValidateCompleteness({
        leadId: validLeadId,
        workflowRunId: validRunId,
        companyName: 'Viettel',
        companyWebsite: 'https://viettel.com.vn',
        industry: 'Telecom',
        companySize: 50000,
        jobTitle: 'CTO',
        linkedInUrl: 'https://linkedin.com/company/viettel',
        rawResponse: { source: 'mock-enrichment-v1' },
        isHttpError: false,
        leadSource: fallbackExtract[0].json.leadSource,
        degradedLeadRead: fallbackExtract[0].json.degradedLeadRead,
        leadReadError: fallbackExtract[0].json.leadReadError,
      });

      expect(validatedCallbackPayload[0].json).toEqual(
        expect.objectContaining({
          status: 'SUCCESS',
          leadSource: 'EVENT_SNAPSHOT_FALLBACK',
          degradedLeadRead: true,
          leadReadError: 'Backend temporarily unavailable',
          rawResponse: expect.objectContaining({
            source: 'mock-enrichment-v1',
            leadSource: 'EVENT_SNAPSHOT_FALLBACK',
            degradedLeadRead: true,
            leadReadError: 'Backend temporarily unavailable',
          }),
        }),
      );
    });
  });
  /* eslint-enable @typescript-eslint/no-implied-eval */
});
