import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { InternalSegmentsWorkflowController } from './internal-segments-workflow.controller.js';
import { SegmentsService } from './segments.service.js';
import { In } from 'typeorm';
import type { DeepPartial, Repository } from 'typeorm';
import type { Customer } from './entities/customer.entity.js';
import type { Segment } from './entities/segment.entity.js';
import { CustomerSegment } from './entities/customer-segment.entity.js';
import type { LeadScore } from '../lead-intelligence/entities/lead-score.entity.js';
import { ScoreLabel } from '../lead-intelligence/enums/lead-intelligence.enum.js';
import { Lead } from '../leads/entities/lead.entity.js';
import type { User } from '../users/entities/user.entity.js';
import { WorkflowRun } from '../workflow/entities/workflow-run.entity.js';
import { SegmentAssignmentType } from './enums/customer.enum.js';
import { UserRole, UserStatus } from '../users/enums/user.enum.js';
import { WorkflowStatus } from '../workflow/enums/workflow.enum.js';
import type { SegmentWorkflowCallbackDto } from './dto/segment-workflow-callback.dto.js';
import type { CreateSegmentDto } from './dto/create-segment.dto.js';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';

describe('SegmentsService', () => {
  let service: SegmentsService;
  let customersRepository: jest.Mocked<Partial<Repository<Customer>>>;
  let segmentsRepository: jest.Mocked<Partial<Repository<Segment>>>;
  let customerSegmentsRepository: jest.Mocked<
    Partial<Repository<CustomerSegment>>
  >;
  let usersRepository: jest.Mocked<Partial<Repository<User>>>;
  let workflowRunRepository: jest.Mocked<Partial<Repository<WorkflowRun>>>;

  const mockUser: User = {
    id: 'user-1',
    name: 'Admin',
    email: 'admin@example.com',
    passwordHash: 'secret-hash',
    role: UserRole.ADMIN,
    status: UserStatus.ACTIVE,
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const adminActor: AuthenticatedUser = {
    id: 'user-1',
    name: 'Admin',
    email: 'admin@example.com',
    role: UserRole.ADMIN,
    status: UserStatus.ACTIVE,
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const salesActor: AuthenticatedUser = {
    ...adminActor,
    id: 'sales-1',
    role: UserRole.SALES,
  };

  const mockSegment: Segment = {
    id: 'segment-1',
    name: 'Enterprise Tech',
    description: 'Enterprise tech companies',
    criteria: {
      logic: 'AND',
      conditions: [
        {
          field: 'industry',
          operator: 'equals',
          value: 'Technology',
        },
      ],
    },
    isActive: true,
    createdBy: 'user-1',
    updatedBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    creator: mockUser,
  };

  const mockCustomer: Customer = {
    id: 'customer-1',
    name: 'Acme Corp',
    email: 'contact@acme.com',
    phone: '0901234567',
    companyName: 'Acme Corp',
    companyWebsite: 'https://acme.com',
    jobTitle: 'CTO',
    companySize: 500,
    industry: 'Technology',
    isStrategic: false,
    status: 'CONVERTED',
    createdBy: 'user-1',
    updatedBy: null,
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockCriteria: CreateSegmentDto['criteria'] = {
    logic: 'AND',
    conditions: [
      {
        id: 'industry-technology',
        field: 'industry',
        operator: 'equals',
        value: 'Technology',
      },
    ],
    assignmentType: 'RULE',
  };

  const createQueryBuilder = () => ({
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn(),
    getOne: jest.fn(),
  });

  beforeEach(() => {
    customersRepository = {
      find: jest.fn(),
      findOne: jest.fn(),
    };
    segmentsRepository = {
      findOne: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
      remove: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    const countQb = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest
        .fn()
        .mockResolvedValue([{ segmentId: 'segment-1', count: '42' }]),
    };
    customerSegmentsRepository = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest
        .fn()
        .mockImplementation((dto: DeepPartial<CustomerSegment>) =>
          Object.assign(new CustomerSegment(), dto),
        ),
      save: jest
        .fn()
        .mockImplementation((item: CustomerSegment) => Promise.resolve(item)),
      remove: jest
        .fn()
        .mockImplementation((item: CustomerSegment) => Promise.resolve(item)),
      delete: jest.fn(),
      count: jest.fn().mockResolvedValue(5),
      createQueryBuilder: jest.fn().mockReturnValue(countQb),
    };
    usersRepository = {
      findOne: jest.fn(),
    };
    workflowRunRepository = {
      create: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(),
      createQueryBuilder: jest.fn(),
    };

    service = new SegmentsService(
      customersRepository as Repository<Customer>,
      segmentsRepository as Repository<Segment>,
      customerSegmentsRepository as Repository<CustomerSegment>,
      usersRepository as Repository<User>,
      workflowRunRepository as Repository<WorkflowRun>,
    );
  });

  describe('create', () => {
    it('creates a new segment and strips creator password hash', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(null);
      (usersRepository.findOne as jest.Mock).mockResolvedValue(mockUser);
      (segmentsRepository.create as jest.Mock).mockReturnValue(mockSegment);
      (segmentsRepository.save as jest.Mock).mockResolvedValue(mockSegment);

      const result = await service.create(
        {
          name: 'Enterprise Tech',
          criteria: mockCriteria,
        },
        adminActor,
      );

      expect(segmentsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ createdBy: adminActor.id }),
      );
      expect(result.id).toBe('segment-1');
      expect(result.creator).not.toHaveProperty('passwordHash');
    });

    it('rejects duplicate segment name', async () => {
      (usersRepository.findOne as jest.Mock).mockResolvedValue(mockUser);
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);

      await expect(
        service.create(
          {
            name: 'Enterprise Tech',
            criteria: mockCriteria,
          },
          adminActor,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('findAll', () => {
    it('aggregates customer counts in a single group query and strips creator password hash', async () => {
      const qb = createQueryBuilder();
      qb.getManyAndCount.mockResolvedValue([[mockSegment], 1]);
      (segmentsRepository.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const result = await service.findAll({ page: 1, limit: 10 }, adminActor);

      expect(customerSegmentsRepository.createQueryBuilder).toHaveBeenCalled();
      expect(result.data).toHaveLength(1);
      expect(result.data[0].customerCount).toBe(42);
      expect(result.data[0].creator).not.toHaveProperty('passwordHash');
    });

    it('limits Sales segment membership counts to their own Customers', async () => {
      const segmentQb = createQueryBuilder();
      segmentQb.getManyAndCount.mockResolvedValue([[mockSegment], 1]);
      (segmentsRepository.createQueryBuilder as jest.Mock).mockReturnValue(
        segmentQb,
      );
      const countQb = customerSegmentsRepository.createQueryBuilder?.(
        'cs',
      ) as unknown as {
        leftJoin: jest.Mock;
        andWhere: jest.Mock;
        getRawMany: jest.Mock;
      };
      countQb.getRawMany = jest.fn().mockResolvedValue([]);

      await service.findAll({ page: 1, limit: 10 }, salesActor);

      expect(countQb.leftJoin).toHaveBeenCalledWith(
        'cs.customer',
        'countedCustomer',
      );
      expect(countQb.andWhere).toHaveBeenCalledWith(
        'countedCustomer.createdBy = :actorId',
        { actorId: salesActor.id },
      );
    });
  });

  describe('findOne', () => {
    it('returns a single segment with mapped customerCount', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customerSegmentsRepository.count as jest.Mock).mockResolvedValue(5);

      const result = await service.findOne('segment-1', adminActor);

      expect(result.id).toBe('segment-1');
      expect(result.customerCount).toBe(5);
    });

    it('returns a Customer count scoped to the Sales actor', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customerSegmentsRepository.count as jest.Mock).mockResolvedValue(2);

      const result = await service.findOne('segment-1', salesActor);

      expect(customerSegmentsRepository.count).toHaveBeenCalledWith({
        where: {
          segmentId: 'segment-1',
          customer: { createdBy: salesActor.id },
        },
      });
      expect(result.customerCount).toBe(2);
    });

    it('throws NotFoundException when segment does not exist', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.findOne('missing-id', adminActor),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('update and deletion permissions', () => {
    it('records segment updater from the authenticated actor', async () => {
      const salesUser = {
        ...mockUser,
        id: salesActor.id,
        role: UserRole.SALES,
      };
      const segment = { ...mockSegment };
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(segment);
      (usersRepository.findOne as jest.Mock).mockResolvedValue(salesUser);
      (segmentsRepository.save as jest.Mock).mockImplementation((value) =>
        Promise.resolve(value),
      );

      const result = await service.update(
        'segment-1',
        { isActive: false },
        salesActor,
      );

      expect(usersRepository.findOne).toHaveBeenCalledWith({
        where: { id: salesActor.id },
      });
      expect(segmentsRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          updatedBy: salesActor.id,
          isActive: false,
        }),
      );
      expect(result.updater?.id).toBe(salesActor.id);
    });

    it('does not allow Sales to delete workspace-wide segment memberships', async () => {
      await expect(
        service.remove('segment-1', salesActor),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(segmentsRepository.findOne).not.toHaveBeenCalled();
      expect(customerSegmentsRepository.remove).not.toHaveBeenCalled();
    });

    it('allows ADMIN to delete a segment and its membership rows', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customerSegmentsRepository.delete as jest.Mock).mockResolvedValue({
        affected: 1,
      });
      (segmentsRepository.remove as jest.Mock).mockResolvedValue(mockSegment);

      const result = await service.remove('segment-1', adminActor);

      expect(customerSegmentsRepository.delete).toHaveBeenCalledWith({
        segmentId: 'segment-1',
      });
      expect(segmentsRepository.remove).toHaveBeenCalledWith(mockSegment);
      expect(result.id).toBe('segment-1');
    });
  });

  it('scopes segment membership rows returned to Sales', async () => {
    const qb = createQueryBuilder();
    qb.getManyAndCount.mockResolvedValue([[], 0]);
    (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
    (
      customerSegmentsRepository.createQueryBuilder as jest.Mock
    ).mockReturnValue(qb);

    await service.getCustomers('segment-1', {}, salesActor);

    expect(qb.andWhere).toHaveBeenCalledWith('customer.createdBy = :actorId', {
      actorId: salesActor.id,
    });
  });

  describe('evaluateCustomer', () => {
    it('rejects evaluation when the segment does not exist', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.evaluateCustomer(
          'missing-segment',
          {
            customerId: 'customer-1',
            assignmentType: SegmentAssignmentType.RULE,
          },
          adminActor,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects evaluation when the customer does not exist', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customersRepository.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.evaluateCustomer(
          'segment-1',
          {
            customerId: 'missing-customer',
            assignmentType: SegmentAssignmentType.RULE,
          },
          adminActor,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('returns unmatched when the customer field is null', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customersRepository.findOne as jest.Mock).mockResolvedValue({
        ...mockCustomer,
        industry: null,
      });
      (customerSegmentsRepository.findOne as jest.Mock).mockResolvedValue(null);

      const result = await service.evaluateCustomer(
        'segment-1',
        {
          customerId: 'customer-1',
          assignmentType: SegmentAssignmentType.RULE,
        },
        adminActor,
      );

      expect(result.matched).toBe(false);
      expect(customerSegmentsRepository.save).not.toHaveBeenCalled();
    });

    it('rejects AI evaluation when AI segmentation is not configured', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customersRepository.findOne as jest.Mock).mockResolvedValue(
        mockCustomer,
      );

      await expect(
        service.evaluateCustomer(
          'segment-1',
          {
            customerId: 'customer-1',
            assignmentType: SegmentAssignmentType.AI,
          },
          adminActor,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('evaluates customer with configured AI provider and persists AI assignment', async () => {
      const envMap: Record<string, string> = {
        AI_PROVIDER: 'openrouter',
        AI_MODEL: 'openai/gpt-4o-mini',
        OPENROUTER_API_KEY: 'sk-test-openrouter',
      };
      const aiService = new SegmentsService(
        customersRepository as never,
        segmentsRepository as never,
        customerSegmentsRepository as never,
        usersRepository as never,
        workflowRunRepository as never,
        undefined,
        { get: jest.fn((k: string) => envMap[k]) } as never,
      );
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customersRepository.findOne as jest.Mock).mockResolvedValue(
        mockCustomer,
      );
      (customerSegmentsRepository.findOne as jest.Mock).mockResolvedValue(null);

      const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  matched: true,
                  confidence: 0.92,
                  reason: 'Enterprise technology customer with high spend',
                }),
              },
            },
          ],
        }),
      } as unknown as Response);

      try {
        const result = await aiService.evaluateCustomer(
          'segment-1',
          {
            customerId: 'customer-1',
            assignmentType: SegmentAssignmentType.AI,
          },
          adminActor,
        );

        expect(result.matched).toBe(true);
        expect(result.assignmentType).toBe(SegmentAssignmentType.AI);
        expect(result.confidence).toBe(0.92);
        expect(result.assignmentReason).toBe(
          'Enterprise technology customer with high spend',
        );
        expect(fetchSpy).toHaveBeenCalledWith(
          'https://openrouter.ai/api/v1/chat/completions',
          expect.objectContaining({ method: 'POST' }),
        );
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('omits temperature when AI_PROVIDER uses anthropic format', async () => {
      const envMap: Record<string, string> = {
        AI_PROVIDER: 'anthropic',
        AI_MODEL: 'claude-opus-4-7',
        ANTHROPIC_API_KEY: 'sk-ant-test',
      };
      const aiService = new SegmentsService(
        customersRepository as never,
        segmentsRepository as never,
        customerSegmentsRepository as never,
        usersRepository as never,
        workflowRunRepository as never,
        undefined,
        { get: jest.fn((k: string) => envMap[k]) } as never,
      );
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customersRepository.findOne as jest.Mock).mockResolvedValue(
        mockCustomer,
      );
      (customerSegmentsRepository.findOne as jest.Mock).mockResolvedValue(null);

      const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({
          content: [
            {
              text: JSON.stringify({
                matched: false,
                confidence: 0.2,
                reason: 'Criteria not met',
              }),
            },
          ],
        }),
      } as unknown as Response);

      try {
        const result = await aiService.evaluateCustomer(
          'segment-1',
          {
            customerId: 'customer-1',
            assignmentType: SegmentAssignmentType.AI,
          },
          adminActor,
        );

        expect(result.matched).toBe(false);
        expect(result.assignmentType).toBe(SegmentAssignmentType.AI);
        const callBody = JSON.parse(
          (fetchSpy.mock.calls[0]?.[1]?.body as string) ?? '{}',
        ) as Record<string, unknown>;
        expect(callBody).not.toHaveProperty('temperature');
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('matches customer matching the criteria and assigns segment', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customersRepository.findOne as jest.Mock).mockResolvedValue(
        mockCustomer,
      );
      (customerSegmentsRepository.findOne as jest.Mock).mockResolvedValue(null);

      const result = await service.evaluateCustomer(
        'segment-1',
        {
          customerId: 'customer-1',
          assignmentType: SegmentAssignmentType.RULE,
        },
        adminActor,
      );

      expect(result.matched).toBe(true);
      expect(result.status).toBe('COMPLETED');
      expect(customerSegmentsRepository.save).toHaveBeenCalled();
    });

    it('records the authenticated Sales actor on membership assignment', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customersRepository.findOne as jest.Mock).mockResolvedValue({
        ...mockCustomer,
        createdBy: salesActor.id,
      });
      (customerSegmentsRepository.findOne as jest.Mock).mockResolvedValue(null);

      await service.evaluateCustomer(
        'segment-1',
        {
          customerId: 'customer-1',
          assignmentType: SegmentAssignmentType.RULE,
        },
        salesActor,
      );

      expect(customerSegmentsRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ assignedBy: salesActor.id }),
      );
    });

    it('removes assignment when customer does not match criteria', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customersRepository.findOne as jest.Mock).mockResolvedValue({
        ...mockCustomer,
        industry: 'Healthcare',
      });
      const existing = {
        id: 'cs-1',
        customerId: 'customer-1',
        segmentId: 'segment-1',
      } as unknown as CustomerSegment;
      (customerSegmentsRepository.findOne as jest.Mock).mockResolvedValue(
        existing,
      );

      const result = await service.evaluateCustomer(
        'segment-1',
        {
          customerId: 'customer-1',
          assignmentType: SegmentAssignmentType.RULE,
        },
        adminActor,
      );

      expect(result.matched).toBe(false);
      expect(customerSegmentsRepository.remove).toHaveBeenCalledWith(existing);
    });

    it('denies Sales evaluation of customers created by another user', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customersRepository.findOne as jest.Mock).mockResolvedValue({
        ...mockCustomer,
        createdBy: 'another-user',
      });

      await expect(
        service.evaluateCustomer(
          'segment-1',
          {
            customerId: 'customer-1',
            assignmentType: SegmentAssignmentType.RULE,
          },
          salesActor,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(customerSegmentsRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('evaluateAll', () => {
    it('batches customers and evaluates them efficiently', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customersRepository.find as jest.Mock).mockResolvedValue([
        mockCustomer,
        { ...mockCustomer, id: 'customer-2', industry: 'Retail' },
      ]);
      (customerSegmentsRepository.find as jest.Mock).mockResolvedValue([]);

      const result = await service.evaluateAll(
        'segment-1',
        {
          assignmentType: SegmentAssignmentType.RULE,
        },
        adminActor,
      );

      expect(result.status).toBe('COMPLETED');
      expect(result.total).toBe(2);
      expect(result.matched).toBe(1);
      expect(customerSegmentsRepository.save).toHaveBeenCalled();
    });

    it('uses the newest preloaded lead score when evaluating a batch', async () => {
      const scoreSegment: Segment = {
        ...mockSegment,
        criteria: {
          logic: 'AND',
          conditions: [
            {
              id: 'high-score',
              field: 'score',
              operator: 'greater_than_or_equal',
              value: '80',
            },
          ],
        },
      };
      const leadScores: LeadScore[] = [
        {
          id: 'score-old',
          leadId: 'lead-1',
          workflowRunId: null,
          score: 95,
          label: ScoreLabel.HOT,
          reason: null,
          modelProvider: null,
          modelName: null,
          modelVersion: null,
          scoringFeatures: null,
          inputSnapshot: null,
          outputSnapshot: null,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        },
        {
          id: 'score-new',
          leadId: 'lead-1',
          workflowRunId: null,
          score: 70,
          label: ScoreLabel.WARM,
          reason: null,
          modelProvider: null,
          modelName: null,
          modelVersion: null,
          scoringFeatures: null,
          inputSnapshot: null,
          outputSnapshot: null,
          createdAt: new Date('2026-02-01T00:00:00.000Z'),
        },
      ];
      const customerWithScores: Customer = {
        ...mockCustomer,
        convertedLeads: [
          Object.assign(new Lead(), { id: 'lead-1', scores: leadScores }),
        ],
      };

      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(scoreSegment);
      (customersRepository.find as jest.Mock).mockResolvedValue([
        customerWithScores,
      ]);
      (customerSegmentsRepository.find as jest.Mock).mockResolvedValue([]);

      const result = await service.evaluateAll(
        'segment-1',
        {
          assignmentType: SegmentAssignmentType.RULE,
        },
        adminActor,
      );

      expect(result.matched).toBe(0);
      expect(customerSegmentsRepository.find).toHaveBeenCalledTimes(1);
      expect(customerSegmentsRepository.save).not.toHaveBeenCalled();
    });

    it('treats an explicitly empty customer ID list as an empty batch', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);

      const result = await service.evaluateAll(
        'segment-1',
        {
          assignmentType: SegmentAssignmentType.RULE,
          customerIds: [],
        },
        adminActor,
      );

      expect(result.total).toBe(0);
      expect(result.processed).toBe(0);
      expect(result.matched).toBe(0);
      expect(customersRepository.find).not.toHaveBeenCalled();
      expect(customerSegmentsRepository.find).not.toHaveBeenCalled();
    });

    it('deduplicates explicit customer IDs before fetching the batch', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customersRepository.find as jest.Mock).mockResolvedValue([mockCustomer]);
      (customerSegmentsRepository.find as jest.Mock).mockResolvedValue([]);

      const result = await service.evaluateAll(
        'segment-1',
        {
          assignmentType: SegmentAssignmentType.RULE,
          customerIds: ['customer-1', 'customer-1'],
        },
        adminActor,
      );

      expect(result.total).toBe(1);
      expect(customersRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: [{ id: 'customer-1' }] }),
      );
    });

    it('restricts Sales bulk evaluation to owned Customers', async () => {
      const ownCustomer = { ...mockCustomer, createdBy: salesActor.id };
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customersRepository.find as jest.Mock).mockResolvedValue([ownCustomer]);
      (customerSegmentsRepository.find as jest.Mock).mockResolvedValue([]);

      const result = await service.evaluateAll(
        'segment-1',
        { assignmentType: SegmentAssignmentType.RULE },
        salesActor,
      );

      expect(customersRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: { createdBy: salesActor.id } }),
      );
      expect(result.total).toBe(1);
      expect(customerSegmentsRepository.save).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ assignedBy: salesActor.id }),
        ]),
      );
    });

    it('rejects explicit Customer IDs outside the Sales actor scope', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customersRepository.find as jest.Mock).mockResolvedValue([]);

      await expect(
        service.evaluateAll(
          'segment-1',
          {
            assignmentType: SegmentAssignmentType.RULE,
            customerIds: ['customer-other'],
          },
          salesActor,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(customersRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: [{ id: 'customer-other', createdBy: salesActor.id }],
        }),
      );
      expect(customerSegmentsRepository.save).not.toHaveBeenCalled();
    });

    it('processes 51 customers in batches of 50 and 1', async () => {
      const customers = Array.from({ length: 51 }, (_, index) => ({
        ...mockCustomer,
        id: `customer-${index}`,
      }));
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (customersRepository.find as jest.Mock).mockResolvedValue(customers);
      (customerSegmentsRepository.find as jest.Mock).mockResolvedValue([]);

      const result = await service.evaluateAll(
        'segment-1',
        {
          assignmentType: SegmentAssignmentType.RULE,
        },
        adminActor,
      );

      expect(result.processed).toBe(51);
      expect(result.matched).toBe(51);
      expect(customerSegmentsRepository.find).toHaveBeenNthCalledWith(1, {
        where: {
          segmentId: 'segment-1',
          customerId: In(customers.slice(0, 50).map(({ id }) => id)),
        },
      });
      expect(customerSegmentsRepository.find).toHaveBeenNthCalledWith(2, {
        where: {
          segmentId: 'segment-1',
          customerId: In(['customer-50']),
        },
      });
      expect(customerSegmentsRepository.save).toHaveBeenCalledTimes(2);
    });
  });

  describe('WF07 CRM workflow controls', () => {
    it('creates a pending run and enqueues the webhook in one transaction', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (workflowRunRepository.findOne as jest.Mock).mockResolvedValue(null);
      (workflowRunRepository.create as jest.Mock).mockImplementation(
        (value) => ({ ...value, id: 'wf07-run-1' }),
      );
      (workflowRunRepository.save as jest.Mock).mockImplementation((value) =>
        Promise.resolve(value),
      );
      const dispatcher = {
        enqueue: jest.fn().mockResolvedValue({ id: 'outbox-1' }),
      };
      const dataSource = {
        transaction: jest.fn((callback) =>
          callback({ getRepository: jest.fn(() => workflowRunRepository) }),
        ),
      };
      const transactionalService = new SegmentsService(
        customersRepository as Repository<Customer>,
        segmentsRepository as Repository<Segment>,
        customerSegmentsRepository as Repository<CustomerSegment>,
        usersRepository as Repository<User>,
        workflowRunRepository as Repository<WorkflowRun>,
        dataSource as never,
        { get: jest.fn().mockReturnValue('test-n8n-secret') } as never,
        dispatcher,
      );

      const result = await transactionalService.triggerSegmentWorkflow(
        'segment-1',
        adminActor,
        'client-key-1',
      );

      expect(result).toMatchObject({
        workflowRunId: 'wf07-run-1',
        status: WorkflowStatus.PENDING,
      });
      expect(workflowRunRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowName: 'WF07_CUSTOMER_SEGMENTATION',
          idempotencyKey: 'wf07:user-1:segment-1:client-key-1',
          status: WorkflowStatus.PENDING,
        }),
      );
      expect(dispatcher.enqueue).toHaveBeenCalledWith(
        expect.anything(),
        'N8N_WF07_WEBHOOK_URL',
        'wf07-customer-segmentation',
        expect.objectContaining({
          segmentId: 'segment-1',
          workflowRunId: 'wf07-run-1',
        }),
      );
    });

    it('rejects inactive segments and hides segments owned by another Sales user', async () => {
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue({
        ...mockSegment,
        isActive: false,
      });

      await expect(
        service.triggerSegmentWorkflow('segment-1', adminActor, 'key-1'),
      ).rejects.toBeInstanceOf(BadRequestException);

      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      await expect(
        service.triggerSegmentWorkflow('segment-1', salesActor, 'key-2'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(workflowRunRepository.create).not.toHaveBeenCalled();
    });

    it('returns only the sanitized persisted execution summary', async () => {
      const run = {
        id: 'wf07-run-1',
        status: WorkflowStatus.SUCCESS,
        startedAt: new Date(),
        finishedAt: new Date(),
        createdAt: new Date(),
        errorMessage: null,
        inputPayload: { secret: 'private-input' },
        outputPayload: {
          statistics: {
            total: 10,
            processed: 10,
            matched: 4,
            unmatched: 6,
            matchRate: '40%',
          },
          aiInsights: [
            {
              insight: 'Four customers matched',
              evidence: 'matched=4',
              confidence: 0.9,
            },
          ],
          rejectedInsights: 2,
          anomalyDetected: false,
          receivedAt: '2026-12-25T00:00:00.000Z',
          secret: 'private-output',
        },
      };
      const queryBuilder = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(run),
      };
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (workflowRunRepository.createQueryBuilder as jest.Mock).mockReturnValue(
        queryBuilder,
      );

      const result = await service.getSegmentWorkflowSummary(
        'segment-1',
        adminActor,
      );

      expect(result).toMatchObject({
        workflowRunId: 'wf07-run-1',
        status: WorkflowStatus.SUCCESS,
        summary: {
          statistics: { total: 10, matched: 4, unmatched: 6, matchRate: '40%' },
          rejectedInsights: 2,
          anomalyDetected: false,
          receivedAt: '2026-12-25T00:00:00.000Z',
        },
      });
      expect(result).not.toHaveProperty('inputPayload');
      expect(result).not.toHaveProperty('outputPayload');
      expect(result?.summary).not.toHaveProperty('secret');
      expect(queryBuilder.orderBy).toHaveBeenCalledWith(
        'run.createdAt',
        'DESC',
      );
    });
  });

  describe('workflow callbacks', () => {
    it('creates one run for an idempotency key', async () => {
      (workflowRunRepository.findOne as jest.Mock).mockResolvedValue(null);
      (segmentsRepository.findOne as jest.Mock).mockResolvedValue(mockSegment);
      (workflowRunRepository.create as jest.Mock).mockImplementation(
        (value) => ({ ...value, id: 'workflow-run-1' }),
      );
      (workflowRunRepository.save as jest.Mock).mockImplementation((value) =>
        Promise.resolve(value),
      );

      const result = await service.createWorkflowRun(
        'segment-1',
        'wf07-execution-1',
      );

      expect(workflowRunRepository.findOne).toHaveBeenCalledWith({
        where: { idempotencyKey: 'wf07-execution-1' },
      });
      expect(workflowRunRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowName: 'WF07_CUSTOMER_SEGMENTATION',
          idempotencyKey: 'wf07-execution-1',
          status: WorkflowStatus.RUNNING,
        }),
      );
      expect(result.workflowRunId).toBe('workflow-run-1');
    });

    it('rejects a callback whose run belongs to another segment', async () => {
      (workflowRunRepository.findOne as jest.Mock).mockResolvedValue({
        id: 'workflow-run-1',
        workflowName: 'WF07_CUSTOMER_SEGMENTATION',
        inputPayload: { segmentId: 'another-segment' },
        status: WorkflowStatus.RUNNING,
      });

      await expect(
        service.handleWorkflowCallback({
          workflowRunId: 'workflow-run-1',
          segmentId: 'segment-1',
          segmentName: 'Enterprise Tech',
          status: 'SUCCESS',
          statistics: {
            total: 0,
            processed: 0,
            matched: 0,
            unmatched: 0,
            matchRate: '0%',
          },
          aiInsights: [],
          rejectedInsights: 0,
        } satisfies SegmentWorkflowCallbackDto),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(workflowRunRepository.save).not.toHaveBeenCalled();
    });

    it('persists a successful callback and ignores duplicate terminal callbacks', async () => {
      const run = Object.assign(new WorkflowRun(), {
        id: 'workflow-run-1',
        workflowName: 'WF07_CUSTOMER_SEGMENTATION',
        inputPayload: { segmentId: 'segment-1' },
        outputPayload: null,
        status: WorkflowStatus.RUNNING,
        finishedAt: null,
        errorMessage: null,
      });
      (workflowRunRepository.findOne as jest.Mock).mockResolvedValue(run);
      (workflowRunRepository.save as jest.Mock).mockImplementation((value) =>
        Promise.resolve(value),
      );
      const callback: SegmentWorkflowCallbackDto = {
        workflowRunId: run.id,
        segmentId: 'segment-1',
        segmentName: 'Enterprise Tech',
        status: 'SUCCESS',
        statistics: {
          total: 1,
          processed: 1,
          matched: 1,
          unmatched: 0,
          matchRate: '100%',
        },
        aiInsights: [],
        rejectedInsights: 0,
      };

      const result = await service.handleWorkflowCallback(callback);
      const duplicate = await service.handleWorkflowCallback(callback);

      expect(result.status).toBe(WorkflowStatus.SUCCESS);
      expect(duplicate).toEqual(result);
      expect(workflowRunRepository.findOne).toHaveBeenCalledWith({
        where: { id: run.id },
        lock: { mode: 'pessimistic_write' },
      });
      expect(workflowRunRepository.save).toHaveBeenCalledTimes(1);
    });

    it('serializes concurrent conflicting SUCCESS and FAILED callbacks with a pessimistic write lock and preserves the first committed terminal result', async () => {
      const run = Object.assign(new WorkflowRun(), {
        id: 'workflow-run-race-1',
        workflowName: 'WF07_CUSTOMER_SEGMENTATION',
        inputPayload: { segmentId: 'segment-1' },
        outputPayload: null,
        status: WorkflowStatus.RUNNING,
        finishedAt: null,
        errorMessage: null,
      });

      const txManager = {
        getRepository: jest.fn(() => workflowRunRepository),
      };
      (
        workflowRunRepository as unknown as {
          manager: {
            transaction: (
              cb: (manager: typeof txManager) => Promise<unknown>,
            ) => Promise<unknown>;
          };
        }
      ).manager = {
        transaction: jest.fn((cb) => cb(txManager)),
      };

      (workflowRunRepository.findOne as jest.Mock).mockImplementation(
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
          return run;
        },
      );
      (workflowRunRepository.save as jest.Mock).mockImplementation(
        async (updated: WorkflowRun) => {
          await new Promise((resolve) => setTimeout(resolve, 10));
          Object.assign(run, updated);
          return run;
        },
      );

      const successCallback: SegmentWorkflowCallbackDto = {
        workflowRunId: run.id,
        segmentId: 'segment-1',
        segmentName: 'Enterprise Tech',
        status: 'SUCCESS',
        statistics: {
          total: 10,
          processed: 10,
          matched: 4,
          unmatched: 6,
          matchRate: '40.00%',
        },
        aiInsights: [
          {
            insight: 'Matched 4 of 10 customers',
            evidence: 'matched=4',
            confidence: 0.95,
          },
        ],
        rejectedInsights: 0,
      };

      const lateFailedCallback: SegmentWorkflowCallbackDto = {
        workflowRunId: run.id,
        segmentId: 'segment-1',
        segmentName: 'Enterprise Tech',
        status: 'FAILED',
        statistics: {
          total: 10,
          processed: 0,
          matched: 0,
          unmatched: 10,
          matchRate: '0%',
        },
        aiInsights: [],
        rejectedInsights: 0,
        errorMessage: 'Late conflicting failure callback',
      };

      const [firstOutcome, secondOutcome] = await Promise.all([
        service.handleWorkflowCallback(successCallback),
        service.handleWorkflowCallback(lateFailedCallback),
      ]);

      expect(firstOutcome).toEqual({
        success: true,
        workflowRunId: run.id,
        status: WorkflowStatus.SUCCESS,
      });
      expect(secondOutcome).toEqual({
        success: true,
        workflowRunId: run.id,
        status: WorkflowStatus.SUCCESS,
      });
      expect(workflowRunRepository.findOne).toHaveBeenCalledWith({
        where: { id: run.id },
        lock: { mode: 'pessimistic_write' },
      });
      expect(workflowRunRepository.save).toHaveBeenCalledTimes(1);
      expect(run.status).toBe(WorkflowStatus.SUCCESS);
      expect(run.errorMessage).toBeNull();
      expect(run.outputPayload).toEqual(
        expect.objectContaining({
          statistics: expect.objectContaining({ matched: 4 }),
        }),
      );
    });

    it.each(['SUCCESS', 'PARTIAL', 'FAILED'] as const)(
      'does not overwrite a CANCELLED workflow run when a late %s callback arrives',
      async (lateCallbackStatus) => {
        const cancelledRun = Object.assign(new WorkflowRun(), {
          id: 'workflow-run-cancelled-1',
          workflowName: 'WF07_CUSTOMER_SEGMENTATION',
          inputPayload: { segmentId: 'segment-1' },
          outputPayload: { cancellationReason: 'Cancelled by operator' },
          status: WorkflowStatus.CANCELLED,
          finishedAt: new Date('2026-11-19T12:00:00.000Z'),
          errorMessage: 'Cancelled by operator',
        });

        (workflowRunRepository.findOne as jest.Mock).mockResolvedValue(
          cancelledRun,
        );

        const result = await service.handleWorkflowCallback({
          workflowRunId: cancelledRun.id,
          segmentId: 'segment-1',
          segmentName: 'Enterprise Tech',
          status: lateCallbackStatus,
          statistics: {
            total: 5,
            processed: 5,
            matched: 2,
            unmatched: 3,
            matchRate: '40%',
          },
          aiInsights: [],
          rejectedInsights: 0,
          errorMessage:
            lateCallbackStatus === 'FAILED' ? 'Late failure' : undefined,
        });

        expect(result).toEqual({
          success: true,
          workflowRunId: cancelledRun.id,
          status: WorkflowStatus.CANCELLED,
        });
        expect(cancelledRun.status).toBe(WorkflowStatus.CANCELLED);
        expect(workflowRunRepository.save).not.toHaveBeenCalled();
      },
    );

    it('rejects an empty run idempotency key', async () => {
      await expect(
        service.createWorkflowRun('segment-1', ' '),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(workflowRunRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('WF07 Customer Segmentation Workflow Contract & Multi-Page Discovery', () => {
    type WorkflowNode = {
      name: string;
      type: string;
      parameters?: {
        method?: string;
        url?: string;
        mode?: string;
        fieldToSplitOut?: string;
        jsCode?: string;
        jsonBody?: string;
        sendQuery?: boolean;
        queryParameters?: {
          parameters?: Array<{ name?: string; value?: string }>;
        };
        sendHeaders?: boolean;
        headerParameters?: {
          parameters?: Array<{ name?: string; value?: string }>;
        };
        options?: {
          timeout?: number;
          pagination?: {
            pagination?: {
              paginationMode?: string;
              parameters?: {
                parameters?: Array<{
                  type?: string;
                  name?: string;
                  value?: string;
                }>;
              };
              paginationCompleteWhen?: string;
              completeExpression?: string;
              limitPagesFetched?: boolean;
              maxRequests?: number;
            };
          };
        };
      };
      retryOnFail?: boolean;
      maxTries?: number;
      waitBetweenTries?: number;
    };

    type WorkflowExport = {
      name: string;
      nodes: WorkflowNode[];
      connections: Record<string, { main?: Array<Array<{ node: string }>> }>;
    };

    const workflowPath = resolve(
      process.cwd(),
      'integrations/n8n/workflows/wf07-customer-segmentation.json',
    );
    let workflow: WorkflowExport;
    let internalController: InternalSegmentsWorkflowController;

    beforeAll(() => {
      workflow = JSON.parse(
        readFileSync(workflowPath, 'utf8'),
      ) as WorkflowExport;
    });

    beforeEach(() => {
      internalController = new InternalSegmentsWorkflowController(service);
    });

    function getNode(name: string): WorkflowNode {
      const found = workflow.nodes.find((node) => node.name === name);
      if (!found) {
        throw new Error(`Missing node: ${name}`);
      }
      return found;
    }

    it('has 13 reachable functional nodes, one schedule trigger and one webhook trigger, and no HTTP calls inside Code nodes', () => {
      const functionalNodes = workflow.nodes.filter(
        (node) => node.type !== 'n8n-nodes-base.stickyNote',
      );
      expect(functionalNodes).toHaveLength(13);

      const triggers = functionalNodes.filter((node) =>
        /^(?:webhook|.*Trigger)$/i.test(node.type.split('.').at(-1) ?? ''),
      );
      expect(triggers).toHaveLength(2);
      expect(triggers.map((t) => t.type).sort()).toEqual([
        'n8n-nodes-base.scheduleTrigger',
        'n8n-nodes-base.webhook',
      ]);

      const names = new Set(functionalNodes.map((node) => node.name));
      const visited = new Set<string>();
      const pending: string[] = triggers.map((t) => t.name);
      while (pending.length > 0) {
        const current = pending.pop();
        if (!current || visited.has(current)) continue;
        visited.add(current);
        for (const output of workflow.connections[current]?.main ?? []) {
          for (const edge of output ?? []) {
            if (names.has(edge.node)) pending.push(edge.node);
          }
        }
      }
      expect(visited.size).toBe(13);

      for (const node of functionalNodes) {
        if (node.type === 'n8n-nodes-base.code') {
          const code = node.parameters?.jsCode ?? '';
          expect(code).not.toContain('httpRequest');
          expect(code).not.toMatch(/\bfetch\s*\(/);
        }
        if (node.type === 'n8n-nodes-base.httpRequest') {
          expect(node.parameters?.options?.timeout).toBeGreaterThan(0);
          expect(node.retryOnFail).toBe(true);
          expect(node.maxTries).toBeGreaterThanOrEqual(
            node.name === '9. Generate AI Insights' ? 2 : 3,
          );
          expect(node.waitBetweenTries).toBeGreaterThan(0);
        }
      }
    });

    it('configures a dedicated HTTP Request node for idempotent WorkflowRun creation with X-N8N-API-KEY and Idempotency-Key headers', () => {
      const createRunNode = getNode('4. Create Workflow Run');
      expect(createRunNode.type).toBe('n8n-nodes-base.httpRequest');
      expect(createRunNode.parameters?.method).toBe('POST');
      expect(createRunNode.parameters?.url).toContain(
        '$env.BACKEND_INTERNAL_URL',
      );
      expect(createRunNode.parameters?.url).toContain("'/api/v1'");
      expect(createRunNode.parameters?.url).not.toContain('CRM_API_BASE_URL');
      expect(createRunNode.parameters?.url).toContain(
        '/internal/n8n/segments/{{ $json.id }}/workflow-runs',
      );

      const headers =
        createRunNode.parameters?.headerParameters?.parameters ?? [];
      expect(headers).toEqual(
        expect.arrayContaining([
          {
            name: 'X-N8N-API-KEY',
            value: '={{ $env.N8N_API_KEY }}',
          },
          {
            name: 'Idempotency-Key',
            value: "={{ String($execution.id || '') + ':' + $json.id }}",
          },
        ]),
      );

      const splitConnections =
        workflow.connections['3. Split Segments']?.main?.[0] ?? [];
      expect(splitConnections).toContainEqual(
        expect.objectContaining({ node: '4. Create Workflow Run' }),
      );
      const runConnections =
        workflow.connections['4. Create Workflow Run']?.main?.[0] ?? [];
      expect(runConnections).toContainEqual(
        expect.objectContaining({ node: '5. Validate Evaluation Request' }),
      );
    });

    it('paginates active segments until exhausted and evaluates more than three active segments across multiple pages end-to-end', async () => {
      const getSegmentsNode = getNode('2. Get Active Segments');
      const queryParams =
        getSegmentsNode.parameters?.queryParameters?.parameters ?? [];
      expect(queryParams).toEqual(
        expect.arrayContaining([
          { name: 'isActive', value: 'true' },
          { name: 'limit', value: '100' },
          { name: 'page', value: '={{ $pageCount + 1 }}' },
        ]),
      );

      const paginationConfig =
        getSegmentsNode.parameters?.options?.pagination?.pagination;
      expect(paginationConfig?.paginationMode).toBe(
        'updateAParameterInEachRequest',
      );
      expect(paginationConfig?.parameters?.parameters).toEqual([
        {
          type: 'qs',
          name: 'page',
          value: '={{ $pageCount + 1 }}',
        },
      ]);
      expect(paginationConfig?.paginationCompleteWhen).toBe('other');
      expect(paginationConfig?.limitPagesFetched).toBe(true);
      expect(paginationConfig?.maxRequests).toBe(50);

      const completeExpr = (paginationConfig?.completeExpression ?? '')
        .replace(/^=\{\{\s*/, '')
        .replace(/\s*\}\}$/, '');
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const isPaginationComplete = new Function(
        '$response',
        `return Boolean(${completeExpr});`,
      ) as ($response: { body: unknown }) => boolean;

      const fiveActiveSegments: Segment[] = Array.from(
        { length: 5 },
        (_, idx) => ({
          ...mockSegment,
          id: `00000000-0000-4000-8000-00000000000${idx + 1}`,
          name: `Active Segment ${idx + 1}`,
        }),
      );

      const pageLimit = 2;
      const segmentQb = createQueryBuilder();
      let currentSkip = 0;
      let currentTake = pageLimit;
      segmentQb.skip.mockImplementation((val: number) => {
        currentSkip = val;
        return segmentQb;
      });
      segmentQb.take.mockImplementation((val: number) => {
        currentTake = val;
        return segmentQb;
      });
      segmentQb.getManyAndCount.mockImplementation(() =>
        Promise.resolve([
          fiveActiveSegments.slice(currentSkip, currentSkip + currentTake),
          fiveActiveSegments.length,
        ]),
      );
      (segmentsRepository.createQueryBuilder as jest.Mock).mockReturnValue(
        segmentQb,
      );

      // Simulate Node 2 HTTP Request pagination loop through InternalSegmentsWorkflowController
      const discoveredPages: Array<
        Awaited<ReturnType<typeof internalController.findAll>>
      > = [];
      let pageCount = 0;
      while (true) {
        const page = pageCount + 1;
        const response = await internalController.findAll({
          isActive: true,
          limit: pageLimit,
          page,
        });
        discoveredPages.push(response);
        if (isPaginationComplete({ body: response })) {
          break;
        }
        pageCount++;
      }

      // 5 active segments with page size 2 requires 3 pages (2 + 2 + 1)
      expect(discoveredPages).toHaveLength(3);
      // Node 3 Split Out on field "data" across all fetched pages
      const splitSegments = discoveredPages.flatMap((p) => p.data);
      expect(splitSegments).toHaveLength(5);
      expect(splitSegments.map((s) => s.id)).toEqual(
        fiveActiveSegments.map((s) => s.id),
      );

      // Execute Nodes 4 -> 5 -> 6 -> 7 -> 8 -> 10 -> 11 for all 5 segments (> 3 active segments)
      const validateNode = getNode('5. Validate Evaluation Request');
      const statsNode = getNode('7. Get Evaluation Statistics');
      const normalizeNode = getNode('8. Normalize Statistics');
      const validateInsightsNode = getNode('10. Validate Insights');

      /* eslint-disable @typescript-eslint/no-implied-eval */
      const runItemCode = (
        node: WorkflowNode,
        $json: Record<string, unknown>,
        lookup: Record<string, Record<string, unknown>>,
        executionId = 'exec-wf07-multi',
      ) => {
        const fn = new Function(
          '$json',
          '$',
          '$execution',
          node.parameters?.jsCode ?? '',
        ) as (
          json: Record<string, unknown>,
          $: (name: string) => { item: { json: Record<string, unknown> } },
          execution: { id: string },
        ) => { json: Record<string, unknown> };
        return fn(
          $json,
          (name: string) => ({ item: { json: lookup[name] ?? {} } }),
          { id: executionId },
        ).json;
      };
      /* eslint-enable @typescript-eslint/no-implied-eval */

      const persistedRuns = new Map<string, WorkflowRun>();
      (segmentsRepository.findOne as jest.Mock).mockImplementation(
        ({ where }: { where: { id: string } }) =>
          Promise.resolve(
            fiveActiveSegments.find((s) => s.id === where.id) ?? null,
          ),
      );
      (workflowRunRepository.findOne as jest.Mock).mockImplementation(
        ({ where }: { where: { id?: string; idempotencyKey?: string } }) => {
          for (const run of persistedRuns.values()) {
            if (where.id && run.id === where.id) return Promise.resolve(run);
            if (
              where.idempotencyKey &&
              run.idempotencyKey === where.idempotencyKey
            )
              return Promise.resolve(run);
          }
          return Promise.resolve(null);
        },
      );
      (workflowRunRepository.create as jest.Mock).mockImplementation(
        (data: Partial<WorkflowRun>) =>
          Object.assign(new WorkflowRun(), {
            id: `00000000-0000-4000-8000-00000000010${persistedRuns.size + 1}`,
            ...data,
          }),
      );
      (workflowRunRepository.save as jest.Mock).mockImplementation(
        (run: WorkflowRun) => {
          persistedRuns.set(run.id, run);
          return Promise.resolve(run);
        },
      );
      (customersRepository.find as jest.Mock).mockResolvedValue([mockCustomer]);
      (customerSegmentsRepository.find as jest.Mock).mockResolvedValue([]);

      for (const segmentItem of splitSegments) {
        const segmentJson = segmentItem as unknown as Record<string, unknown>;
        // Node 4: HTTP POST /internal/n8n/segments/:segmentId/workflow-runs
        const runResp = await internalController.createWorkflowRun(
          segmentItem.id,
          `exec-wf07-multi:${segmentItem.id}`,
        );

        // Node 5: Code validate only (no HTTP inside Code node)
        const validated = runItemCode(validateNode, runResp, {
          '3. Split Segments': segmentJson,
        });
        expect(validated.segmentId).toBe(segmentItem.id);
        expect(validated.workflowRunId).toBe(runResp.workflowRunId);

        // Node 6: HTTP POST /internal/n8n/segments/:segmentId/evaluate-all
        const evalResp = await internalController.evaluateAll(segmentItem.id, {
          assignmentType: SegmentAssignmentType.RULE,
        });

        // Node 7 & Node 8: Statistics validation & normalization
        const stats = runItemCode(
          statsNode,
          evalResp as unknown as Record<string, unknown>,
          {},
        );
        const normalized = runItemCode(normalizeNode, stats, {
          '5. Validate Evaluation Request': validated,
        });

        // Node 10: Validate AI insights
        const validatedInsights = runItemCode(
          validateInsightsNode,
          {
            text: JSON.stringify([
              {
                insight: 'All evaluated customers matched segment criteria',
                evidence: 'matched=1',
                confidence: 0.95,
              },
            ]),
          },
          { '8. Normalize Statistics': normalized },
        );

        // Node 11: Save Workflow Summary
        const callbackResp = await internalController.callback(segmentItem.id, {
          workflowRunId: String(validatedInsights.workflowRunId),
          segmentId: String(validatedInsights.segmentId),
          segmentName: String(validatedInsights.segmentName),
          status: 'SUCCESS',
          statistics: {
            total: Number(validatedInsights.total),
            processed: Number(validatedInsights.processed),
            matched: Number(validatedInsights.matched),
            unmatched: Number(validatedInsights.unmatched),
            matchRate: String(validatedInsights.matchRate),
          },
          aiInsights: validatedInsights.aiInsights as Array<{
            insight: string;
            evidence: string;
            confidence: number;
          }>,
          rejectedInsights: Number(validatedInsights.rejectedInsights),
          anomalyDetected: Number(validatedInsights.matched) === 0,
        });

        expect(callbackResp.status).toBe(WorkflowStatus.SUCCESS);
      }

      expect(persistedRuns.size).toBe(5);
      for (const run of persistedRuns.values()) {
        expect(run.status).toBe(WorkflowStatus.SUCCESS);
      }

      // Reaching the pagination cap (maxRequests: 50) before totalPages must fail closed
      /* eslint-disable @typescript-eslint/no-implied-eval */
      const runValidateWithPages = (
        fetchedPageMetas: Array<{ page: number; totalPages: number }>,
      ) => {
        const fn = new Function(
          '$json',
          '$',
          '$execution',
          validateNode.parameters?.jsCode ?? '',
        ) as (
          json: Record<string, unknown>,
          $: (name: string) => {
            item: { json: Record<string, unknown> };
            all?: () => Array<{ json: Record<string, unknown> }>;
          },
          execution: { id: string },
        ) => { json: Record<string, unknown> };
        return fn(
          { workflowRunId: '00000000-0000-4000-8000-000000000199' },
          (name: string) => {
            if (name === '2. Get Active Segments') {
              return {
                item: { json: {} },
                all: () =>
                  fetchedPageMetas.map((meta) => ({
                    json: { data: [fiveActiveSegments[0]], meta },
                  })),
              };
            }
            return {
              item: {
                json: fiveActiveSegments[0] as unknown as Record<
                  string,
                  unknown
                >,
              },
            };
          },
          { id: 'exec-wf07-cap' },
        );
      };
      /* eslint-enable @typescript-eslint/no-implied-eval */

      expect(() =>
        runValidateWithPages([{ page: 50, totalPages: 51 }]),
      ).toThrow(/pagination cap/i);
      expect(() => runValidateWithPages([{ page: 1, totalPages: 3 }])).toThrow(
        /pagination cap reached before exhaustion/i,
      );
    });

    it('normalizes BACKEND_INTERNAL_URL with or without trailing slash or /api/v1 across all WF07 backend HTTP nodes', () => {
      const backendNodes = [
        '2. Get Active Segments',
        '4. Create Workflow Run',
        '6. Evaluate Segment',
        '11. Save Workflow Summary',
        '12. Notify Backend on Anomaly',
      ];
      const evaluateTemplate = (
        template: string,
        env: Record<string, string | undefined>,
      ): string =>
        template.replace(/\{\{([\s\S]*?)\}\}/g, (_m, expr: string) => {
          const trimmed = expr.trim();
          // eslint-disable-next-line @typescript-eslint/no-implied-eval
          const fn = new Function('$env', '$json', `return (${trimmed});`) as (
            e: Record<string, string | undefined>,
            j: Record<string, unknown>,
          ) => string;
          return String(fn(env, { id: 'seg-1', segmentId: 'seg-1' }));
        });

      const envCases = [
        { BACKEND_INTERNAL_URL: 'http://backend:3000' },
        { BACKEND_INTERNAL_URL: 'http://backend:3000/' },
        { BACKEND_INTERNAL_URL: 'http://backend:3000/api/v1' },
        { BACKEND_INTERNAL_URL: 'http://backend:3000/api/v1/' },
      ];

      for (const name of backendNodes) {
        const node = getNode(name);
        const urlTemplate = (node.parameters?.url ?? '').replace(/^=/, '');
        for (const env of envCases) {
          const resolved = evaluateTemplate(urlTemplate, env);
          expect(resolved).toMatch(/^http:\/\/backend:3000\/api\/v1\//);
          expect(resolved).not.toContain('/api/v1/api/v1');
          expect(resolved).not.toContain('3000//');
        }
      }
    });
  });
});
