import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module.js';
import { WorkflowRun } from './entities/workflow-run.entity.js';
import { WorkflowRunsController } from './workflow-runs.controller.js';
import { WorkflowRunsService } from './workflow-runs.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([WorkflowRun]), AuthModule],
  controllers: [WorkflowRunsController],
  providers: [WorkflowRunsService],
  exports: [TypeOrmModule, WorkflowRunsService],
})
export class WorkflowModule {}
