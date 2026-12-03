import { LeadIntelligenceController } from './lead-intelligence.controller.js';
import type { LeadIntelligenceService } from './lead-intelligence.service.js';
import { QualificationStatus } from './enums/lead-intelligence.enum.js';
import { LeadStatus } from '../leads/enums/lead.enum.js';
import type { LeadQualification } from './entities/lead-qualification.entity.js';
import { N8nAuthGuard } from './guards/n8n-auth.guard.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { JwtOrN8nAuthGuard } from '../../common/guards/jwt-or-n8n-auth.guard.js';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import { UserRole, UserStatus } from '../users/enums/user.enum.js';

describe('LeadIntelligenceController', () => {
  let controller: LeadIntelligenceController;
  let service: jest.Mocked<Partial<LeadIntelligenceService>>;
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

  const mockQualification: LeadQualification = {
    id: 'qual-123',
    leadId: 'lead-123',
    workflowRunId: 'wf-run-123',
    status: QualificationStatus.QUALIFIED,
    confidence: 0.92,
    intent: 'HIGH',
    reason: 'Matches ideal customer profile',
    modelProvider: 'openai',
    modelName: 'gpt-4o-mini',
    modelVersion: 'gpt-4o-mini',
    inputSnapshot: {},
    outputSnapshot: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  } as LeadQualification;

  const mockActor: AuthenticatedUser = {
    id: 'user-actor-456',
    name: 'Actor Rep',
    email: 'actor@example.test',
    role: UserRole.SALES,
    status: UserStatus.ACTIVE,
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(() => {
    service = {
      triggerQualification: jest.fn().mockResolvedValue({
        workflowRunId: 'wf-run-123',
        status: 'PENDING',
        message: 'Qualification triggered',
      }),
      handleQualificationCallback: jest.fn().mockResolvedValue({
        qualification: mockQualification,
        leadStatus: LeadStatus.QUALIFIED,
        reviewRequired: false,
      }),
      getQualificationsByLead: jest.fn().mockResolvedValue([mockQualification]),
      getLatestQualification: jest.fn().mockResolvedValue(mockQualification),
      getQualificationByWorkflowRun: jest.fn().mockResolvedValue(mockQualification),
      triggerEnrichment: jest.fn().mockResolvedValue({
        workflowRunId: 'wf-run-123',
        status: 'PENDING',
        message: 'Enrichment triggered',
      }),
      getEnrichmentsByLead: jest.fn().mockResolvedValue([
        {
          id: 'enrich-123',
          leadId: 'lead-123',
          status: 'SUCCESS',
        },
      ]),
      getLatestEnrichment: jest.fn().mockResolvedValue({
        id: 'enrich-123',
        leadId: 'lead-123',
        status: 'SUCCESS',
      }),
      mockEnrichment: jest.fn().mockReturnValue({
        provider: 'mock',
        externalRequestId: 'ext-123',
        company: {
          name: 'Acme Solutions',
          website: 'https://acme.com',
          industry: 'Software & Technology',
          size: 150,
        },
        contact: {
          jobTitle: 'Director of Operations',
          linkedinUrl: 'https://linkedin.com/company/acme',
        },
        rawResponse: {
          source: 'mock-enrichment-v1',
          query: { domain: 'acme.com' },
          timestamp: new Date().toISOString(),
          score: 0.95,
        },
      }),
    };

    controller = new LeadIntelligenceController(
      service as LeadIntelligenceService,
    );
  });

  it('should trigger qualification via service', async () => {
    const result = await controller.triggerQualification(
      'lead-123',
      undefined,
      actor,
    );

    expect(service.triggerQualification).toHaveBeenCalledWith(
      'lead-123',
      undefined,
      actor,
    );
    expect(result.workflowRunId).toBe('wf-run-123');
  });

  it('should pass authenticated actor when triggering qualification', async () => {
    const dto = { userId: 'client-user' };
    await controller.triggerQualification('lead-123', dto, mockActor);

    expect(service.triggerQualification).toHaveBeenCalledWith(
      'lead-123',
      dto,
      mockActor,
    );
  });

  it('should handle callback via service', async () => {
    const dto = {
      leadId: 'lead-123',
      workflowRunId: 'wf-run-123',
      status: QualificationStatus.QUALIFIED,
      confidence: 0.92,
    };
    const result = await controller.handleCallback(dto);

    expect(service.handleQualificationCallback).toHaveBeenCalledWith(dto);
    expect(result.leadStatus).toBe(LeadStatus.QUALIFIED);
    expect(result.reviewRequired).toBe(false);
  });

  it('should get all qualifications for a lead', async () => {
    const result = await controller.getQualifications('lead-123', actor);

    expect(service.getQualificationsByLead).toHaveBeenCalledWith(
      'lead-123',
      actor,
    );
    expect(result).toHaveLength(1);
  });

  it('should get latest qualification for a lead', async () => {
    const result = await controller.getLatestQualification('lead-123', actor);

    expect(service.getLatestQualification).toHaveBeenCalledWith(
      'lead-123',
      actor,
    );
    expect(result?.id).toBe('qual-123');
  });

  it('should get qualification for the exact workflow run', async () => {
    const result = await controller.getQualificationByWorkflowRun(
      'lead-123',
      'wf-run-123',
      actor,
    );

    expect(service.getQualificationByWorkflowRun).toHaveBeenCalledWith(
      'lead-123',
      'wf-run-123',
      actor,
    );
    expect(result?.workflowRunId).toBe('wf-run-123');
  });

  it('should return mock enrichment data via service', () => {
    const result = controller.mockEnrichment(
      'acme.com',
      'john@acme.com',
      'mock',
      undefined,
    );

    expect(service.mockEnrichment).toHaveBeenCalledWith({
      domain: 'acme.com',
      email: 'john@acme.com',
      provider: 'mock',
      fail: undefined,
    });
    expect(result).toHaveProperty('company');
    expect(result.company.name).toBe('Acme Solutions');
  });

  it('should trigger enrichment via service', async () => {
    const result = await controller.triggerEnrichment(
      'lead-123',
      undefined,
      actor,
    );

    expect(service.triggerEnrichment).toHaveBeenCalledWith(
      'lead-123',
      undefined,
      actor,
    );
    expect(result.workflowRunId).toBe('wf-run-123');
  });

  it('should get all enrichments for a lead', async () => {
    const result = await controller.getEnrichments('lead-123', actor);

    expect(service.getEnrichmentsByLead).toHaveBeenCalledWith(
      'lead-123',
      actor,
    );
    expect(result).toHaveLength(1);
  });

  it('should get latest enrichment for a lead', async () => {
    const result = await controller.getLatestEnrichment('lead-123', actor);

    expect(service.getLatestEnrichment).toHaveBeenCalledWith('lead-123', actor);
    expect(result?.id).toBe('enrich-123');
  });

  describe('Authorization and Route Metadata', () => {
    /* eslint-disable @typescript-eslint/unbound-method */
    it('should protect triggerQualification endpoint with JwtAuthGuard metadata', () => {
      const guards = Reflect.getMetadata(
        '__guards__',
        LeadIntelligenceController.prototype.triggerQualification,
      );
      expect(guards).toBeDefined();
      expect(guards).toContain(JwtAuthGuard);
    });

    it('should protect triggerEnrichment endpoint with JwtAuthGuard metadata', () => {
      const guards = Reflect.getMetadata(
        '__guards__',
        LeadIntelligenceController.prototype.triggerEnrichment,
      );
      expect(guards).toBeDefined();
      expect(guards).toContain(JwtAuthGuard);
    });

    it('should protect handleCallback endpoint with N8nAuthGuard metadata', () => {
      const guards = Reflect.getMetadata(
        '__guards__',
        LeadIntelligenceController.prototype.handleCallback,
      );
      expect(guards).toBeDefined();
      expect(guards).toContain(N8nAuthGuard);
    });

    it('should protect mockEnrichment endpoint with JwtOrN8nAuthGuard metadata', () => {
      const guards = Reflect.getMetadata(
        '__guards__',
        LeadIntelligenceController.prototype.mockEnrichment,
      );
      expect(guards).toBeDefined();
      expect(guards).toContain(JwtOrN8nAuthGuard);
    });

    it('should configure dual route paths for handleCallback endpoint', () => {
      const path = Reflect.getMetadata(
        'path',
        LeadIntelligenceController.prototype.handleCallback,
      );
      expect(path).toEqual([
        'qualification/callback',
        '/internal/n8n/lead-qualification/callback',
      ]);
    });
    /* eslint-enable @typescript-eslint/unbound-method */
  });
});
