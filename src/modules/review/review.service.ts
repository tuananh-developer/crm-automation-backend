import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { ReviewTask } from './entities/review-task.entity.js';
import { ReviewDecision, ReviewStatus } from './enums/review.enum.js';
import { Lead } from '../leads/entities/lead.entity.js';
import { LeadStatus } from '../leads/enums/lead.enum.js';
import { User } from '../users/entities/user.entity.js';
import { randomUUID } from 'node:crypto';
import { UserRole, UserStatus } from '../users/enums/user.enum.js';
import { WorkflowRun } from '../workflow/entities/workflow-run.entity.js';
import { Notification } from '../notifications/entities/notification.entity.js';
import { NotificationType } from '../notifications/enums/notification.enum.js';
import { AuditLog } from '../audit/entities/audit-log.entity.js';
import {
  AssignReviewTaskDto,
  CreateReviewTaskDto,
  ResolveReviewTaskDto,
  ReviewTaskResponseDto,
} from './dto/index.js';
import { ReviewTaskMapper } from './mappers/index.js';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';

@Injectable()
export class ReviewService {
  constructor(
    @InjectRepository(ReviewTask)
    private readonly reviewTaskRepository: Repository<ReviewTask>,

    @InjectRepository(Lead)
    private readonly leadRepository: Repository<Lead>,

    @InjectRepository(User)
    private readonly userRepository: Repository<User>,

    @InjectRepository(WorkflowRun)
    private readonly workflowRunRepository: Repository<WorkflowRun>,

    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,

    @InjectRepository(AuditLog)
    private readonly auditLogRepository: Repository<AuditLog>,

    private readonly dataSource: DataSource,
  ) {}

  private async findTaskEntity(id: string): Promise<ReviewTask> {
    const reviewTask = await this.reviewTaskRepository.findOne({
      where: { id },
      relations: {
        lead: true,
        assignee: true,
        workflowRun: true,
        notifications: true,
      },
    });

    if (!reviewTask) {
      throw new NotFoundException('Review task not found');
    }

    return reviewTask;
  }

  async create(
    dto: CreateReviewTaskDto,
    actor: AuthenticatedUser,
  ): Promise<ReviewTaskResponseDto> {
    const lead = await this.leadRepository.findOne({
      where: { id: dto.leadId },
    });

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }
    this.assertLeadAccess(lead, actor);

    if (dto.workflowRunId) {
      const workflowRun = await this.workflowRunRepository.findOne({
        where: { id: dto.workflowRunId },
      });

      if (!workflowRun) {
        throw new NotFoundException('Workflow run not found');
      }

      if (workflowRun.leadId !== dto.leadId) {
        throw new BadRequestException(
          'Workflow run does not belong to the specified lead',
        );
      }
    }

    const reviewTask = this.reviewTaskRepository.create({
      leadId: dto.leadId,
      workflowRunId: dto.workflowRunId ?? null,
      reason: dto.reason ?? null,
      status: ReviewStatus.PENDING,
      assignedTo: null,
      decision: null,
      reviewComment: null,
      startedAt: null,
      resolvedAt: null,
    });

    const saved = await this.reviewTaskRepository.save(reviewTask);
    saved.lead = lead;
    return ReviewTaskMapper.toResponseDto(saved);
  }

  async findAll(actor: AuthenticatedUser): Promise<ReviewTaskResponseDto[]> {
    const reviewTasks = await this.reviewTaskRepository.find({
      ...(actor.role === UserRole.SALES
        ? {
            where: [{ lead: { ownerId: actor.id } }, { assignedTo: actor.id }],
          }
        : {}),
      relations: {
        lead: true,
        assignee: true,
        workflowRun: true,
      },
      order: {
        createdAt: 'DESC',
      },
    });

    return ReviewTaskMapper.toResponseDtoList(reviewTasks);
  }

  async findOne(
    id: string,
    actor: AuthenticatedUser,
  ): Promise<ReviewTaskResponseDto> {
    const reviewTask = await this.findTaskEntity(id);
    this.assertTaskAccess(reviewTask, actor);
    return ReviewTaskMapper.toResponseDto(reviewTask);
  }

  async assign(
    id: string,
    dto: AssignReviewTaskDto,
    actor: AuthenticatedUser,
  ): Promise<ReviewTaskResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      const taskRepository = manager.getRepository(ReviewTask);
      const reviewerRepository = manager.getRepository(User);
      const notificationRepository = manager.getRepository(Notification);
      const auditRepository = manager.getRepository(AuditLog);

      // Serialize assignments for one task; notification and audit are committed
      // atomically with the assignment itself.
      const reviewTask = await this.findLockedTask(taskRepository, id);
      if (!reviewTask) {
        throw new NotFoundException('Review task not found');
      }

      this.assertLeadAccess(reviewTask.lead!, actor);
      if (actor.role === UserRole.SALES && dto.reviewerId !== actor.id) {
        throw new ForbiddenException(
          'Sales users may only claim tasks for themselves',
        );
      }

      if (reviewTask.status !== ReviewStatus.PENDING) {
        throw new BadRequestException(
          'Only PENDING review tasks can be assigned',
        );
      }

      if (
        actor.role === UserRole.SALES &&
        reviewTask.assignedTo &&
        reviewTask.assignedTo !== dto.reviewerId
      ) {
        throw new BadRequestException(
          'Sales users cannot reassign a task claimed by another reviewer',
        );
      }

      const reviewer = await reviewerRepository.findOne({
        where: { id: dto.reviewerId },
      });
      if (!reviewer) {
        throw new NotFoundException('Reviewer not found');
      }
      if (reviewer.role !== UserRole.SALES) {
        throw new BadRequestException('Reviewer must have SALES role');
      }
      if (reviewer.status !== UserStatus.ACTIVE) {
        throw new BadRequestException('Reviewer must be ACTIVE');
      }

      const previousAssigneeId = reviewTask.assignedTo;
      const assignmentChanged = previousAssigneeId !== reviewer.id;
      reviewTask.assignedTo = reviewer.id;
      reviewTask.assignee = reviewer;
      const savedTask = await taskRepository.save(reviewTask);

      // Repeating the same assignment is a no-op for notifications and audit.
      // A genuinely new assignment transition receives its own idempotency key,
      // including when a task is later reassigned back to a previous reviewer.
      if (assignmentChanged) {
        await notificationRepository.save(
          notificationRepository.create({
            userId: reviewer.id,
            type: NotificationType.HUMAN_REVIEW_REQUIRED,
            title: 'Human review required',
            content: `Lead ${savedTask.leadId} requires manual review.`,
            leadId: savedTask.leadId,
            customerId: null,
            reviewTaskId: savedTask.id,
            idempotencyKey: randomUUID(),
            isRead: false,
            readAt: null,
          }),
        );

        await auditRepository.save(
          auditRepository.create({
            userId: actor.id,
            action: 'REVIEW_ASSIGNED',
            entityType: 'ReviewTask',
            entityId: savedTask.id,
            oldValue: { assignedTo: previousAssigneeId },
            newValue: { assignedTo: reviewer.id },
            metadata: { leadId: savedTask.leadId },
            ipAddress: null,
            userAgent: null,
          }),
        );
      }

      savedTask.lead = reviewTask.lead;
      savedTask.assignee = reviewer;
      savedTask.workflowRun = reviewTask.workflowRun;
      return ReviewTaskMapper.toResponseDto(savedTask);
    });
  }

  async start(
    id: string,
    actor: AuthenticatedUser,
  ): Promise<ReviewTaskResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      const taskRepository = manager.getRepository(ReviewTask);
      const reviewTask = await this.findLockedTask(taskRepository, id);
      if (!reviewTask) {
        throw new NotFoundException('Review task not found');
      }
      this.assertTaskAccess(reviewTask, actor, true);

      if (reviewTask.status !== ReviewStatus.PENDING) {
        throw new BadRequestException('Only PENDING review tasks can be started');
      }
      if (!reviewTask.assignedTo) {
        throw new BadRequestException(
          'Review task must be assigned before starting',
        );
      }

      // A partial UPDATE prevents TypeORM from writing relation-backed
      // columns (notably lead_id) from a hydrated entity snapshot. The
      // ReviewTask.leadId column is NOT NULL and must remain untouched here.
      const startedAt = new Date();
      await taskRepository.update(
        { id: reviewTask.id },
        {
          status: ReviewStatus.IN_REVIEW,
          startedAt,
        },
      );

      reviewTask.status = ReviewStatus.IN_REVIEW;
      reviewTask.startedAt = startedAt;
      // Keep the response DTO complete even if the relation join did not
      // hydrate the scalar FK property on this entity instance.
      reviewTask.leadId = reviewTask.leadId ?? reviewTask.lead?.id;
      return ReviewTaskMapper.toResponseDto(reviewTask);
    });
  }

  async resolve(
    id: string,
    dto: ResolveReviewTaskDto,
    actor: AuthenticatedUser,
  ): Promise<ReviewTaskResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      const reviewTaskRepo = manager.getRepository(ReviewTask);
      const leadRepo = manager.getRepository(Lead);
      const auditLogRepo = manager.getRepository(AuditLog);

      const reviewTask = await this.findLockedTask(reviewTaskRepo, id);

      if (!reviewTask) {
        throw new NotFoundException('Review task not found');
      }
      this.assertTaskAccess(reviewTask, actor, true);

      if (reviewTask.status !== ReviewStatus.IN_REVIEW) {
        throw new BadRequestException('Only IN_REVIEW tasks can be resolved');
      }

      if (!reviewTask.assignedTo) {
        throw new BadRequestException('Review task has no reviewer');
      }

      if (dto.decision === ReviewDecision.MODIFY && !dto.reviewComment) {
        throw new BadRequestException(
          'reviewComment is required for MODIFY decision',
        );
      }

      const oldValue = {
        status: reviewTask.status,
        decision: reviewTask.decision,
        reviewComment: reviewTask.reviewComment,
      };

      reviewTask.status = ReviewStatus.RESOLVED;
      reviewTask.decision = dto.decision;
      reviewTask.reviewComment = dto.reviewComment ?? null;
      reviewTask.resolvedAt = new Date();

      const savedTask = await reviewTaskRepo.save(reviewTask);

      // Update only the status column so a concurrent Lead edit cannot be
      // overwritten by saving a stale entity snapshot.
      const targetLeadStatus =
        savedTask.decision === ReviewDecision.APPROVE
          ? LeadStatus.QUALIFIED
          : savedTask.decision === ReviewDecision.REJECT
            ? LeadStatus.LOST
            : LeadStatus.QUALIFYING;
      await leadRepo.update(
        { id: savedTask.leadId },
        { status: targetLeadStatus },
      );
      const lead = await leadRepo.findOne({
        where: { id: savedTask.leadId },
      });

      await auditLogRepo.save(
        auditLogRepo.create({
          userId: actor.id,
          action: 'REVIEW_RESOLVED',
          entityType: 'ReviewTask',
          entityId: savedTask.id,
          oldValue,
          newValue: {
            status: savedTask.status,
            decision: savedTask.decision,
            reviewComment: savedTask.reviewComment,
          },
          metadata: {
            leadId: savedTask.leadId,
          },
          ipAddress: null,
          userAgent: null,
        }),
      );

      savedTask.lead = lead ?? reviewTask.lead;
      savedTask.assignee = reviewTask.assignee;
      savedTask.workflowRun = reviewTask.workflowRun;

      return ReviewTaskMapper.toResponseDto(savedTask);
    });
  }

  /**
   * Lock only the ReviewTask row. Loading nullable relations in the same
   * SELECT as FOR UPDATE makes PostgreSQL reject the query because TypeORM
   * uses LEFT JOINs for assignee, workflowRun, and notifications.
   * The second read remains protected by the row lock held by this transaction.
   */
  private async findLockedTask(
    repository: Repository<ReviewTask>,
    id: string,
  ): Promise<ReviewTask | null> {
    const lockedTask = await repository.findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!lockedTask) {
      return null;
    }

    return repository.findOne({
      where: { id },
      relations: {
        lead: true,
        assignee: true,
        workflowRun: true,
        notifications: true,
      },
    });
  }

  private assertLeadAccess(lead: Lead, actor: AuthenticatedUser): void {
    if (actor.role === UserRole.SALES && lead.ownerId !== actor.id) {
      throw new NotFoundException('Review task not found');
    }
  }

  private assertTaskAccess(
    reviewTask: ReviewTask,
    actor: AuthenticatedUser,
    requireAssignee = false,
  ): void {
    if (actor.role !== UserRole.SALES) return;
    const ownsLead = reviewTask.lead?.ownerId === actor.id;
    const isAssignedReviewer = reviewTask.assignedTo === actor.id;
    if (
      (!ownsLead && !isAssignedReviewer) ||
      (requireAssignee && !isAssignedReviewer)
    ) {
      throw new NotFoundException('Review task not found');
    }
  }
}
