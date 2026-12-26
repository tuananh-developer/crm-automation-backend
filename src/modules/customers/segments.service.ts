import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { Customer } from './entities/customer.entity.js';
import { Segment } from './entities/segment.entity.js';
import { CustomerSegment } from './entities/customer-segment.entity.js';
import { User } from '../users/entities/user.entity.js';
import {
  CreateSegmentDto,
  EvaluateSegmentBulkDto,
  EvaluateSegmentDto,
  QuerySegmentDto,
  UpdateSegmentDto,
} from './dto/index.js';
import { SegmentResponseDto } from './dto/segment-response.dto.js';
import {
  EvaluateSegmentBulkResponseDto,
  EvaluateSegmentResponseDto,
} from './dto/segment-response.dto.js';
import { CustomerResponseDto } from './dto/customer-response.dto.js';
import { CustomerMapper } from './mappers/customer.mapper.js';
import { SegmentMapper } from './mappers/segment.mapper.js';
import { PaginatedResponseDto } from '../../common/index.js';
import { SegmentAssignmentType } from './enums/customer.enum.js';
import { WorkflowRun } from '../workflow/entities/workflow-run.entity.js';
import { WorkflowStatus } from '../workflow/enums/workflow.enum.js';
import { SegmentWorkflowCallbackDto } from './dto/segment-workflow-callback.dto.js';
import { UserRole } from '../users/enums/user.enum.js';
import { N8nWorkflowDispatchService } from '../t12-workflows/n8n-workflow-dispatch.service.js';
import { isPostgresUniqueViolation } from '../../common/utils/idempotency.util.js';

@Injectable()
export class SegmentsService {
  private readonly callbackLocks = new Map<string, Promise<unknown>>();

  constructor(
    @InjectRepository(Customer)
    private readonly customersRepository: Repository<Customer>,

    @InjectRepository(Segment)
    private readonly segmentsRepository: Repository<Segment>,

    @InjectRepository(CustomerSegment)
    private readonly customerSegmentsRepository: Repository<CustomerSegment>,

    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,

    @InjectRepository(WorkflowRun)
    private readonly workflowRunRepository: Repository<WorkflowRun>,

    @Optional()
    private readonly dataSource?: DataSource,

    @Optional()
    private readonly configService?: ConfigService,

    @Optional()
    private readonly dispatcher?: N8nWorkflowDispatchService,
  ) {}

  async create(
    dto: CreateSegmentDto,
    actor: AuthenticatedUser,
  ): Promise<SegmentResponseDto> {
    const user = await this.usersRepository.findOne({
      where: { id: actor.id },
    });

    if (!user) {
      throw new NotFoundException(`User with ID '${actor.id}' not found`);
    }

    const existing = await this.segmentsRepository.findOne({
      where: { name: dto.name },
    });

    if (existing) {
      throw new ConflictException(
        `Segment with name '${dto.name}' already exists`,
      );
    }

    const segment = this.segmentsRepository.create({
      name: dto.name,
      description: dto.description ?? null,
      criteria: dto.criteria,
      isActive: dto.isActive ?? true,
      createdBy: actor.id,
      updatedBy: null,
    });

    const saved = await this.segmentsRepository.save(segment);

    saved.creator = user;
    saved.updater = null;
    return SegmentMapper.toResponseDto(saved);
  }

  async findAll(
    query: QuerySegmentDto,
    actor?: AuthenticatedUser,
  ): Promise<PaginatedResponseDto<SegmentResponseDto>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const qb = this.segmentsRepository
      .createQueryBuilder('segment')
      .leftJoinAndSelect('segment.creator', 'creator')
      .leftJoinAndSelect('segment.updater', 'updater');

    if (query.search) {
      qb.andWhere(
        '(LOWER(segment.name) LIKE LOWER(:search) OR LOWER(segment.description) LIKE LOWER(:search))',
        { search: `%${query.search}%` },
      );
    }

    if (query.isActive !== undefined) {
      qb.andWhere('segment.isActive = :isActive', {
        isActive: query.isActive,
      });
    }

    qb.orderBy('segment.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    const [data, total] = await qb.getManyAndCount();

    let countMap = new Map<string, number>();

    if (data.length > 0) {
      const segmentIds = data.map((s) => s.id);
      const countQuery = this.customerSegmentsRepository
        .createQueryBuilder('cs')
        .select('cs.segmentId', 'segmentId')
        .addSelect('COUNT(*)', 'count')
        .where('cs.segmentId IN (:...segmentIds)', { segmentIds });
      if (actor?.role === UserRole.SALES) {
        countQuery
          .leftJoin('cs.customer', 'countedCustomer')
          .andWhere('countedCustomer.createdBy = :actorId', {
            actorId: actor.id,
          });
      }
      const counts = await countQuery
        .groupBy('cs.segmentId')
        .getRawMany<{ segmentId: string; count: string }>();

      countMap = new Map(counts.map((c) => [c.segmentId, Number(c.count)]));
    }

    const dataWithCount = data.map((segment) =>
      Object.assign(segment, {
        customerCount: countMap.get(segment.id) ?? 0,
      }),
    );

    return {
      data: SegmentMapper.toResponseDtoArray(dataWithCount),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(
    id: string,
    actor: AuthenticatedUser,
  ): Promise<SegmentResponseDto> {
    const segment = await this.segmentsRepository.findOne({
      where: { id },
      relations: {
        creator: true,
        updater: true,
      },
    });

    if (!segment) {
      throw new NotFoundException(`Segment with ID '${id}' not found`);
    }

    const customerCount = await this.customerSegmentsRepository.count({
      where:
        actor.role === UserRole.SALES
          ? { segmentId: id, customer: { createdBy: actor.id } }
          : { segmentId: id },
    });

    return SegmentMapper.toResponseDto(
      Object.assign(segment, { customerCount }),
    );
  }

  async update(
    id: string,
    dto: UpdateSegmentDto,
    actor: AuthenticatedUser,
  ): Promise<SegmentResponseDto> {
    const segment = await this.segmentsRepository.findOne({
      where: { id },
      relations: {
        creator: true,
        updater: true,
      },
    });

    if (!segment) {
      throw new NotFoundException(`Segment with ID '${id}' not found`);
    }

    if (dto.name && dto.name !== segment.name) {
      const existing = await this.segmentsRepository.findOne({
        where: { name: dto.name },
      });

      if (existing && existing.id !== id) {
        throw new ConflictException(
          `Segment with name '${dto.name}' already exists`,
        );
      }
    }

    const updater = await this.usersRepository.findOne({
      where: { id: actor.id },
    });
    if (!updater) {
      throw new NotFoundException(`User with ID '${actor.id}' not found`);
    }
    segment.updatedBy = actor.id;

    if (dto.name !== undefined) {
      segment.name = dto.name;
    }

    if (dto.description !== undefined) {
      segment.description = dto.description ?? null;
    }

    if (dto.criteria !== undefined) {
      segment.criteria = dto.criteria;
    }

    if (dto.isActive !== undefined) {
      segment.isActive = dto.isActive;
    }

    const saved = await this.segmentsRepository.save(segment);

    saved.creator = segment.creator;
    saved.updater = updater;
    return SegmentMapper.toResponseDto(saved);
  }

  async remove(id: string, actor: AuthenticatedUser) {
    if (actor.role !== UserRole.ADMIN) {
      throw new NotFoundException(`Segment with ID '${id}' not found`);
    }
    const segment = await this.segmentsRepository.findOne({
      where: { id },
    });

    if (!segment) {
      throw new NotFoundException(`Segment with ID '${id}' not found`);
    }

    await this.customerSegmentsRepository.delete({ segmentId: id });
    await this.segmentsRepository.remove(segment);

    return {
      message: 'Segment deleted successfully',
      id,
    };
  }

  async getCustomers(
    segmentId: string,
    query: QuerySegmentDto,
    actor?: AuthenticatedUser,
  ): Promise<PaginatedResponseDto<CustomerResponseDto>> {
    await this.ensureSegmentExists(segmentId);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const qb = this.customerSegmentsRepository
      .createQueryBuilder('assignment')
      .leftJoinAndSelect('assignment.customer', 'customer')
      .leftJoinAndSelect('customer.creator', 'customerCreator')
      .leftJoinAndSelect('customer.updater', 'customerUpdater')
      .leftJoinAndSelect('assignment.segment', 'segment')
      .where('assignment.segmentId = :segmentId', { segmentId });

    if (query.search) {
      qb.andWhere(
        '(LOWER(customer.name) LIKE LOWER(:search) OR LOWER(customer.email) LIKE LOWER(:search) OR LOWER(customer.companyName) LIKE LOWER(:search))',
        { search: `%${query.search}%` },
      );
    }
    if (actor?.role === UserRole.SALES) {
      qb.andWhere('customer.createdBy = :actorId', { actorId: actor.id });
    }

    qb.orderBy('customer.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    const [data, total] = await qb.getManyAndCount();

    const customers = data.flatMap((assignment) =>
      assignment.customer ? [assignment.customer] : [],
    );

    return {
      data: CustomerMapper.toResponseDtoArray(customers),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
  async evaluateCustomer(
    segmentId: string,
    dto: EvaluateSegmentDto,
    actor: AuthenticatedUser,
  ): Promise<EvaluateSegmentResponseDto> {
    await this.ensureSegmentExists(segmentId);
    const segment = await this.getSegmentForEvaluation(segmentId);
    const customer = await this.customersRepository.findOne({
      where: { id: dto.customerId },
      relations: {
        convertedLeads: {
          scores: true,
        },
      },
    });

    if (!customer) {
      throw new NotFoundException(
        `Customer with ID '${dto.customerId}' not found`,
      );
    }
    this.assertCustomerAccess(customer, actor);

    const aiConfig =
      dto.assignmentType === SegmentAssignmentType.AI
        ? this.resolveAiConfig()
        : null;
    if (dto.assignmentType === SegmentAssignmentType.AI && !aiConfig) {
      throw new BadRequestException(
        'AI segmentation is not configured for this backend',
      );
    }

    const evaluation = aiConfig
      ? await this.evaluateWithAi(segment, customer, aiConfig)
      : this.evaluateRule(segment, customer);

    const existing = await this.customerSegmentsRepository.findOne({
      where: {
        customerId: customer.id,
        segmentId: segment.id,
      },
    });

    if (evaluation.matched) {
      const assignment = existing ?? this.customerSegmentsRepository.create();

      assignment.customerId = customer.id;
      assignment.segmentId = segment.id;
      assignment.assignmentType = dto.assignmentType;
      assignment.confidence = evaluation.confidence;
      assignment.assignedReason = evaluation.reason;
      assignment.assignedAt = new Date();
      assignment.assignedBy = actor.id;

      const saved = await this.customerSegmentsRepository.save(assignment);

      return {
        customerId: customer.id,
        customerName: customer.name,
        segmentId: segment.id,
        segmentName: segment.name,
        assignmentType: saved.assignmentType,
        confidence: saved.confidence as number,
        assignmentReason: saved.assignedReason as string,
        assignedAt: saved.assignedAt,
        assignedBy: saved.assignedBy,
        status: 'COMPLETED',
        matched: true,
      };
    }

    if (existing) {
      await this.customerSegmentsRepository.remove(existing);
    }

    return {
      customerId: customer.id,
      customerName: customer.name,
      segmentId: segment.id,
      segmentName: segment.name,
      assignmentType: dto.assignmentType,
      confidence: evaluation.confidence,
      assignmentReason: evaluation.reason,
      assignedAt: new Date(),
      assignedBy: actor.id,
      status: 'COMPLETED',
      matched: false,
    };
  }
  async evaluateAll(
    segmentId: string,
    dto: EvaluateSegmentBulkDto,
    actor?: AuthenticatedUser,
  ): Promise<EvaluateSegmentBulkResponseDto> {
    const segment = await this.getSegmentForEvaluation(segmentId);

    const aiConfig =
      dto.assignmentType === SegmentAssignmentType.AI
        ? this.resolveAiConfig()
        : null;
    if (dto.assignmentType === SegmentAssignmentType.AI && !aiConfig) {
      throw new BadRequestException(
        'AI segmentation is not configured for this backend',
      );
    }

    const relations = {
      convertedLeads: {
        scores: true,
      },
    };
    const customerIds =
      dto.customerIds === undefined ? undefined : [...new Set(dto.customerIds)];
    const customers =
      customerIds === undefined
        ? await this.customersRepository.find({
            ...(actor?.role === UserRole.SALES
              ? { where: { createdBy: actor.id } }
              : {}),
            relations,
          })
        : customerIds.length === 0
          ? []
          : await this.customersRepository.find({
              where: customerIds.map((id) =>
                actor?.role === UserRole.SALES
                  ? { id, createdBy: actor.id }
                  : { id },
              ),
              relations,
            });

    if (customerIds && customers.length !== customerIds.length) {
      throw new NotFoundException('One or more customers were not found');
    }

    const BATCH_SIZE = 50;
    let matched = 0;

    for (let i = 0; i < customers.length; i += BATCH_SIZE) {
      const batch = customers.slice(i, i + BATCH_SIZE);
      const customerIdsInBatch = batch.map((customer) => customer.id);

      const existingAssignments = await this.customerSegmentsRepository.find({
        where: {
          segmentId: segment.id,
          customerId: In(customerIdsInBatch),
        },
      });
      const existingMap = new Map(
        existingAssignments.map((assignment) => [
          assignment.customerId,
          assignment,
        ]),
      );

      const toSave: CustomerSegment[] = [];
      const toRemove: CustomerSegment[] = [];

      const evaluations: Array<{
        customer: Customer;
        evaluation: { matched: boolean; confidence: number; reason: string };
      }> = [];

      if (aiConfig) {
        const AI_CONCURRENCY = 5;
        for (let idx = 0; idx < batch.length; idx += AI_CONCURRENCY) {
          const chunk = batch.slice(idx, idx + AI_CONCURRENCY);
          const chunkResults = await Promise.all(
            chunk.map(async (customer) => ({
              customer,
              evaluation: await this.evaluateWithAi(
                segment,
                customer,
                aiConfig,
              ),
            })),
          );
          evaluations.push(...chunkResults);
        }
      } else {
        for (const customer of batch) {
          evaluations.push({
            customer,
            evaluation: this.evaluateRule(segment, customer),
          });
        }
      }

      for (const { customer, evaluation } of evaluations) {
        const existing = existingMap.get(customer.id);

        if (evaluation.matched) {
          matched++;

          const assignment =
            existing ?? this.customerSegmentsRepository.create();

          assignment.customerId = customer.id;
          assignment.segmentId = segment.id;
          assignment.assignmentType = dto.assignmentType;
          assignment.confidence = evaluation.confidence;
          assignment.assignedReason = evaluation.reason;
          assignment.assignedAt = new Date();
          assignment.assignedBy = actor?.id ?? segment.createdBy;

          toSave.push(assignment);
        } else if (existing) {
          toRemove.push(existing);
        }
      }

      if (toSave.length > 0) {
        await this.customerSegmentsRepository.save(toSave);
      }
      if (toRemove.length > 0) {
        await this.customerSegmentsRepository.remove(toRemove);
      }
    }

    return {
      status: 'COMPLETED',
      total: customers.length,
      processed: customers.length,
      matched,
      message: `Evaluated ${customers.length} customer(s)`,
    };
  }
  private async ensureSegmentExists(id: string) {
    const segment = await this.segmentsRepository.findOne({
      where: { id },
    });

    if (!segment) {
      throw new NotFoundException(`Segment with ID '${id}' not found`);
    }

    return segment;
  }

  private assertCustomerAccess(
    customer: Customer,
    actor: AuthenticatedUser,
  ): void {
    if (actor.role === UserRole.SALES && customer.createdBy !== actor.id) {
      throw new NotFoundException(
        `Customer with ID '${customer.id}' not found`,
      );
    }
  }

  private async getSegmentForEvaluation(id: string) {
    const segment = await this.segmentsRepository.findOne({
      where: { id },
    });

    if (!segment) {
      throw new NotFoundException(`Segment with ID '${id}' not found`);
    }

    if (!segment.isActive) {
      throw new BadRequestException(`Segment '${segment.name}' is inactive`);
    }

    if (!segment.criteria) {
      throw new BadRequestException(
        `Segment '${segment.name}' has no criteria`,
      );
    }

    return segment;
  }

  private evaluateRule(
    segment: Segment,
    customer: Customer,
  ): {
    matched: boolean;
    confidence: number;
    reason: string;
  } {
    const criteria = segment.criteria as {
      logic?: 'AND' | 'OR';
      conditions?: Array<{
        id: string;
        field: string;
        operator: string;
        value: string;
      }>;
      minConfidence?: number | null;
    };

    const conditions = criteria.conditions ?? [];

    if (!conditions.length) {
      return {
        matched: false,
        confidence: 0,
        reason: 'Segment has no conditions',
      };
    }

    const results: boolean[] = [];
    const reasons: string[] = [];

    for (const condition of conditions) {
      const actualValue = this.getCustomerFieldValue(customer, condition.field);

      const matched = this.compareValue(
        actualValue,
        condition.operator,
        condition.value,
      );

      results.push(matched);

      reasons.push(
        `${condition.field} ${condition.operator} ${condition.value} => ${matched ? 'matched' : 'not matched'}`,
      );
    }

    const matched =
      criteria.logic === 'OR' ? results.some(Boolean) : results.every(Boolean);

    return {
      matched,
      confidence: matched ? 1 : 0,
      reason: reasons.join('; '),
    };
  }

  private resolveAiConfig(): {
    provider: string;
    model: string;
    apiKey: string;
    baseUrl: string;
    format: 'openai' | 'anthropic';
  } | null {
    const get = (key: string): string =>
      this.configService?.get<string>(key)?.trim() ?? '';

    const aliases: Record<string, string> = {
      google: 'gemini',
      claude: 'anthropic',
    };
    const providerKeys: Record<string, string> = {
      openrouter: get('OPENROUTER_API_KEY'),
      openai: get('OPENAI_API_KEY'),
      gemini: get('GEMINI_API_KEY'),
      deepseek: get('DEEPSEEK_API_KEY'),
      anthropic: get('ANTHROPIC_API_KEY'),
    };
    const configuredKeys = Object.entries(providerKeys).filter(
      ([, value]) => value.length > 0,
    );
    const configuredProvider = get('AI_PROVIDER').toLowerCase();
    const customApiKey = get('AI_API_KEY');

    const provider =
      aliases[configuredProvider] ||
      configuredProvider ||
      (customApiKey
        ? 'custom'
        : configuredKeys.length === 1
          ? configuredKeys[0][0]
          : '');
    if (!provider) {
      return null;
    }

    const apiKey = customApiKey || providerKeys[provider] || '';
    const model =
      get('AI_MODEL') || (provider === 'gemini' ? get('GEMINI_MODEL') : '');
    if (!apiKey || !model) {
      return null;
    }

    const formatRaw = (
      get('AI_API_FORMAT') ||
      (provider === 'anthropic' ? 'anthropic' : 'openai')
    ).toLowerCase();
    if (formatRaw !== 'openai' && formatRaw !== 'anthropic') {
      return null;
    }

    const defaultBases: Record<string, string> = {
      openrouter: 'https://openrouter.ai/api/v1',
      openai: 'https://api.openai.com/v1',
      gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
      deepseek: 'https://api.deepseek.com',
      anthropic: 'https://api.anthropic.com/v1',
    };
    const baseUrl = (
      get('AI_BASE_URL') ||
      defaultBases[provider] ||
      ''
    ).replace(/\/+$/, '');
    if (!baseUrl) {
      return null;
    }

    return {
      provider,
      model,
      apiKey,
      baseUrl,
      format: formatRaw,
    };
  }

  private async evaluateWithAi(
    segment: Segment,
    customer: Customer,
    aiConfig: {
      provider: string;
      model: string;
      apiKey: string;
      baseUrl: string;
      format: 'openai' | 'anthropic';
    },
  ): Promise<{ matched: boolean; confidence: number; reason: string }> {
    const systemPrompt =
      'You are a CRM customer segmentation evaluator. Decide whether the customer belongs to the segment using ONLY the provided segment definition and customer data. Return ONLY a valid JSON object: {"matched": boolean, "confidence": number (0..1), "reason": string}. Do not include markdown fences or extra text.';

    const customerSnapshot = {
      id: customer.id,
      name: customer.name,
      companyName: customer.companyName ?? null,
      jobTitle: customer.jobTitle ?? null,
      industry: customer.industry ?? null,
      companySize: customer.companySize ?? null,
      status: customer.status ?? null,
      isStrategic: customer.isStrategic,
      convertedLeadsCount: customer.convertedLeads?.length ?? 0,
    };

    const userPrompt = JSON.stringify({
      segment: {
        id: segment.id,
        name: segment.name,
        description: segment.description ?? null,
        criteria: segment.criteria,
      },
      customer: customerSnapshot,
    });

    const endpoint =
      aiConfig.baseUrl +
      (aiConfig.format === 'anthropic' ? '/messages' : '/chat/completions');
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${aiConfig.apiKey}`,
    };
    if (aiConfig.format === 'anthropic') {
      headers['x-api-key'] = aiConfig.apiKey;
      headers['anthropic-version'] =
        this.configService?.get<string>('ANTHROPIC_VERSION')?.trim() ||
        '2023-06-01';
    }

    const body =
      aiConfig.format === 'anthropic'
        ? {
            model: aiConfig.model,
            max_tokens: 1024,
            system: systemPrompt,
            messages: [{ role: 'user', content: userPrompt }],
          }
        : {
            model: aiConfig.model,
            temperature: 0.1,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          };

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
    } catch (error) {
      throw new BadGatewayException(
        `AI segmentation request failed: ${error instanceof Error ? error.message : 'network error'}`,
      );
    }

    if (!response.ok) {
      throw new BadGatewayException(
        `AI segmentation provider returned HTTP ${response.status}`,
      );
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      content?: Array<{ text?: string }>;
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText =
      payload.choices?.[0]?.message?.content ??
      payload.content?.[0]?.text ??
      payload.candidates?.[0]?.content?.parts?.[0]?.text ??
      '';

    const cleaned = rawText
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    let parsed: {
      matched?: unknown;
      confidence?: unknown;
      reason?: unknown;
    };
    try {
      parsed = JSON.parse(cleaned) as {
        matched?: unknown;
        confidence?: unknown;
        reason?: unknown;
      };
    } catch {
      throw new BadGatewayException(
        'AI segmentation provider returned invalid JSON',
      );
    }

    if (typeof parsed.matched !== 'boolean') {
      throw new BadGatewayException(
        'AI segmentation provider returned missing matched boolean',
      );
    }

    const rawConfidence = Number(parsed.confidence);
    const confidence = Number.isFinite(rawConfidence)
      ? Math.min(1, Math.max(0, rawConfidence))
      : parsed.matched
        ? 0.75
        : 0.25;
    const reason =
      typeof parsed.reason === 'string' && parsed.reason.trim().length > 0
        ? parsed.reason.trim()
        : 'AI segmentation evaluation';

    return {
      matched: parsed.matched,
      confidence,
      reason,
    };
  }

  private getCustomerFieldValue(
    customer: Customer,
    field: string,
  ): string | number | null {
    switch (field) {
      case 'industry':
        return customer.industry;

      case 'companySize':
        return customer.companySize;

      case 'companyName':
        return customer.companyName;

      case 'jobTitle':
        return customer.jobTitle;

      case 'status':
        return customer.status;

      case 'email':
        return customer.email;

      case 'score':
        return this.getLatestLeadScore(customer);

      default:
        return null;
    }
  }

  private getLatestLeadScore(customer: Customer): number | null {
    const convertedLeads = customer.convertedLeads ?? [];
    let latestScore: number | null = null;
    let latestCreatedAt: Date | null = null;

    for (const lead of convertedLeads) {
      for (const score of lead.scores ?? []) {
        if (latestCreatedAt === null || score.createdAt > latestCreatedAt) {
          latestCreatedAt = score.createdAt;
          latestScore = Number(score.score);
        }
      }
    }

    return latestScore;
  }

  private compareValue(
    actualValue: string | number | null,
    operator: string,
    expectedValue: string,
  ): boolean {
    if (actualValue === null || actualValue === undefined) {
      return false;
    }

    const actualString = String(actualValue);
    const expectedString = String(expectedValue);

    const actualNumber = Number(actualValue);
    const expectedNumber = Number(expectedValue);

    switch (operator) {
      case 'equals':
        return actualString.toLowerCase() === expectedString.toLowerCase();

      case 'not_equals':
        return actualString.toLowerCase() !== expectedString.toLowerCase();

      case 'contains':
        return actualString
          .toLowerCase()
          .includes(expectedString.toLowerCase());

      case 'greater_than':
        return (
          Number.isFinite(actualNumber) &&
          Number.isFinite(expectedNumber) &&
          actualNumber > expectedNumber
        );

      case 'greater_than_or_equal':
        return (
          Number.isFinite(actualNumber) &&
          Number.isFinite(expectedNumber) &&
          actualNumber >= expectedNumber
        );

      case 'less_than':
        return (
          Number.isFinite(actualNumber) &&
          Number.isFinite(expectedNumber) &&
          actualNumber < expectedNumber
        );

      case 'less_than_or_equal':
        return (
          Number.isFinite(actualNumber) &&
          Number.isFinite(expectedNumber) &&
          actualNumber <= expectedNumber
        );

      default:
        return false;
    }
  }

  async createWorkflowRun(
    segmentId: string,
    idempotencyKey: string,
  ): Promise<{ workflowRunId: string; status: string }> {
    if (!idempotencyKey.trim()) {
      throw new BadRequestException('Idempotency-Key header is required');
    }

    const existingRun = await this.workflowRunRepository.findOne({
      where: { idempotencyKey },
    });
    if (existingRun) {
      if (existingRun.inputPayload?.segmentId !== segmentId) {
        throw new ConflictException(
          'Idempotency key is already associated with another segment',
        );
      }
      return {
        workflowRunId: existingRun.id,
        status: existingRun.status,
      };
    }

    const segment = await this.segmentsRepository.findOne({
      where: { id: segmentId },
    });
    if (!segment) {
      throw new NotFoundException(`Segment '${segmentId}' not found`);
    }

    const workflowRun = this.workflowRunRepository.create({
      workflowName: 'WF07_CUSTOMER_SEGMENTATION',
      status: WorkflowStatus.RUNNING,
      idempotencyKey,
      inputPayload: {
        segmentId,
        segmentName: segment.name,
        requestedAt: new Date().toISOString(),
      } as Record<string, any>,
      outputPayload: null,
      startedAt: new Date(),
    });

    let savedRun: WorkflowRun;
    try {
      savedRun = await this.workflowRunRepository.save(workflowRun);
    } catch (error) {
      const concurrentRun = await this.workflowRunRepository.findOne({
        where: { idempotencyKey },
      });
      if (!concurrentRun) {
        throw error;
      }
      if (concurrentRun.inputPayload?.segmentId !== segmentId) {
        throw new ConflictException(
          'Idempotency key is already associated with another segment',
        );
      }
      savedRun = concurrentRun;
    }

    return {
      workflowRunId: savedRun.id,
      status: savedRun.status,
    };
  }

  async triggerSegmentWorkflow(
    segmentId: string,
    actor: AuthenticatedUser,
    clientProvidedKey?: string,
  ): Promise<{
    message: string;
    workflowRunId: string;
    status: WorkflowStatus;
  }> {
    const segment = await this.segmentsRepository.findOne({
      where: { id: segmentId },
    });
    if (!segment) {
      throw new NotFoundException(`Segment '${segmentId}' not found`);
    }
    if (actor.role === UserRole.SALES && segment.createdBy !== actor.id) {
      throw new NotFoundException(`Segment '${segmentId}' not found`);
    }
    if (!segment.isActive) {
      throw new BadRequestException(
        'Cannot run WF07 on an inactive segment. Activate the segment first.',
      );
    }

    const n8nApiKey =
      this.configService?.get<string>('N8N_API_KEY') ||
      this.configService?.get<string>('N8N_WEBHOOK_SECRET');

    if (!n8nApiKey) {
      throw new InternalServerErrorException(
        'Webhook authentication secret (N8N_API_KEY / N8N_WEBHOOK_SECRET) is not configured',
      );
    }

    const trimmedKey =
      typeof clientProvidedKey === 'string' ? clientProvidedKey.trim() : '';
    if (!trimmedKey) {
      throw new BadRequestException(
        'Idempotency-Key header is required and cannot be empty',
      );
    }
    if (trimmedKey.length > 120) {
      throw new BadRequestException(
        'Idempotency-Key header must be at most 120 characters',
      );
    }

    const idempotencyKey = `wf07:${actor.id}:${segment.id}:${trimmedKey}`;
    const dispatcher = this.dispatcher ?? new N8nWorkflowDispatchService();

    let savedRun: WorkflowRun;
    if (this.dataSource) {
      try {
        savedRun = await this.dataSource.transaction(async (manager) => {
          const workflowRunsRepo = manager.getRepository(WorkflowRun);
          const existingRun = await workflowRunsRepo.findOne({
            where: { idempotencyKey },
          });
          if (existingRun) {
            if (existingRun.workflowName !== 'WF07_CUSTOMER_SEGMENTATION') {
              throw new ConflictException(
                `Idempotency key is already used by another workflow: ${existingRun.workflowName}`,
              );
            }
            return existingRun;
          }

          const workflowRun = workflowRunsRepo.create({
            workflowName: 'WF07_CUSTOMER_SEGMENTATION',
            triggeredByUserId: actor.id,
            status: WorkflowStatus.PENDING,
            startedAt: new Date(),
            idempotencyKey,
            inputPayload: {
              segmentId: segment.id,
              segmentName: segment.name,
              ownerId: segment.createdBy,
              triggeredByUserId: actor.id,
              requestedAt: new Date().toISOString(),
            },
            outputPayload: null,
          });

          const run = await workflowRunsRepo.save(workflowRun);

          await dispatcher.enqueue(
            manager,
            'N8N_WF07_WEBHOOK_URL',
            'wf07-customer-segmentation',
            {
              segmentId: segment.id,
              segmentName: segment.name,
              ownerId: segment.createdBy,
              criteria: segment.criteria,
              isActive: segment.isActive,
              workflowRunId: run.id,
              triggeredByUserId: actor.id,
              timestamp: new Date().toISOString(),
            },
          );

          return run;
        });
      } catch (error) {
        if (!isPostgresUniqueViolation(error)) {
          throw error;
        }
        const concurrentRun = await this.workflowRunRepository.findOne({
          where: { idempotencyKey },
        });
        if (!concurrentRun) {
          throw error;
        }
        if (concurrentRun.workflowName !== 'WF07_CUSTOMER_SEGMENTATION') {
          throw new ConflictException(
            `Idempotency key is already used by another workflow: ${concurrentRun.workflowName}`,
          );
        }
        savedRun = concurrentRun;
      }
    } else {
      const existingRun = await this.workflowRunRepository.findOne({
        where: { idempotencyKey },
      });
      if (existingRun) {
        if (existingRun.workflowName !== 'WF07_CUSTOMER_SEGMENTATION') {
          throw new ConflictException(
            `Idempotency key is already used by another workflow: ${existingRun.workflowName}`,
          );
        }
        savedRun = existingRun;
      } else {
        const workflowRun = this.workflowRunRepository.create({
          workflowName: 'WF07_CUSTOMER_SEGMENTATION',
          triggeredByUserId: actor.id,
          status: WorkflowStatus.PENDING,
          startedAt: new Date(),
          idempotencyKey,
          inputPayload: {
            segmentId: segment.id,
            segmentName: segment.name,
            ownerId: segment.createdBy,
            triggeredByUserId: actor.id,
            requestedAt: new Date().toISOString(),
          },
          outputPayload: null,
        });
        savedRun = await this.workflowRunRepository.save(workflowRun);
      }
    }

    return {
      message: 'WF07 customer segmentation workflow queued',
      workflowRunId: savedRun.id,
      status: savedRun.status,
    };
  }

  async getSegmentWorkflowSummary(
    segmentId: string,
    actor: AuthenticatedUser,
    runId?: string,
  ): Promise<{
    workflowRunId: string;
    segmentId: string;
    status: WorkflowStatus;
    startedAt: Date | null;
    finishedAt: Date | null;
    createdAt: Date;
    errorMessage: string | null;
    summary: {
      statistics: {
        total: number;
        processed: number;
        matched: number;
        unmatched: number;
        matchRate: string;
      } | null;
      aiInsights: Array<{
        insight: string;
        evidence: string;
        confidence: number;
      }>;
      rejectedInsights: number;
      anomalyDetected: boolean;
      receivedAt: string | null;
    } | null;
  } | null> {
    const segment = await this.segmentsRepository.findOne({
      where: { id: segmentId },
    });
    if (!segment) {
      throw new NotFoundException(`Segment '${segmentId}' not found`);
    }
    if (actor.role === UserRole.SALES && segment.createdBy !== actor.id) {
      throw new NotFoundException(`Segment '${segmentId}' not found`);
    }

    const qb = this.workflowRunRepository
      .createQueryBuilder('run')
      .where('run.workflowName = :workflowName', {
        workflowName: 'WF07_CUSTOMER_SEGMENTATION',
      })
      .andWhere("run.inputPayload ->> 'segmentId' = :segmentId", { segmentId });

    if (runId) {
      qb.andWhere('run.id = :runId', { runId });
    } else {
      qb.orderBy('run.createdAt', 'DESC');
    }

    const run = await qb.getOne();

    if (!run) {
      if (runId) {
        throw new NotFoundException(`WorkflowRun '${runId}' not found`);
      }
      return null;
    }

    const safeErrorPattern =
      /^N8N_EXECUTION_FAILED:([A-Z0-9_]{2,80}): ([^\r\n]{1,120})$/;
    const errorMessage =
      run.status === WorkflowStatus.FAILED && run.errorMessage
        ? safeErrorPattern.test(run.errorMessage)
          ? run.errorMessage
          : 'WF07 segmentation execution failed.'
        : null;

    const output = run.outputPayload as Record<string, unknown> | null;
    const hasSummary = Boolean(
      output &&
      (output.statistics ||
        Array.isArray(output.aiInsights) ||
        output.receivedAt),
    );

    return {
      workflowRunId: run.id,
      segmentId,
      status: run.status,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      createdAt: run.createdAt,
      errorMessage,
      summary:
        hasSummary && output
          ? {
              statistics:
                (output.statistics as {
                  total: number;
                  processed: number;
                  matched: number;
                  unmatched: number;
                  matchRate: string;
                }) ?? null,
              aiInsights: Array.isArray(output.aiInsights)
                ? (output.aiInsights as Array<{
                    insight: string;
                    evidence: string;
                    confidence: number;
                  }>)
                : [],
              rejectedInsights:
                typeof output.rejectedInsights === 'number'
                  ? output.rejectedInsights
                  : 0,
              anomalyDetected: Boolean(output.anomalyDetected),
              receivedAt:
                typeof output.receivedAt === 'string'
                  ? output.receivedAt
                  : null,
            }
          : null,
    };
  }

  async handleWorkflowCallback(dto: SegmentWorkflowCallbackDto): Promise<{
    success: boolean;
    workflowRunId: string;
    status: string;
  }> {
    return this.withCallbackLock(dto.workflowRunId, () =>
      this.runInWorkflowTransaction(async (workflowRunRepo) => {
        const workflowRun = await workflowRunRepo.findOne({
          where: { id: dto.workflowRunId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!workflowRun) {
          throw new NotFoundException(
            `WorkflowRun '${dto.workflowRunId}' not found`,
          );
        }

        if (
          workflowRun.workflowName !== 'WF07_CUSTOMER_SEGMENTATION' ||
          workflowRun.inputPayload?.segmentId !== dto.segmentId
        ) {
          throw new NotFoundException(
            `WorkflowRun '${dto.workflowRunId}' not found`,
          );
        }

        if (
          [
            WorkflowStatus.SUCCESS,
            WorkflowStatus.PARTIAL,
            WorkflowStatus.FAILED,
            WorkflowStatus.CANCELLED,
          ].includes(workflowRun.status)
        ) {
          return {
            success: true,
            workflowRunId: workflowRun.id,
            status: workflowRun.status,
          };
        }

        workflowRun.status =
          dto.status === 'SUCCESS'
            ? WorkflowStatus.SUCCESS
            : dto.status === 'PARTIAL'
              ? WorkflowStatus.PARTIAL
              : WorkflowStatus.FAILED;

        const existingOutput =
          (workflowRun.outputPayload as Record<string, any>) || {};

        const updatedOutput = {
          ...existingOutput,
          segmentId: dto.segmentId,
          segmentName: dto.segmentName,
          statistics: dto.statistics,
          aiInsights: dto.aiInsights,
          rejectedInsights: dto.rejectedInsights,
          anomalyDetected: dto.anomalyDetected ?? false,
          receivedAt: new Date().toISOString(),
        };

        workflowRun.outputPayload = updatedOutput;
        workflowRun.finishedAt = new Date();
        workflowRun.errorMessage = dto.errorMessage || null;

        await workflowRunRepo.save(workflowRun);

        return {
          success: true,
          workflowRunId: workflowRun.id,
          status: workflowRun.status,
        };
      }),
    );
  }

  private async runInWorkflowTransaction<T>(
    work: (workflowRunRepo: Repository<WorkflowRun>) => Promise<T>,
  ): Promise<T> {
    if (this.dataSource?.transaction) {
      return this.dataSource.transaction(async (manager) =>
        work(manager.getRepository(WorkflowRun)),
      );
    }
    if (this.workflowRunRepository.manager?.transaction) {
      return this.workflowRunRepository.manager.transaction(async (manager) =>
        work(manager.getRepository(WorkflowRun)),
      );
    }
    return work(this.workflowRunRepository);
  }

  private async withCallbackLock<T>(
    workflowRunId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const previous = this.callbackLocks.get(workflowRunId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    this.callbackLocks.set(workflowRunId, chained);

    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.callbackLocks.get(workflowRunId) === chained) {
        this.callbackLocks.delete(workflowRunId);
      }
    }
  }
}
