import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { LeadsService } from './leads.service.js';
import { LeadStatus } from './enums/lead.enum.js';
import {
  QueryFailedError,
  type DataSource,
  type EntityManager,
  type Repository,
} from 'typeorm';
import type { Lead } from './entities/lead.entity.js';
import type { LeadSource } from './entities/lead-source.entity.js';
import type { Interaction } from './entities/interaction.entity.js';
import type { User } from '../users/entities/user.entity.js';
import { Customer } from '../customers/entities/customer.entity.js';
import { AuditLog } from '../audit/entities/audit-log.entity.js';
import type { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service.js';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import { UserRole, UserStatus } from '../users/enums/user.enum.js';
import { CRM_EVENTS } from '../../infrastructure/rabbitmq/rabbitmq.constants.js';

describe('LeadsService', () => {
  let service: LeadsService;
  let leadsRepository: jest.Mocked<Partial<Repository<Lead>>>;
  let leadSourcesRepository: jest.Mocked<Partial<Repository<LeadSource>>>;
  let interactionsRepository: jest.Mocked<Partial<Repository<Interaction>>>;
  let usersRepository: jest.Mocked<Partial<Repository<User>>>;
  let customersRepository: jest.Mocked<Partial<Repository<Customer>>>;
  let auditLogRepository: jest.Mocked<Partial<Repository<AuditLog>>>;
  let dataSource: jest.Mocked<Partial<DataSource>>;
  let rabbitmqService: jest.Mocked<Partial<RabbitMQService>>;

  const mockSource: LeadSource = {
    id: 'source-123',
    name: 'Website',
    description: 'Company website',
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockLead: Lead = {
    id: 'lead-123',
    firstName: 'John',
    lastName: 'Doe',
    email: 'john.doe@example.com',
    phone: '+1234567890',
    companyName: 'Acme Corp',
    companyWebsite: 'https://acme.com',
    jobTitle: 'VP Sales',
    companySize: 50,
    industry: 'Technology',
    status: LeadStatus.NEW,
    sourceId: 'source-123',
    ownerId: null,
    convertedCustomerId: null,
    convertedBy: null,
    convertedAt: null,
    notes: 'Initial contact',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockUser: User = {
    id: 'user-123',
    name: 'Sales User',
    email: 'sales@example.com',
    passwordHash: 'hashed',
    role: 'SALES' as User['role'],
    status: 'ACTIVE' as User['status'],
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const adminActor: AuthenticatedUser = {
    id: 'user-123',
    name: 'Admin User',
    email: 'admin@example.com',
    role: UserRole.ADMIN,
    status: UserStatus.ACTIVE,
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const mockAdminUser: User = {
    ...mockUser,
    name: 'Admin User',
    email: 'admin@example.com',
    role: UserRole.ADMIN,
  };
  const salesActor: AuthenticatedUser = {
    ...adminActor,
    id: 'sales-123',
    email: 'sales@example.com',
    role: UserRole.SALES,
  };

  const buildLead = (overrides: Partial<Lead> = {}): Lead => ({
    ...mockLead,
    ...overrides,
  });

  const buildCustomer = (overrides: Partial<Customer> = {}): Customer => ({
    id: 'customer-123',
    name: 'John Doe',
    email: 'john.doe@example.com',
    phone: '+1234567890',
    companyName: 'Acme Corp',
    companyWebsite: 'https://acme.com',
    jobTitle: 'VP Sales',
    companySize: 50,
    industry: 'Technology',
    isStrategic: false,
    status: null,
    createdBy: 'user-123',
    updatedBy: null,
    notes: 'Initial contact',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });

  beforeEach(() => {
    leadsRepository = {
      findOne: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
      remove: jest.fn(),
      softRemove: jest.fn(),
      find: jest.fn(),
      createQueryBuilder: jest.fn(),
    };

    leadSourcesRepository = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
    };

    interactionsRepository = { find: jest.fn(), create: jest.fn(), save: jest.fn() };

    usersRepository = {
      findOne: jest.fn(),
    };

    customersRepository = {
      find: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
    };

    auditLogRepository = {
      create: jest.fn(),
      save: jest.fn(),
    };

    const transactionManager = {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === Customer) {
          return customersRepository;
        }
        if (entity === AuditLog) {
          return auditLogRepository;
        }
        return leadsRepository;
      }),
      query: jest.fn().mockResolvedValue([]),
      save: jest
        .fn()
        .mockImplementation((_target: unknown, value?: unknown) =>
          leadsRepository.save!(value as Lead),
        ),
    };

    const transactionMock: jest.Mock = jest.fn(
      (runInTransaction: (manager: EntityManager) => Promise<unknown>) =>
        runInTransaction(transactionManager as unknown as EntityManager),
    );

    dataSource = {
      transaction: transactionMock,
    };

    rabbitmqService = {
      enqueueEvent: jest.fn().mockResolvedValue({ id: 'outbox-123' }),
    };

    service = new LeadsService(
      leadsRepository as Repository<Lead>,
      leadSourcesRepository as Repository<LeadSource>,
      interactionsRepository as Repository<Interaction>,
      usersRepository as Repository<User>,
      customersRepository as Repository<Customer>,
      auditLogRepository as Repository<AuditLog>,
      dataSource as DataSource,
      rabbitmqService as RabbitMQService,
    );
  });

  describe('create', () => {
    it('should successfully create a lead and publish event', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(null);
      (leadSourcesRepository.findOne as jest.Mock).mockResolvedValue(
        mockSource,
      );
      (leadsRepository.create as jest.Mock).mockReturnValue(mockLead);
      (leadsRepository.save as jest.Mock).mockResolvedValue(mockLead);

      const result = await service.create(
        {
          firstName: 'John',
          lastName: 'Doe',
          email: 'john.doe@example.com',
          sourceId: 'source-123',
        },
        adminActor,
      );

      expect(result).toEqual(mockLead);
      expect(leadsRepository.findOne).toHaveBeenCalledWith({
        where: { email: 'john.doe@example.com' },
      });
      expect(leadSourcesRepository.findOne).toHaveBeenCalledWith({
        where: { id: 'source-123' },
      });
      expect(rabbitmqService.enqueueEvent).toHaveBeenCalledWith(
        expect.anything(),
        CRM_EVENTS.LEAD_CREATED,
        { leadId: 'lead-123' },
      );
    });

    it('returns a user-safe conflict when lead email already exists', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(mockLead);

      const error = await service
        .create(
          {
            firstName: 'John',
            email: 'john.doe@example.com',
            sourceId: 'source-123',
          },
          adminActor,
        )
        .then(
          () => null,
          (reason: unknown) => reason,
        );

      expect(error).toBeInstanceOf(ConflictException);
      const conflict = error as ConflictException;
      expect(conflict.getStatus()).toBe(409);
      expect(conflict.getResponse()).toMatchObject({
        message: 'A lead with this email already exists',
      });
      expect(JSON.stringify(conflict.getResponse())).not.toContain(
        mockLead.id,
      );

      expect(leadsRepository.save).not.toHaveBeenCalled();
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should throw ConflictException if duplicate email race condition triggers 23505 QueryFailedError on save', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(null);
      (leadSourcesRepository.findOne as jest.Mock).mockResolvedValue(
        mockSource,
      );
      (leadsRepository.create as jest.Mock).mockReturnValue(mockLead);

      const dbError = new QueryFailedError(
        'INSERT INTO leads...',
        [],
        new Error(
          'duplicate key value violates unique constraint "UQ_leads_email"',
        ),
      );
      (dbError as unknown as { code: string }).code = '23505';
      (leadsRepository.save as jest.Mock).mockRejectedValue(dbError);

      const error = await service
        .create(
          {
            firstName: 'John',
            lastName: 'Doe',
            email: 'john.doe@example.com',
            sourceId: 'source-123',
          },
          adminActor,
        )
        .then(
          () => null,
          (reason: unknown) => reason,
        );

      expect(error).toBeInstanceOf(ConflictException);
      const conflict = error as ConflictException;
      expect(conflict.getStatus()).toBe(409);
      expect(conflict.getResponse()).toMatchObject({
        message: 'A lead with this email already exists',
      });
      expect(JSON.stringify(conflict.getResponse())).not.toContain(
        mockLead.id,
      );

      expect(rabbitmqService.enqueueEvent).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException if sourceId does not exist', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(null);
      (leadSourcesRepository.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.create(
          {
            firstName: 'John',
            email: 'john.doe@example.com',
            sourceId: 'non-existent-source',
          },
          adminActor,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if sourceId is inactive', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(null);
      (leadSourcesRepository.findOne as jest.Mock).mockResolvedValue({
        ...mockSource,
        isActive: false,
      });

      await expect(
        service.create(
          {
            firstName: 'John',
            email: 'john.doe@example.com',
            sourceId: 'source-123',
          },
          adminActor,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw NotFoundException if ownerId does not exist', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(null);
      (leadSourcesRepository.findOne as jest.Mock).mockResolvedValue(
        mockSource,
      );
      (usersRepository.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.create(
          {
            firstName: 'John',
            email: 'john.doe@example.com',
            sourceId: 'source-123',
            ownerId: 'non-existent-user',
          },
          adminActor,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('assigns a Sales-created lead to the authenticated Sales user', async () => {
      const input = {
        firstName: 'Jane',
        email: 'jane@example.com',
        sourceId: 'source-123',
      };
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(null);
      (leadSourcesRepository.findOne as jest.Mock).mockResolvedValue(
        mockSource,
      );
      (usersRepository.findOne as jest.Mock).mockResolvedValue(mockUser);
      (leadsRepository.create as jest.Mock).mockImplementation((data) => data);
      (leadsRepository.save as jest.Mock).mockImplementation((data) => data);

      await service.create(input, salesActor);

      expect(leadsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ ownerId: salesActor.id }),
      );
    });

    it('prevents Sales users from assigning a new lead to another user', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(null);
      (leadSourcesRepository.findOne as jest.Mock).mockResolvedValue(
        mockSource,
      );

      await expect(
        service.create(
          {
            firstName: 'Jane',
            email: 'jane@example.com',
            sourceId: 'source-123',
            ownerId: 'another-user',
          },
          salesActor,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(leadsRepository.save).not.toHaveBeenCalled();
    });
    it('should throw ConflictException if duplicate name triggers 23505 QueryFailedError on save', async () => {
      (leadSourcesRepository.findOne as jest.Mock).mockResolvedValue(null);
      (leadSourcesRepository.create as jest.Mock).mockReturnValue(mockSource);

      const dbError = new QueryFailedError(
        'INSERT INTO lead_sources...',
        [],
        new Error('duplicate key value violates unique constraint'),
      );
      (dbError as unknown as { code: string }).code = '23505';
      (leadSourcesRepository.save as jest.Mock).mockRejectedValue(dbError);

      await expect(service.createSource({ name: 'Website' })).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('findOne', () => {
    it('should return lead when found', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(mockLead);

      const result = await service.findOne('lead-123', adminActor);
      expect(result).toEqual(mockLead);
    });

    it('should throw NotFoundException when lead is not found', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(null);

      await expect(service.findOne('invalid-id', adminActor)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('hides leads owned by another user from Sales users', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(
        buildLead({ ownerId: 'another-user' }),
      );

      await expect(service.findOne('lead-123', salesActor)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('findOneInternal should return lead without actor authorization check', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(
        buildLead({ id: 'lead-123', ownerId: 'another-user' }),
      );

      const result = await service.findOneInternal('lead-123');
      expect(result.id).toBe('lead-123');
    });

    it('scopes Sales lead lists to the authenticated owner', async () => {
      const queryBuilder = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      (leadsRepository.createQueryBuilder as jest.Mock).mockReturnValue(
        queryBuilder,
      );

      await service.findAll({}, salesActor);

      expect(queryBuilder.andWhere).toHaveBeenCalledWith(
        'lead.ownerId = :actorOwnerId',
        { actorOwnerId: salesActor.id },
      );
    });

    it('prevents Sales users from updating a lead owned by someone else', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(
        buildLead({ ownerId: 'another-user' }),
      );

      await expect(
        service.update('lead-123', { firstName: 'Changed' }, salesActor),
      ).rejects.toThrow(NotFoundException);
      expect(leadsRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('soft-deletes a lead without removing its record or related history', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(mockLead);
      (leadsRepository.softRemove as jest.Mock).mockResolvedValue({
        ...mockLead,
        deletedAt: new Date(),
      });

      const result = await service.remove('lead-123', adminActor);

      expect(result).toEqual({
        success: true,
        message: 'Lead has been archived successfully',
      });
      expect(JSON.stringify(result)).not.toContain(mockLead.id);
      expect(leadsRepository.softRemove).toHaveBeenCalledWith(mockLead);
      expect(leadsRepository.remove).not.toHaveBeenCalled();
    });
  });

  describe('convert', () => {
    beforeEach(() => {
      (usersRepository.findOne as jest.Mock).mockResolvedValue(mockAdminUser);
      (customersRepository.create as jest.Mock).mockImplementation(
        (data: Customer) => data,
      );
      (customersRepository.save as jest.Mock).mockImplementation(
        (data: Customer) => Promise.resolve({ ...data, id: 'customer-new' }),
      );
      (leadsRepository.save as jest.Mock).mockImplementation((lead: Lead) =>
        Promise.resolve(lead),
      );
      (auditLogRepository.create as jest.Mock).mockImplementation(
        (data: AuditLog) => data,
      );
      (auditLogRepository.save as jest.Mock).mockResolvedValue({});
    });

    it('should create a new customer and convert a QUALIFIED lead when no customer exists', async () => {
      const qualifiedLead = buildLead({ status: LeadStatus.QUALIFIED });
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(qualifiedLead);
      (customersRepository.find as jest.Mock).mockResolvedValue([]);

      const result = await service.convert('lead-123', adminActor);

      expect(leadsRepository.findOne).toHaveBeenCalledWith({
        where: { id: 'lead-123' },
        lock: { mode: 'pessimistic_write' },
      });
      expect(customersRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { email: 'john.doe@example.com' },
        }),
      );
      expect(customersRepository.create).toHaveBeenCalledWith({
        name: 'John Doe',
        email: 'john.doe@example.com',
        phone: '+1234567890',
        companyName: 'Acme Corp',
        companyWebsite: 'https://acme.com',
        jobTitle: 'VP Sales',
        companySize: 50,
        industry: 'Technology',
        status: null,
        createdBy: 'user-123',
        updatedBy: null,
        notes: 'Initial contact',
      });
      expect(result.customerCreated).toBe(true);
      expect(result.customer.id).toBe('customer-new');

      expect(qualifiedLead.status).toBe(LeadStatus.CONVERTED);
      expect(qualifiedLead.convertedCustomerId).toBe('customer-new');
      expect(qualifiedLead.convertedBy).toBe('user-123');
      expect(qualifiedLead.convertedAt).toBeInstanceOf(Date);
      expect(leadsRepository.save).toHaveBeenCalledWith(qualifiedLead);

      expect(auditLogRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-123',
          action: 'LEAD_CONVERTED',
          entityType: 'Lead',
          entityId: 'lead-123',
          oldValue: expect.objectContaining({ status: LeadStatus.QUALIFIED }),
          newValue: expect.objectContaining({
            status: LeadStatus.CONVERTED,
            convertedCustomerId: 'customer-new',
            convertedBy: 'user-123',
          }),
          metadata: expect.objectContaining({
            customerId: 'customer-new',
            customerCreated: true,
          }),
        }),
      );
    });

    it('should reuse the existing customer with the same email without creating a duplicate', async () => {
      const existingCustomer = buildCustomer({ id: 'customer-existing' });
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(
        buildLead({ status: LeadStatus.QUALIFIED }),
      );
      (customersRepository.find as jest.Mock).mockResolvedValue([
        existingCustomer,
      ]);

      const result = await service.convert('lead-123', adminActor);

      expect(customersRepository.save).not.toHaveBeenCalled();
      expect(customersRepository.create).not.toHaveBeenCalled();
      expect(result.customerCreated).toBe(false);
      expect(result.matchedBy).toBe('EMAIL');
      expect(result.customer.id).toBe('customer-existing');
      expect(result.message).toContain('existing customer');

      expect(leadsRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          status: LeadStatus.CONVERTED,
          convertedCustomerId: 'customer-existing',
          convertedBy: 'user-123',
        }),
      );
      expect(auditLogRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({
            customerId: 'customer-existing',
            customerCreated: false,
            matchedBy: 'EMAIL',
          }),
        }),
      );
    });

    it('should throw BadRequestException when the lead is not QUALIFIED', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(
        buildLead({ status: LeadStatus.NEW }),
      );

      await expect(service.convert('lead-123', adminActor)).rejects.toThrow(
        BadRequestException,
      );

      expect(customersRepository.save).not.toHaveBeenCalled();
      expect(leadsRepository.save).not.toHaveBeenCalled();
      expect(auditLogRepository.save).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when the lead does not exist', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(null);

      await expect(service.convert('missing-lead', adminActor)).rejects.toThrow(
        NotFoundException,
      );

      expect(customersRepository.save).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when the acting user does not exist', async () => {
      (usersRepository.findOne as jest.Mock).mockResolvedValue(null);

      await expect(service.convert('lead-123', adminActor)).rejects.toThrow(
        NotFoundException,
      );

      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when the lead has already been converted', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(
        buildLead({
          status: LeadStatus.CONVERTED,
          convertedCustomerId: 'customer-existing',
        }),
      );

      await expect(service.convert('lead-123', adminActor)).rejects.toThrow(
        ConflictException,
      );

      expect(customersRepository.save).not.toHaveBeenCalled();
      expect(leadsRepository.save).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when duplicate customers exist for the same email', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(
        buildLead({ status: LeadStatus.QUALIFIED }),
      );
      (customersRepository.find as jest.Mock).mockResolvedValue([
        buildCustomer({ id: 'customer-a' }),
        buildCustomer({ id: 'customer-b' }),
      ]);

      await expect(service.convert('lead-123', adminActor)).rejects.toThrow(
        ConflictException,
      );

      expect(customersRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('createInteraction', () => {
    it('records a Lead activity and attributes it to the authenticated Sales user', async () => {
      const lead = buildLead({ ownerId: salesActor.id });
      const occurredAt = '2026-12-26T03:00:00.000Z';
      const activity = { leadId: lead.id, type: 'CALL', channel: 'PHONE', subject: 'Discovery call', content: 'Discussed requirements.', metadata: null, occurredAt: new Date(occurredAt), createdBy: salesActor.id } as Interaction;
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(lead);
      (interactionsRepository.create as jest.Mock).mockReturnValue(activity);
      (interactionsRepository.save as jest.Mock).mockResolvedValue(activity);
      const result = await service.createInteraction(lead.id, { type: 'CALL' as never, channel: ' PHONE ', subject: ' Discovery call ', content: ' Discussed requirements. ', occurredAt }, salesActor);
      expect(result).toBe(activity);
      expect(interactionsRepository.create).toHaveBeenCalledWith(expect.objectContaining({ leadId: lead.id, type: 'CALL', channel: 'PHONE', subject: 'Discovery call', content: 'Discussed requirements.', createdBy: salesActor.id, occurredAt: new Date(occurredAt) }));
      expect(interactionsRepository.save).toHaveBeenCalledWith(activity);
    });
    it('denies Sales activity creation for a Lead owned by another user', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(buildLead({ ownerId: 'other-owner' }));
      await expect(service.createInteraction('lead-123', { type: 'NOTE' as never, content: 'No access' }, salesActor)).rejects.toThrow(NotFoundException);
      expect(interactionsRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('findInteractions', () => {
    it('should return the latest interactions for a lead', async () => {
      const interactions = [
        { id: 'int-1', type: 'NOTE', occurredAt: new Date() },
        { id: 'int-2', type: 'CALL', occurredAt: new Date() },
      ] as Interaction[];

      (leadsRepository.findOne as jest.Mock).mockResolvedValue(buildLead());
      (interactionsRepository.find as jest.Mock).mockResolvedValue(
        interactions,
      );

      const result = await service.findInteractions('lead-123', 20, adminActor);

      expect(result).toEqual(interactions);
      expect(interactionsRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { leadId: 'lead-123' },
          order: { occurredAt: 'DESC' },
          take: 20,
        }),
      );
    });

    it('should cap the limit at 100', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(buildLead());
      (interactionsRepository.find as jest.Mock).mockResolvedValue([]);

      await service.findInteractions('lead-123', 500, adminActor);

      expect(interactionsRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({ take: 100 }),
      );
    });

    it('should throw NotFoundException when the lead does not exist', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.findInteractions('missing-lead', 20, adminActor),
      ).rejects.toThrow(NotFoundException);
    });

    it('should deny Sales access to leads they do not own', async () => {
      (leadsRepository.findOne as jest.Mock).mockResolvedValue(
        buildLead({ ownerId: 'other-owner' }),
      );

      await expect(
        service.findInteractions('lead-123', 20, salesActor),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
