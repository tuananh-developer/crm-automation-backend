import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Inject,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { DataSource, In, Repository, type EntityManager } from 'typeorm';
import { isEmail, isUUID } from 'class-validator';
import { Lead } from '../leads/entities/lead.entity.js';
import { Customer } from '../customers/entities/customer.entity.js';
import { UserRole, UserStatus } from '../users/enums/user.enum.js';
import { User } from '../users/entities/user.entity.js';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import { WorkflowRun } from '../workflow/entities/workflow-run.entity.js';
import { WorkflowStatus } from '../workflow/enums/workflow.enum.js';
import { Notification } from '../notifications/entities/notification.entity.js';
import { NotificationType } from '../notifications/enums/notification.enum.js';
import { ProductCatalogItem } from './entities/product-catalog-item.entity.js';
import { Quote } from './entities/quote.entity.js';
import { QuoteItem } from './entities/quote-item.entity.js';
import { QuoteApproval } from './entities/quote-approval.entity.js';
import { N8nWorkflowDispatchService } from './n8n-workflow-dispatch.service.js';
import { hasSamePayload, isPostgresUniqueViolation } from '../../common/utils/idempotency.util.js';
import {
  CreateCatalogItemDto,
  CreateQuoteInternalDto,
  DecideQuoteApprovalDto,
  QuotePricePreviewDto,
  StartQuoteDraftDto,
  SubmitQuoteApprovalDto,
  UpdateCatalogItemDto,
  ClaimQuoteEntityContextDto,
} from './dto/index.js';
import { calculateQuotePrice } from './utils/quote-pricing.util.js';
import { hasSameQuoteDraftPayload } from './utils/quote-idempotency.util.js';
import { WorkflowExecutionClaimsService } from './workflow-execution-claims.service.js';
import {
  buildQuoteEmailHtml,
  buildQuoteEmailText,
} from './utils/quote-email.template.js';

export const WF12_NAME = 'T12-WF12_QUOTE_PROPOSAL';
export const QUOTE_MAIL_TRANSPORT_FACTORY = 'QUOTE_MAIL_TRANSPORT_FACTORY';

const QUOTE_EMAIL_PROCESSING_LEASE_MS = 2 * 60_000;
const MAX_QUOTE_EMAIL_DELIVERY_ATTEMPTS = 4;

interface QuoteMailMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

interface QuoteMailTransport {
  sendMail(message: QuoteMailMessage): Promise<{ messageId?: string }>;
  close(): void;
}

type QuoteMailTransportFactory = (
  options: Record<string, unknown>,
) => QuoteMailTransport;

@Injectable()
export class QuotesService {
  constructor(
    @InjectRepository(WorkflowRun)
    private readonly runs: Repository<WorkflowRun>,
    @InjectRepository(Lead) private readonly leads: Repository<Lead>,
    @InjectRepository(Customer)
    private readonly customers: Repository<Customer>,
    @InjectRepository(ProductCatalogItem)
    private readonly catalog: Repository<ProductCatalogItem>,
    @InjectRepository(Quote) private readonly quotes: Repository<Quote>,
    @InjectRepository(QuoteItem)
    private readonly quoteItems: Repository<QuoteItem>,
    @InjectRepository(QuoteApproval)
    private readonly approvals: Repository<QuoteApproval>,
    @InjectRepository(Notification)
    private readonly notifications: Repository<Notification>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly dataSource: DataSource,
    private readonly dispatcher: N8nWorkflowDispatchService,
    private readonly config: ConfigService,
    private readonly executionClaims: WorkflowExecutionClaimsService,
    @Optional()
    @Inject(QUOTE_MAIL_TRANSPORT_FACTORY)
    private readonly quoteMailTransportFactory?: QuoteMailTransportFactory,
  ) {}

  private requireKey(key?: string): string {
    if (!key || key.length < 8 || key.length > 180)
      throw new BadRequestException('Idempotency-Key header is required');
    return key;
  }

  private async assertActorTarget(
    dto: { customerId?: string | null; leadId?: string | null },
    actor: AuthenticatedUser,
  ) {
    if (Boolean(dto.customerId) === Boolean(dto.leadId))
      throw new BadRequestException(
        'Exactly one of customerId or leadId is required',
      );
    if (dto.leadId) {
      const lead = await this.leads.findOne({ where: { id: dto.leadId } });
      if (!lead || (actor.role !== UserRole.ADMIN && lead.ownerId !== actor.id))
        throw new NotFoundException('Lead not found');
      return { leadId: lead.id, customerId: null, ownerId: lead.ownerId };
    }
    const customer = await this.customers.findOne({
      where: { id: dto.customerId! },
    });
    if (
      !customer ||
      (actor.role !== UserRole.ADMIN && customer.createdBy !== actor.id)
    )
      throw new NotFoundException('Customer not found');
    return {
      leadId: null,
      customerId: customer.id,
      ownerId: customer.createdBy,
    };
  }

  async requestDraft(
    dto: StartQuoteDraftDto,
    actor: AuthenticatedUser,
    rawKey?: string,
  ) {
    const target = await this.assertActorTarget(dto, actor);
    const idempotencyKey =
      'WF12:' + actor.id + ':' + this.requireKey(rawKey);
    const requestedIds = [
      ...new Set(dto.requestedItems.map((item) => item.catalogItemId)),
    ];
    const catalogItems = await this.catalog.find({
      where: { id: In(requestedIds), isActive: true },
    });
    if (catalogItems.length !== requestedIds.length) {
      throw new BadRequestException(
        'One or more requested catalog items are unavailable',
      );
    }
    const currency = dto.currency.toUpperCase();
    if (catalogItems.some((item) => item.currency !== currency)) {
      throw new BadRequestException(
        'All catalog items must use the requested currency',
      );
    }

    const inputPayload = {
      ...target,
      requestedItems: dto.requestedItems,
      requirements: dto.requirements ?? null,
      currency,
    };
    const reuseExisting = (existing: WorkflowRun) => {
      if (existing.workflowName !== WF12_NAME) {
        throw new ConflictException(
          'Idempotency key is already used by another workflow',
        );
      }
      if (!hasSamePayload(existing.inputPayload, inputPayload)) {
        throw new ConflictException(
          'Idempotency key was already used with a different quote payload',
        );
      }
      return {
        workflowRunId: existing.id,
        status: existing.status,
        reused: true,
      };
    };

    const existing = await this.runs.findOne({ where: { idempotencyKey } });
    if (existing) return reuseExisting(existing);

    try {
      const run = await this.dataSource.transaction(async (manager) => {
        const runRepository = manager.getRepository(WorkflowRun);
        const created = await runRepository.save(
          runRepository.create({
            workflowName: WF12_NAME,
            idempotencyKey,
            leadId: target.leadId,
            customerId: target.customerId,
            triggeredByUserId: actor.id,
            status: WorkflowStatus.PENDING,
            inputPayload,
            outputPayload: null,
            errorMessage: null,
            startedAt: new Date(),
            finishedAt: null,
          }),
        );

        await this.dispatcher.enqueue(
          manager,
          'N8N_BASE_URL',
          'internal/t12-wf12-quote-proposal',
          {
            workflowRunId: created.id,
            customerId: target.customerId,
            leadId: target.leadId,
            requestedItems: dto.requestedItems,
            requirements: dto.requirements ?? null,
            currency,
            requestedBy: actor.id,
            idempotencyKey: created.id,
          },
        );
        return created;
      });

      return {
        workflowRunId: run.id,
        status: run.status,
        reused: false,
      };
    } catch (error) {
      if (!isPostgresUniqueViolation(error)) throw error;
      const concurrent = await this.runs.findOne({ where: { idempotencyKey } });
      if (!concurrent) throw error;
      return reuseExisting(concurrent);
    }
  }

  private async getRun(workflowRunId: string) {
    if (!isUUID(workflowRunId))
      throw new BadRequestException('workflowRunId must be a UUID');
    const run = await this.runs.findOne({
      where: { id: workflowRunId, workflowName: WF12_NAME },
    });
    if (!run) throw new NotFoundException('Quote workflow run not found');
    return run;
  }

  async getEntityContext(
    customerId?: string,
    leadId?: string,
    workflowRunId?: string,
  ) {
    if (!workflowRunId || Boolean(customerId) === Boolean(leadId))
      throw new BadRequestException(
        'workflowRunId and exactly one entity ID are required',
      );
    if ((customerId && !isUUID(customerId)) || (leadId && !isUUID(leadId)))
      throw new BadRequestException('Entity ID must be a UUID');
    const run = await this.getRun(workflowRunId);
    if (
      (customerId && run.customerId !== customerId) ||
      (leadId && run.leadId !== leadId)
    )
      throw new NotFoundException(
        'Quote workflow run does not belong to this entity',
      );
    if (leadId) {
      const lead = await this.leads.findOne({
        where: { id: leadId },
        select: {
          id: true,
          companyName: true,
          companyWebsite: true,
          jobTitle: true,
          industry: true,
        },
      });
      if (!lead) throw new NotFoundException('Lead not found');
      return { entityType: 'Lead', entity: lead, workflowRunId };
    }
    const customer = await this.customers.findOne({
      where: { id: customerId! },
      select: {
        id: true,
        companyName: true,
        companyWebsite: true,
        jobTitle: true,
        industry: true,
      },
    });
    if (!customer) throw new NotFoundException('Customer not found');
    return { entityType: 'Customer', entity: customer, workflowRunId };
  }

  async claimAndGetEntityContext(dto: ClaimQuoteEntityContextDto) {
    const context = await this.getEntityContext(
      dto.customerId,
      dto.leadId,
      dto.workflowRunId,
    );
    const claim = await this.executionClaims.claim({
      workflowRunId: dto.workflowRunId,
      workflowName: WF12_NAME,
      n8nExecutionId: dto.n8nExecutionId,
    });
    if (!claim.claimed) {
      throw new ConflictException(
        'WorkflowRun is already claimed by another n8n execution or is no longer active',
      );
    }
    return context;
  }

  async listCatalogForRun(workflowRunId: string, n8nExecutionId: string) {
    await this.getRun(workflowRunId);
    await this.executionClaims.heartbeat({ workflowRunId, workflowName: WF12_NAME, n8nExecutionId });
    return {
      items: await this.catalog.find({
        where: { isActive: true },
        order: { sku: 'ASC' },
        select: {
          id: true,
          sku: true,
          name: true,
          description: true,
          unitPrice: true,
          currency: true,
          taxRatePercent: true,
        },
      }),
    };
  }

  private async canonicalPrice(
    dto: QuotePricePreviewDto | CreateQuoteInternalDto,
    manager?: EntityManager,
  ) {
    const runRepository = manager?.getRepository(WorkflowRun) ?? this.runs;
    const run = manager
      ? await runRepository.findOne({
          where: { id: dto.workflowRunId, workflowName: WF12_NAME },
          lock: { mode: 'pessimistic_write' },
        })
      : await this.getRun(dto.workflowRunId);
    if (!run) throw new NotFoundException('Quote workflow run not found');

    if (
      ![
        WorkflowStatus.RUNNING,
        WorkflowStatus.PENDING,
        WorkflowStatus.SUCCESS,
        WorkflowStatus.PARTIAL,
      ].includes(run.status)
    ) {
      throw new ConflictException('Quote workflow is not eligible for pricing');
    }

    const input = run.inputPayload ?? {};
    if (
      (dto.leadId ?? null) !== (run.leadId ?? null) ||
      (dto.customerId ?? null) !== (run.customerId ?? null)
    ) {
      throw new BadRequestException('Quote entity does not match WorkflowRun');
    }

    const requested = (input.requestedItems ?? []) as Array<{
      catalogItemId: string;
      quantity: number;
    }>;
    // Compare the semantic fields only and rebuild each object in a
    // deterministic property order. JSONB payloads can preserve a different
    // key order than n8n's objects even when IDs and quantities are identical.
    const normalizeLineItems = (
      items: Array<{ catalogItemId: string; quantity: number }>,
    ) =>
      items
        .map(({ catalogItemId, quantity }) => ({ catalogItemId, quantity }))
        .sort(
          (left, right) =>
            left.catalogItemId.localeCompare(right.catalogItemId) ||
            left.quantity - right.quantity,
        );
    const normalizedRequested = normalizeLineItems(requested);
    const normalizedPassed = normalizeLineItems(dto.items);
    if (
      JSON.stringify(normalizedRequested) !== JSON.stringify(normalizedPassed)
    ) {
      throw new BadRequestException(
        'Line item IDs and quantities must match the original request; AI cannot add or change products',
      );
    }

    const currency = String(input.currency ?? '').toUpperCase();
    if (dto.currency.toUpperCase() !== currency) {
      throw new BadRequestException(
        'Currency must match the original quote request',
      );
    }

    const ids = requested.map((item) => item.catalogItemId);
    if (manager && ids.length > 0) {
      // Prevent catalog price/availability changes between calculation and
      // quote persistence. Sort IDs to keep lock acquisition deterministic.
      await manager.query(
        'SELECT id FROM product_catalog_items WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
        [ids],
      );
    }

    const catalogRepository =
      manager?.getRepository(ProductCatalogItem) ?? this.catalog;
    const catalog = await catalogRepository.find({
      where: { id: In(ids), isActive: true },
    });
    if (catalog.length !== new Set(ids).size) {
      throw new BadRequestException('Catalog item unavailable or inactive');
    }
    if (catalog.some((item) => item.currency !== currency)) {
      throw new BadRequestException('Catalog currency mismatch');
    }

    const map = new Map(catalog.map((item) => [item.id, item]));
    const lines = requested.map((item) => {
      const product = map.get(item.catalogItemId)!;
      return {
        catalogItemId: product.id,
        sku: product.sku,
        name: product.name,
        description: product.description,
        quantity: item.quantity,
        unitPrice: product.unitPrice,
        taxRatePercent: product.taxRatePercent,
      };
    });
    const threshold = Number(
      this.config.get<string>('QUOTE_APPROVAL_THRESHOLD') ?? '0',
    );
    return {
      run,
      input,
      lines,
      priced: calculateQuotePrice(lines, currency, threshold),
    };
  }

  async pricePreview(dto: QuotePricePreviewDto, headerKey?: string) {
    if (
      headerKey !== dto.idempotencyKey ||
      dto.idempotencyKey !== dto.workflowRunId
    )
      throw new BadRequestException('Idempotency-Key must equal workflowRunId');
    await this.executionClaims.heartbeat({ workflowRunId: dto.workflowRunId, workflowName: WF12_NAME, n8nExecutionId: dto.n8nExecutionId });
    const { priced } = await this.canonicalPrice(dto);
    return { workflowRunId: dto.workflowRunId, ...priced };
  }

  async saveDraft(dto: CreateQuoteInternalDto) {
    return this.dataSource.transaction(async (manager) => {
      const { run, priced } = await this.canonicalPrice(
        { ...dto, idempotencyKey: dto.workflowRunId },
        manager,
      );
      const quoteRepo = manager.getRepository(Quote);
      const lineRepo = manager.getRepository(QuoteItem);
      const runRepo = manager.getRepository(WorkflowRun);

      // canonicalPrice locks the WorkflowRun and selected catalog rows. This
      // makes the existence check and the quote snapshot single-writer.
      const sameExecution = run.n8nExecutionId === dto.n8nExecutionId;
      const now = Date.now();
      const activeLease =
        sameExecution &&
        [WorkflowStatus.PENDING, WorkflowStatus.RUNNING].includes(run.status) &&
        Boolean(run.claimExpiresAt) &&
        run.claimExpiresAt!.getTime() > now;
      const completedReplay =
        sameExecution &&
        [WorkflowStatus.SUCCESS, WorkflowStatus.PARTIAL].includes(run.status);
      const existing = await quoteRepo.findOne({
        where: { workflowRunId: run.id },
      });
      if (existing) {
        const existingItems = await lineRepo.find({
          where: { quoteId: existing.id },
        });
        if (!hasSameQuoteDraftPayload(existing, existingItems, dto)) {
          throw new ConflictException(
            'WorkflowRun already has a quote with a different draft payload',
          );
        }
        if (!activeLease && !completedReplay) {
          throw new ConflictException(
            'Workflow execution no longer owns this quote claim',
          );
        }
        return {
          id: existing.id,
          workflowRunId: run.id,
          status: existing.status,
          totalAmount: existing.totalAmount,
          approvalRequired: existing.approvalRequired,
          reused: true,
        };
      }
      if (!activeLease) {
        throw new ConflictException(
          'Workflow execution claim has expired or is no longer active',
        );
      }

      const quote = await quoteRepo.save(
        quoteRepo.create({
          workflowRunId: run.id,
          createdBy: run.triggeredByUserId!,
          customerId: run.customerId,
          leadId: run.leadId,
          title: dto.title,
          executiveSummary: dto.executiveSummary ?? null,
          body: dto.body ?? null,
          currency: priced.currency,
          subtotal: priced.subtotal,
          discountTotal: priced.discountTotal,
          taxTotal: priced.taxTotal,
          totalAmount: priced.totalAmount,
          status: 'DRAFT',
          approvalRequired: priced.approvalRequired,
          submittedForApprovalAt: null,
          approvedBy: null,
          approvedAt: null,
          rejectionReason: null,
          pricingSnapshot: priced as unknown as Record<string, unknown>,
        }),
      );

      await lineRepo.save(
        priced.items.map((line) =>
          lineRepo.create({
            quoteId: quote.id,
            catalogItemId: line.catalogItemId,
            sku: line.sku,
            nameSnapshot: line.name,
            descriptionSnapshot: line.description,
            quantity: line.quantity,
            unitPriceSnapshot: String(line.unitPrice),
            taxRatePercent: String(line.taxRatePercent),
            lineSubtotal: line.lineSubtotal,
            lineDiscount: line.lineDiscount,
            lineTax: line.lineTax,
            lineTotal: line.lineTotal,
          }),
        ),
      );

      run.status = priced.approvalRequired
        ? WorkflowStatus.RUNNING
        : WorkflowStatus.SUCCESS;
      if (!priced.approvalRequired) run.claimExpiresAt = null;
      run.outputPayload = {
        ...(run.outputPayload ?? {}),
        quoteId: quote.id,
        quoteStatus: quote.status,
        approvalRequired: priced.approvalRequired,
        pricingSource: 'BACKEND_CATALOG',
      };
      run.finishedAt = priced.approvalRequired ? null : new Date();
      await runRepo.save(run);

      return {
        id: quote.id,
        workflowRunId: run.id,
        status: quote.status,
        subtotal: quote.subtotal,
        taxTotal: quote.taxTotal,
        totalAmount: quote.totalAmount,
        currency: quote.currency,
        approvalRequired: quote.approvalRequired,
        reused: false,
      };
    });
  }

  async submitForApproval(
    quoteId: string,
    dto: SubmitQuoteApprovalDto,
    headerKey?: string,
  ) {
    if (
      headerKey !== dto.idempotencyKey ||
      dto.idempotencyKey !== dto.workflowRunId
    )
      throw new BadRequestException('Idempotency-Key must equal workflowRunId');
    const quote = await this.quotes.findOne({
      where: { id: quoteId, workflowRunId: dto.workflowRunId },
    });
    if (!quote) throw new NotFoundException('Quote not found for WorkflowRun');
    if (!quote.approvalRequired)
      return { quoteId, approvalRequired: false, status: quote.status };
    return this.dataSource.transaction(async (manager) => {
      const qRepo = manager.getRepository(Quote);
      const aRepo = manager.getRepository(QuoteApproval);
      const nRepo = manager.getRepository(Notification);
      const runRepo = manager.getRepository(WorkflowRun);
      const current = await qRepo.findOne({
        where: { id: quoteId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!current) throw new NotFoundException('Quote not found');
      const run = await runRepo.findOne({ where: { id: dto.workflowRunId, workflowName: WF12_NAME }, lock: { mode: 'pessimistic_write' } });
      const activeExecutionLease =
        Boolean(run?.claimExpiresAt) &&
        run!.claimExpiresAt!.getTime() > Date.now();
      const completedApprovalReplay =
        run?.status === WorkflowStatus.PARTIAL &&
        run.n8nExecutionId === dto.n8nExecutionId;
      const activeApprovalSubmission =
        run?.status === WorkflowStatus.RUNNING &&
        run.n8nExecutionId === dto.n8nExecutionId &&
        activeExecutionLease;
      if (!run || (!activeApprovalSubmission && !completedApprovalReplay)) {
        throw new ConflictException('Workflow execution no longer owns this quote claim');
      }
      let approval = await aRepo.findOne({ where: { quoteId } });
      const reused = Boolean(approval);
      if (!approval)
        approval = await aRepo.save(
          aRepo.create({
            quoteId,
            requestedBy: current.createdBy,
            reviewedBy: null,
            status: 'PENDING',
            decisionComment: null,
            idempotencyKey: `wf12:${dto.workflowRunId}:approval`,
            resolvedAt: null,
          }),
        );
      if (approval.status !== 'PENDING')
        throw new ConflictException('Quote approval has already been resolved');
      if (current.status === 'DRAFT') current.status = 'PENDING_APPROVAL';
      current.submittedForApprovalAt =
        current.submittedForApprovalAt ?? new Date();
      await qRepo.save(current);
      run.status = WorkflowStatus.PARTIAL;
      run.claimExpiresAt = null;
      run.finishedAt = null;
      run.outputPayload = { ...(run.outputPayload ?? {}), quoteId, quoteStatus: current.status, approvalId: approval.id };
      await runRepo.save(run);
      const admins = await manager.getRepository(User).find({
        where: { role: UserRole.ADMIN, status: UserStatus.ACTIVE },
        select: { id: true },
      });
      const recipientIds = [
        ...new Set([current.createdBy, ...admins.map((user) => user.id)]),
      ];
      const createdNotificationIds: string[] = [];
      for (const userId of recipientIds) {
        const key = `wf12:${dto.workflowRunId}:approver:${userId}`;
        let notification = await nRepo.findOne({
          where: { idempotencyKey: key },
        });
        if (!notification) {
          notification = await nRepo.save(
            nRepo.create({
              userId,
              type: NotificationType.HUMAN_REVIEW_REQUIRED,
              title: 'Quote requires approval',
              content: `Quote ${current.id} is ready for approval.`,
              leadId: current.leadId,
              customerId: current.customerId,
              reviewTaskId: null,
              isRead: false,
              readAt: null,
              idempotencyKey: key,
            }),
          );
        }
        createdNotificationIds.push(notification.id);
      }
      return {
        quoteId,
        approvalId: approval.id,
        approvalRequired: true,
        status: current.status,
        notificationIds: createdNotificationIds,
        reused,
      };
    });
  }


  /**
   * Send an approved quote to the email address persisted on its Lead or Customer.
   * The quote row is claimed before contacting SMTP so repeated clicks cannot
   * send duplicates. Ambiguous SMTP outcomes are never retried automatically.
   */
  async sendQuote(quoteId: string, actor: AuthenticatedUser) {
    const claim = await this.dataSource.transaction(async (manager) => {
      const quoteRepo = manager.getRepository(Quote);
      const quote = await quoteRepo.findOne({
        where: { id: quoteId },
        lock: { mode: 'pessimistic_write' },
      });

      if (
        !quote ||
        (actor.role !== UserRole.ADMIN && quote.createdBy !== actor.id)
      ) {
        throw new NotFoundException('Quote not found');
      }
      if (
        quote.status !== 'APPROVED' &&
        !(quote.status === 'DRAFT' && !quote.approvalRequired)
      ) {
        throw new BadRequestException(
          'Only an approved quote or a quote exempt from approval can be sent to a customer',
        );
      }

      const deliveryStatus = quote.emailDeliveryStatus ?? 'NOT_SENT';
      if (deliveryStatus === 'SENT') {
        return {
          kind: 'sent' as const,
          quoteId: quote.id,
          status: deliveryStatus,
          sentTo: quote.emailSentTo,
          sentAt: quote.emailSentAt,
          providerMessageId: quote.emailProviderMessageId,
          attempts: quote.emailDeliveryAttempts ?? 0,
          reused: true,
        };
      }
      if (deliveryStatus === 'UNKNOWN') {
        return {
          kind: 'unknown' as const,
          quoteId: quote.id,
          status: deliveryStatus,
          sentTo: quote.emailSentTo,
          sentAt: quote.emailSentAt,
          providerMessageId: quote.emailProviderMessageId,
          attempts: quote.emailDeliveryAttempts ?? 0,
          reused: true,
        };
      }
      if (deliveryStatus === 'PROCESSING') {
        const startedAt = quote.emailDeliveryStartedAt?.getTime() ?? 0;
        if (
          startedAt > 0 &&
          Date.now() - startedAt <= QUOTE_EMAIL_PROCESSING_LEASE_MS
        ) {
          return {
            kind: 'processing' as const,
            quoteId: quote.id,
            status: deliveryStatus,
            sentTo: quote.emailSentTo,
            sentAt: quote.emailSentAt,
            providerMessageId: quote.emailProviderMessageId,
            attempts: quote.emailDeliveryAttempts ?? 0,
            reused: true,
          };
        }

        quote.emailDeliveryStatus = 'UNKNOWN';
        quote.emailLastError = 'DELIVERY_OUTCOME_UNKNOWN';
        await quoteRepo.save(quote);
        return {
          kind: 'unknown' as const,
          quoteId: quote.id,
          status: 'UNKNOWN',
          sentTo: quote.emailSentTo,
          sentAt: quote.emailSentAt,
          providerMessageId: quote.emailProviderMessageId,
          attempts: quote.emailDeliveryAttempts ?? 0,
          reused: true,
        };
      }
      if (
        (quote.emailDeliveryAttempts ?? 0) >=
        MAX_QUOTE_EMAIL_DELIVERY_ATTEMPTS
      ) {
        return { kind: 'exhausted' as const };
      }

      let recipient = '';
      if (quote.leadId) {
        const lead = await manager.getRepository(Lead).findOne({
          where: { id: quote.leadId },
          select: { id: true, email: true },
        });
        recipient = lead?.email?.trim() ?? '';
      } else if (quote.customerId) {
        const customer = await manager.getRepository(Customer).findOne({
          where: { id: quote.customerId },
          select: { id: true, email: true },
        });
        recipient = customer?.email?.trim() ?? '';
      }

      if (!isEmail(recipient) || recipient.length > 320) {
        throw new BadRequestException(
          'The Lead or Customer does not have a valid email address',
        );
      }

      const items = await manager.getRepository(QuoteItem).find({
        where: { quoteId: quote.id },
        order: { id: 'ASC' },
      });
      if (items.length === 0) {
        throw new BadRequestException('Quote has no line items to send');
      }

      quote.emailDeliveryStatus = 'PROCESSING';
      quote.emailDeliveryAttempts = (quote.emailDeliveryAttempts ?? 0) + 1;
      quote.emailDeliveryStartedAt = new Date();
      quote.emailSentTo = recipient;
      quote.emailLastError = null;
      await quoteRepo.save(quote);

      return {
        kind: 'send' as const,
        quote,
        items,
        recipient,
      };
    });

    if (claim.kind === 'sent' || claim.kind === 'processing' || claim.kind === 'unknown') {
      return {
        quoteId: claim.quoteId,
        status: claim.status,
        sentTo: claim.sentTo,
        sentAt: claim.sentAt,
        providerMessageId: claim.providerMessageId,
        attempts: claim.attempts,
        reused: claim.reused,
      };
    }
    if (claim.kind === 'exhausted') {
      throw new ConflictException(
        'Quote email delivery attempts are exhausted; contact an administrator',
      );
    }

    const quote = claim.quote;
    let transporter: QuoteMailTransport | null = null;
    let providerMessageId: string;
    try {
      transporter = this.createQuoteMailTransport();
      const subjectTitle = quote.title.replace(/[\\r\\n]+/g, ' ').trim();
      const sendResult = await transporter.sendMail({
        from: this.requireQuoteMailConfig('SMTP_FROM_EMAIL'),
        to: claim.recipient,
        subject: ('Quotation: ' + subjectTitle).slice(0, 180),
        text: buildQuoteEmailText({ ...quote, items: claim.items }),
        html: buildQuoteEmailHtml({ ...quote, items: claim.items }),
      });

      if (!sendResult.messageId) {
        const missingId = new Error('SMTP provider returned no message ID') as Error & {
          code: string;
        };
        missingId.code = 'SMTP_MESSAGE_ID_MISSING';
        throw missingId;
      }
      providerMessageId = sendResult.messageId;
    } catch (error: unknown) {
      const outcome = this.classifyQuoteEmailFailure(error);
      const completed = await this.finishQuoteEmailDelivery(
        quote.id,
        outcome.status,
        null,
        outcome.code,
      );
      return {
        quoteId: quote.id,
        status: completed.emailDeliveryStatus,
        sentTo: completed.emailSentTo,
        sentAt: completed.emailSentAt,
        providerMessageId: completed.emailProviderMessageId,
        attempts: completed.emailDeliveryAttempts,
        error: completed.emailLastError,
        reused: false,
      };
    } finally {
      transporter?.close();
    }

    // Keep the database acknowledgement outside the SMTP try/catch. If SMTP
    // accepted the message but PostgreSQL is unavailable, leave PROCESSING so
    // the next check reconciles it to UNKNOWN instead of permitting a resend.
    const completed = await this.finishQuoteEmailDelivery(
      quote.id,
      'SENT',
      providerMessageId,
      null,
    );
    return {
      quoteId: quote.id,
      status: completed.emailDeliveryStatus,
      sentTo: completed.emailSentTo,
      sentAt: completed.emailSentAt,
      providerMessageId: completed.emailProviderMessageId,
      attempts: completed.emailDeliveryAttempts,
      reused: false,
    };
  }

  private createQuoteMailTransport(): QuoteMailTransport {
    if (!this.quoteMailTransportFactory) {
      throw new Error('SMTP_TRANSPORT_UNAVAILABLE');
    }
    const host = this.requireQuoteMailConfig('SMTP_HOST');
    const from = this.requireQuoteMailConfig('SMTP_FROM_EMAIL');
    const portRaw = this.config.get<string>('SMTP_PORT');
    const port = portRaw ? Number(portRaw) : 587;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('SMTP_CONFIG_INVALID_PORT');
    }

    const user = this.config.get<string>('SMTP_USER');
    const pass = this.config.get<string>('SMTP_PASS');
    if (Boolean(user) !== Boolean(pass)) {
      throw new Error('SMTP_CONFIG_INCOMPLETE_AUTH');
    }
    if (!isEmail(from)) {
      throw new Error('SMTP_CONFIG_INVALID_FROM_ADDRESS');
    }

    const options: Record<string, unknown> = {
      host,
      port,
      secure: this.config.get<string>('SMTP_SECURE') === 'true',
      requireTLS: this.config.get<string>('SMTP_STARTTLS') === 'true',
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
      tls: { rejectUnauthorized: true },
      disableFileAccess: true,
      disableUrlAccess: true,
    };
    if (user && pass) options.auth = { user, pass };
    return this.quoteMailTransportFactory(options);
  }

  private requireQuoteMailConfig(key: string): string {
    const value = this.config.get<string>(key)?.trim();
    if (!value) throw new Error('SMTP_CONFIG_MISSING_' + key);
    return value;
  }

  private classifyQuoteEmailFailure(error: unknown): {
    status: 'FAILED' | 'UNKNOWN';
    code: string;
  } {
    const candidate =
      typeof error === 'object' && error !== null
        ? (error as { code?: unknown; responseCode?: unknown })
        : {};
    const code = typeof candidate.code === 'string' ? candidate.code : '';
    const responseCode =
      typeof candidate.responseCode === 'number'
        ? candidate.responseCode
        : null;

    if (
      ['ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'ESOCKET', 'SMTP_MESSAGE_ID_MISSING'].includes(code)
    ) {
      return {
        status: 'UNKNOWN',
        code: code || 'DELIVERY_OUTCOME_UNKNOWN',
      };
    }
    if (responseCode !== null) {
      return {
        status: 'FAILED',
        code: 'SMTP_' + responseCode,
      };
    }
    if (['ECONNREFUSED', 'ENOTFOUND'].includes(code)) {
      return { status: 'FAILED', code };
    }
    return {
      status: 'FAILED',
      code: code ? 'SMTP_' + code : 'SMTP_DELIVERY_FAILED',
    };
  }

  private async finishQuoteEmailDelivery(
    quoteId: string,
    status: 'SENT' | 'FAILED' | 'UNKNOWN',
    providerMessageId: string | null,
    safeError: string | null,
  ): Promise<Quote> {
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(Quote);
      const quote = await repository.findOne({
        where: { id: quoteId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!quote) throw new NotFoundException('Quote not found');
      if (quote.emailDeliveryStatus !== 'PROCESSING') {
        return quote;
      }

      quote.emailDeliveryStatus = status;
      quote.emailProviderMessageId = providerMessageId;
      quote.emailLastError = safeError;
      quote.emailSentAt = status === 'SENT' ? new Date() : null;
      return repository.save(quote);
    });
  }

  async listCatalog() {
    return this.catalog.find({
      where: { isActive: true },
      order: { sku: 'ASC' },
    });
  }

  async listCatalogForManagement(actor: AuthenticatedUser) {
    if (actor.role !== UserRole.ADMIN)
      throw new ForbiddenException('Only Admin can manage the product catalog');
    return this.catalog.find({ order: { sku: 'ASC' } });
  }

  async createCatalogItem(dto: CreateCatalogItemDto, actor: AuthenticatedUser) {
    if (actor.role !== UserRole.ADMIN)
      throw new ForbiddenException('Only Admin can manage the product catalog');
    const exists = await this.catalog.findOne({ where: { sku: dto.sku } });
    if (exists) throw new ConflictException('Catalog SKU already exists');
    return this.catalog.save(
      this.catalog.create({
        sku: dto.sku.trim(),
        name: dto.name.trim(),
        description: dto.description ?? null,
        unitPrice: dto.unitPrice.toFixed(2),
        currency: dto.currency.toUpperCase(),
        taxRatePercent: dto.taxRatePercent.toFixed(2),
        isActive: true,
        createdBy: actor.id,
        updatedBy: actor.id,
      }),
    );
  }

  async updateCatalogItem(
    id: string,
    dto: UpdateCatalogItemDto,
    actor: AuthenticatedUser,
  ) {
    if (actor.role !== UserRole.ADMIN)
      throw new ForbiddenException('Only Admin can manage the product catalog');
    const item = await this.catalog.findOne({ where: { id } });
    if (!item) throw new NotFoundException('Catalog item not found');
    if (dto.name !== undefined) item.name = dto.name;
    if (dto.description !== undefined) item.description = dto.description;
    if (dto.unitPrice !== undefined) item.unitPrice = dto.unitPrice.toFixed(2);
    if (dto.taxRatePercent !== undefined)
      item.taxRatePercent = dto.taxRatePercent.toFixed(2);
    if (dto.isActive !== undefined) item.isActive = dto.isActive;
    item.updatedBy = actor.id;
    return this.catalog.save(item);
  }

  async getQuote(quoteId: string, actor: AuthenticatedUser) {
    const quote = await this.quotes.findOne({ where: { id: quoteId } });
    if (
      !quote ||
      (actor.role !== UserRole.ADMIN && quote.createdBy !== actor.id)
    )
      throw new NotFoundException('Quote not found');
    const [items, approval] = await Promise.all([
      this.quoteItems.find({ where: { quoteId }, order: { id: 'ASC' } }),
      this.approvals.findOne({ where: { quoteId } }),
    ]);
    return { ...quote, items, approval };
  }

  async listQuotes(actor: AuthenticatedUser) {
    if (actor.role === UserRole.ADMIN)
      return this.quotes.find({ order: { createdAt: 'DESC' }, take: 100 });
    return this.quotes.find({
      where: { createdBy: actor.id },
      order: { createdAt: 'DESC' },
      take: 100,
    });
  }

  async decideApproval(
    quoteId: string,
    dto: DecideQuoteApprovalDto,
    actor: AuthenticatedUser,
    approve: boolean,
  ) {
    if (actor.role !== UserRole.ADMIN)
      throw new ForbiddenException('Only Admin can approve or reject quotes');
    return this.dataSource.transaction(async (manager) => {
      const qRepo = manager.getRepository(Quote);
      const aRepo = manager.getRepository(QuoteApproval);
      const quote = await qRepo.findOne({
        where: { id: quoteId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!quote) throw new NotFoundException('Quote not found');
      const approval = await aRepo.findOne({ where: { quoteId } });
      if (!approval)
        throw new NotFoundException('Quote approval request not found');
      if (approval.status !== 'PENDING')
        throw new ConflictException('Quote approval has already been resolved');
      approval.status = approve ? 'APPROVED' : 'REJECTED';
      approval.reviewedBy = actor.id;
      approval.decisionComment = dto.comment ?? null;
      approval.resolvedAt = new Date();
      quote.status = approve ? 'APPROVED' : 'REJECTED';
      quote.approvedBy = approve ? actor.id : null;
      quote.approvedAt = approve ? new Date() : null;
      quote.rejectionReason = approve
        ? null
        : (dto.comment ?? 'Rejected by Admin');
      const runRepo = manager.getRepository(WorkflowRun);
      const run = await runRepo.findOne({
        where: { id: quote.workflowRunId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!run) throw new NotFoundException('Quote WorkflowRun not found');
      // A rejected quote is a completed business decision, not a failed workflow execution.
      run.status = WorkflowStatus.SUCCESS;
      run.claimExpiresAt = null;
      run.finishedAt = new Date();
      run.outputPayload = {
        ...(run.outputPayload ?? {}),
        quoteId,
        quoteStatus: quote.status,
        approvalId: approval.id,
        decidedBy: actor.id,
      };
      await Promise.all([
        aRepo.save(approval),
        qRepo.save(quote),
        runRepo.save(run),
      ]);
      return {
        quoteId,
        status: quote.status,
        approvalId: approval.id,
        workflowRunStatus: run.status,
      };
    });
  }
}
