import {
  Body, ConflictException, Controller, Get, NotFoundException, Param,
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
import { CustomerTask, CustomerTaskStatus } from './entities/customer-task.entity.js';
import { CreateCustomerTaskDto } from './dto/create-customer-task.dto.js';
import { UpdateCustomerTaskDto } from './dto/update-customer-task.dto.js';
import { CustomersService } from './customers.service.js';

@Controller('customer-tasks')
@UseGuards(JwtAuthGuard)
export class CustomerTasksController {
  constructor(
    @InjectRepository(CustomerTask) private readonly tasks: Repository<CustomerTask>,
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly customersService: CustomersService,
  ) {}

  @Get()
  async list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('customerId') customerId?: string,
    @Query('status') status?: string,
  ) {
    const qb = this.tasks.createQueryBuilder('task')
      .leftJoinAndSelect('task.customer', 'customer')
      .leftJoinAndSelect('task.assignedUser', 'assignee')
      .leftJoin('customer.convertedLeads', 'convertedLead')
      .orderBy('task.createdAt', 'DESC');
    if (customerId) {
      await this.customersService.findOne(customerId, actor);
      qb.andWhere('task.customerId = :customerId', { customerId });
    }
    if (status) qb.andWhere('task.status = :status', { status });
    if (actor.role === UserRole.SALES) {
      qb.andWhere('(customer.createdBy = :actorId OR convertedLead.ownerId = :actorId)', { actorId: actor.id });
    }
    return qb.take(100).getMany();
  }

  @Post()
  async create(@Body() dto: CreateCustomerTaskDto, @CurrentUser() actor: AuthenticatedUser) {
    const customer = await this.customersService.findOne(dto.customerId, actor);
    if (dto.assignedTo) {
      const assignee = await this.users.findOne({ where: { id: dto.assignedTo, status: UserStatus.ACTIVE } });
      if (!assignee) throw new NotFoundException('Active assignee not found');
    }
    const key = dto.idempotencyKey?.trim() || randomUUID();
    const existing = await this.tasks.findOne({ where: { idempotencyKey: key } });
    if (existing) {
      if (existing.customerId !== customer.id || existing.title !== (dto.title?.trim() || 'Customer Task')) {
        throw new ConflictException('Idempotency key is already used by another task');
      }
      return existing;
    }
    return this.tasks.save(this.tasks.create({
      customerId: customer.id,
      taskType: dto.taskType ?? 'RETENTION',
      title: dto.title?.trim() || 'Customer Task',
      description: dto.description ?? null,
      priority: dto.priority ?? 'MEDIUM',
      status: CustomerTaskStatus.OPEN,
      assignedTo: dto.assignedTo ?? null,
      dueAt: dto.dueAt ? new Date(dto.dueAt) : null,
      notes: dto.notes ?? null,
      idempotencyKey: key,
      sourceEntityType: dto.sourceEntityType ?? null,
      sourceEntityId: dto.sourceEntityId ?? null,
      createdBy: actor.id,
      metadata: dto.metadata ?? {},
    }));
  }

  @Patch(':taskId')
  async update(
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() dto: UpdateCustomerTaskDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    const task = await this.tasks.findOne({ where: { id: taskId }, relations: { customer: true, assignedUser: true } });
    if (!task) throw new NotFoundException('Customer task not found');
    await this.customersService.findOne(task.customerId, actor);
    if (dto.assignedTo) {
      const assignee = await this.users.findOne({ where: { id: dto.assignedTo, status: UserStatus.ACTIVE } });
      if (!assignee) throw new NotFoundException('Active assignee not found');
    }
    if (dto.status !== undefined) {
      task.status = dto.status;
      task.completedAt = dto.status === CustomerTaskStatus.COMPLETED ? new Date() : null;
    }
    if (dto.priority !== undefined) task.priority = dto.priority;
    if (dto.assignedTo !== undefined) task.assignedTo = dto.assignedTo;
    if (dto.dueAt !== undefined) task.dueAt = dto.dueAt ? new Date(dto.dueAt) : null;
    if (dto.notes !== undefined) task.notes = dto.notes;
    return this.tasks.save(task);
  }
}
