import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ReviewTask } from './entities/review-task.entity.js';
import { Lead } from '../leads/entities/lead.entity.js';
import { User } from '../users/entities/user.entity.js';
import { WorkflowRun } from '../workflow/entities/workflow-run.entity.js';
import { NextBestActionRecommendation } from '../t12-workflows/entities/next-best-action-recommendation.entity.js';
import { Notification } from '../notifications/entities/notification.entity.js';
import { AuditLog } from '../audit/entities/audit-log.entity.js';
import { ReviewController } from './review.controller.js';
import { ReviewService } from './review.service.js';
import { AuthModule } from '../auth/auth.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ReviewTask,
      Lead,
      User,
      WorkflowRun,
      NextBestActionRecommendation,
      Notification,
      AuditLog,
    ]),
    AuthModule,
  ],
  controllers: [ReviewController],
  providers: [ReviewService],
  exports: [ReviewService, TypeOrmModule],
})
export class ReviewModule {}
