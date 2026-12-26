import {
  BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param,
  ParseUUIDPipe, Patch, Post, Query, UseGuards,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { Repository } from 'typeorm';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import { UserRole, UserStatus } from '../users/enums/user.enum.js';
import { User } from '../users/entities/user.entity.js';
import { Customer } from './entities/customer.entity.js';
import { Lead } from '../leads/entities/lead.entity.js';
import { CustomerTask, CustomerTaskStatus } from './entities/customer-task.entity.js';
import { CustomerChurnAssessment } from './entities/customer-churn-assessment.entity.js';
import { CreateCustomerTaskDto } from './dto/create-customer-task.dto.js';
import { UpdateCustomerTaskDto } from './dto/update-customer-task.dto.js';

@Controller('customer-tasks')
@UseGuards(JwtAuthGuard)
export class CustomerTasksController {
  constructor(
    @InjectRepository(CustomerTask)
    private readonly tasks: Repository<CustomerTask>,
    @InjectRepository(Customer)
    private readonly customers: Repository<Customer>,
    @InjectRepository(Lead)
    private readonly leads: Repository<Lead>,
    @InjectRepository(CustomerChurnAssessment)
    private readonly assessments: Repository<CustomerChurnAssessment>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
  ) {}

  @Get()
  async list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('customerId') customerId?: string,
    @Query('leadId') leadId?: string,
    @Query('status') status?: string,
    @Query('taskType') taskType?: string,
    @Query('page') pageValue?: string,
    @Query('limit') limitValue?: string,
  ) {
    const page = Math.max(1, Number.parseInt(pageValue ?? '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(limitValue ?? '20', 10) || 20));
    const qb = this.tasks.createQueryBuilder('task')
      .leftJoinAndSelect('task.customer', 'customer')
      .leftJoinAndSelect('task.assignedUser', 'assignee')
      .leftJoinAndSelect('task.lead', 'lead')
      .leftJoin('customer.convertedLeads', 'convertedLead')
      .orderBy('task.createdAt', 'DESC');
    if (customerId) {
      await this.getAccessibleCustomer(customerId, actor);
      qb.andWhere('task.customerId = :customerId', { customerId });
    }
    if (leadId) {
      await this.getAccessibleLead(leadId, actor);
      qb.andWhere('task.leadId = :leadId', { leadId });
    }
    if (status) qb.andWhere('task.status = :status', { status });
    if (taskType) qb.andWhere('task.taskType = :taskType', { taskType });
    if (actor.role === UserRole.SALES) {
      qb.andWhere(
        '(customer.createdBy = :actorId OR convertedLead.ownerId = :actorId OR convertedLead.convertedBy = :actorId OR lead.ownerId = :actorId OR lead.convertedBy = :actorId OR task.createdBy = :actorId OR task.assignedTo = :actorId)',
        { actorId: actor.id },
      );
    }
    const [data, total] = await qb
      .distinct(true)
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    return {
      data,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  @Post()
  async create(
    @Body() dto: CreateCustomerTaskDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    if (!dto.customerId && !dto.leadId) {
      throw new BadRequestException('A customerId or leadId is required to create a task');
    }
    const customer = dto.customerId
      ? await this.getAccessibleCustomer(dto.customerId, actor)
      : null;
    const lead = dto.leadId ? await this.getAccessibleLead(dto.leadId, actor) : null;
    if (customer && lead && lead.convertedCustomerId !== customer.id) {
      throw new BadRequestException('The selected customer is not linked to the selected lead');
    }
    if (dto.assessmentId) {
      if (!customer) throw new BadRequestException('An assessment-linked task requires a customer');
      const assessment = await this.assessments.findOne({
        where: { id: dto.assessmentId, customerId: customer.id },
      });
      if (!assessment) throw new NotFoundException('Customer assessment not found');
    }
    if (dto.assignedTo) await this.assertActiveAssignee(dto.assignedTo);

    const key = dto.idempotencyKey?.trim() || randomUUID();
    const normalized = {
      customerId: customer?.id ?? lead?.convertedCustomerId ?? null,
      leadId: lead?.id ?? null,
      assessmentId: dto.assessmentId ?? null,
      taskType: dto.taskType ?? 'RETENTION',
      title: dto.title?.trim() || 'Customer Task',
      description: dto.description?.trim() || null,
      priority: dto.priority ?? 'MEDIUM',
      assignedTo: dto.assignedTo ?? null,
      dueAt: dto.dueAt ? new Date(dto.dueAt) : null,
      notes: dto.notes ?? null,
      sourceEntityType: dto.sourceEntityType ?? null,
      sourceEntityId: dto.sourceEntityId ?? null,
      metadata: dto.metadata ?? {},
    };
    const existing = await this.tasks.findOne({ where: { idempotencyKey: key } });
    if (existing) {
      const samePayload =
        (existing.customerId ?? null) === normalized.customerId &&
        (existing.leadId ?? null) === normalized.leadId &&
        existing.assessmentId === normalized.assessmentId &&
        existing.taskType === normalized.taskType &&
        existing.title === normalized.title &&
        (existing.description ?? null) === normalized.description &&
        String(existing.priority) === normalized.priority &&
        (existing.assignedTo ?? null) === normalized.assignedTo &&
        (existing.dueAt?.toISOString() ?? null) === (normalized.dueAt?.toISOString() ?? null) &&
        (existing.notes ?? null) === normalized.notes &&
        (existing.sourceEntityType ?? null) === normalized.sourceEntityType &&
        (existing.sourceEntityId ?? null) === normalized.sourceEntityId &&
        JSON.stringify(existing.metadata ?? {}) === JSON.stringify(normalized.metadata);
      if (!samePayload) {
        throw new ConflictException('Idempotency key is already used by another customer task payload');
      }
      return existing;
    }

    return this.tasks.save(this.tasks.create({
      ...normalized,
      status: CustomerTaskStatus.OPEN,
      idempotencyKey: key,
      createdBy: actor.id,
      completedAt: null,
    }));
  }

  @Patch(':taskId')
  async update(
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() dto: UpdateCustomerTaskDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    const task = await this.tasks.findOne({
      where: { id: taskId },
      relations: { customer: { convertedLeads: true }, lead: true, assignedUser: true },
    });
    if (!task) throw new NotFoundException('Customer task not found');
    this.assertAccessibleTaskEntity(task, actor);
    if (dto.assignedTo) await this.assertActiveAssignee(dto.assignedTo);

    if (dto.status !== undefined) {
      task.status = dto.status;
      task.completedAt =
        dto.status === CustomerTaskStatus.COMPLETED ? new Date() : null;
    }
    if (dto.priority !== undefined) task.priority = dto.priority;
    if (dto.assignedTo !== undefined) task.assignedTo = dto.assignedTo;
    if (dto.dueAt !== undefined) task.dueAt = dto.dueAt ? new Date(dto.dueAt) : null;
    if (dto.notes !== undefined) task.notes = dto.notes;
    return this.tasks.save(task);
  }

  private async getAccessibleLead(
    leadId: string,
    actor: AuthenticatedUser,
  ): Promise<Lead> {
    const lead = await this.leads.findOne({ where: { id: leadId } });
    if (!lead) throw new NotFoundException('Lead not found');
    if (actor.role === UserRole.SALES && lead.ownerId !== actor.id && lead.convertedBy !== actor.id) {
      throw new NotFoundException('Lead task not found');
    }
    return lead;
  }

  private assertAccessibleTaskEntity(
    task: CustomerTask,
    actor: AuthenticatedUser,
  ): void {
    const ownsCustomer = Boolean(
      task.customer && (
        task.customer.createdBy === actor.id ||
        task.customer.convertedLeads?.some(
          (lead) => lead.ownerId === actor.id || lead.convertedBy === actor.id,
        )
      ),
    );
    const ownsLead = Boolean(task.lead && (task.lead.ownerId === actor.id || task.lead.convertedBy === actor.id));
    if (
      actor.role === UserRole.SALES &&
      !ownsCustomer && !ownsLead && task.createdBy !== actor.id && task.assignedTo !== actor.id
    ) {
      throw new NotFoundException('Customer task not found');
    }
  }

  private async getAccessibleCustomer(
    customerId: string,
    actor: AuthenticatedUser,
  ): Promise<Customer> {
    const customer = await this.customers.findOne({
      where: { id: customerId },
      relations: { convertedLeads: true },
    });
    if (!customer) throw new NotFoundException('Customer not found');
    this.assertAccessibleCustomerEntity(customer, actor);
    return customer;
  }

  private assertAccessibleCustomerEntity(
    customer: Customer | null | undefined,
    actor: AuthenticatedUser,
  ): void {
    const ownedByConvertedLead = Boolean(
      customer?.convertedLeads?.some(
        (lead) => lead.ownerId === actor.id || lead.convertedBy === actor.id,
      ),
    );
    if (
      !customer ||
      (actor.role === UserRole.SALES &&
        customer.createdBy !== actor.id &&
        !ownedByConvertedLead)
    ) {
      throw new NotFoundException('Customer task not found');
    }
  }

  private async assertActiveAssignee(userId: string): Promise<void> {
    const assignee = await this.users.findOne({
      where: { id: userId, status: UserStatus.ACTIVE },
    });
    if (!assignee) throw new NotFoundException('Active assignee not found');
  }
}
