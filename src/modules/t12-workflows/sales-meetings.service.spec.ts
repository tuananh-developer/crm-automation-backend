import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { UserRole, UserStatus } from '../users/enums/user.enum.js';
import type { AuthenticatedUser } from '../../common/types/auth.interface.js';
import type { DataSource, Repository } from 'typeorm';
import { SalesMeetingsService } from './sales-meetings.service.js';
import { redactMeetingTranscript } from './utils/transcript-redaction.util.js';
import { WorkflowStatus } from '../workflow/enums/workflow.enum.js';
import type { WorkflowRun } from '../workflow/entities/workflow-run.entity.js';
import type { Lead } from '../leads/entities/lead.entity.js';
import type { Customer } from '../customers/entities/customer.entity.js';
import type { User } from '../users/entities/user.entity.js';
import type { SalesMeeting } from './entities/sales-meeting.entity.js';
import type { ConversationTranscript } from './entities/conversation-transcript.entity.js';
import type { ConversationSummary } from './entities/conversation-summary.entity.js';
import type { ConversationActionItem } from './entities/conversation-action-item.entity.js';
import type {
  SaveConversationTranscriptDto,
  SaveMeetingSummaryDto,
  SaveMeetingActionItemsDto,
  ConfirmMeetingActionItemDto,
  NotifyMeetingDto,
  StartSalesMeetingDto,
} from './dto/index.js';

describe('SalesMeetingsService persistence idempotency', () => {
  const meeting = {
    id: 'meeting-1',
    workflowRunId: 'run-1',
    ownerId: 'owner-1',
    leadId: null,
    customerId: 'customer-1',
    attendeeIds: ['attendee-1'],
    transcriptId: null,
    summaryId: null,
  } as SalesMeeting;
  const workflowRun = {
    id: 'run-1',
    workflowName: 'T12-WF11_SALES_MEETING',
    status: WorkflowStatus.RUNNING,
    n8nExecutionId: null,
  } as WorkflowRun;

  let service: SalesMeetingsService;
  let repositories: Record<string, any>;
  let dataSource: { transaction: jest.Mock };
  let manager: { getRepository: jest.Mock };
  let dispatcher: { enqueue: jest.Mock };
  let configService: { get: jest.Mock };
  let executionClaims: { heartbeat: jest.Mock };

  beforeEach(() => {
    const makeRepository = (id: string) => ({
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((input) => input),
      save: jest.fn((input) => Promise.resolve({ id, ...input })),
      find: jest.fn().mockResolvedValue([]),
    });

    repositories = {
      WorkflowRun: makeRepository('run-1'),
      Lead: makeRepository('lead-1'),
      Customer: makeRepository('customer-1'),
      CustomerTask: makeRepository('task-1'),
      User: makeRepository('user-1'),
      SalesMeeting: makeRepository('meeting-1'),
      ConversationTranscript: makeRepository('transcript-1'),
      ConversationSummary: makeRepository('summary-1'),
      ConversationActionItem: makeRepository('action-1'),
      Notification: makeRepository('notification-1'),
      OutboxEvent: makeRepository('outbox-1'),
    };

    manager = {
      getRepository: jest.fn((entity: { name: string }) => repositories[entity.name]),
    };
    dataSource = {
      transaction: jest.fn((callback: (value: typeof manager) => unknown) =>
        callback(manager),
      ),
    };

    dispatcher = { enqueue: jest.fn().mockResolvedValue({ id: 'outbox-1' }) };
    configService = {
      get: jest.fn((key: string) => (key === 'NODE_ENV' ? 'test' : undefined)),
    };
    executionClaims = {
      heartbeat: jest.fn().mockResolvedValue({ renewed: true }),
    };

    service = new SalesMeetingsService(
      repositories.WorkflowRun as Repository<WorkflowRun>,
      repositories.Lead as Repository<Lead>,
      repositories.Customer as Repository<Customer>,
      repositories.User as Repository<User>,
      repositories.SalesMeeting as Repository<SalesMeeting>,
      repositories.ConversationTranscript as Repository<ConversationTranscript>,
      repositories.ConversationSummary as Repository<ConversationSummary>,
      repositories.ConversationActionItem as Repository<ConversationActionItem>,
      dataSource as unknown as DataSource,
      dispatcher,
      configService as unknown as ConfigService,
      executionClaims as never,
    );
  });

  const transcriptDto: SaveConversationTranscriptDto = {
    meetingId: 'meeting-1',
    workflowRunId: 'run-1',
    sourceType: 'MEETING_TRANSCRIPT',
    transcript: 'We discussed the enterprise proposal and next steps for delivery.',
    redactionMode: 'N8N',
    idempotencyKey: 'run-1',
    n8nExecutionId: 'execution-1',
  };

  it('locks WorkflowRun before SalesMeeting for callback transactions', async () => {
    repositories.WorkflowRun.findOne.mockResolvedValue({
      ...workflowRun,
      n8nExecutionId: 'execution-1',
      claimExpiresAt: new Date(Date.now() + 60_000),
    });
    repositories.SalesMeeting.findOne.mockResolvedValue({
      ...meeting,
      transcriptId: 'transcript-1',
    });
    repositories.ConversationTranscript.findOne.mockResolvedValue({
      id: 'transcript-1',
      meetingId: 'meeting-1',
      workflowRunId: 'run-1',
    });
    repositories.ConversationSummary.findOne.mockResolvedValue(null);

    await service.saveSummary('meeting-1', {
      workflowRunId: 'run-1',
      n8nExecutionId: 'execution-1',
      transcriptId: 'transcript-1',
      summary: 'Summary',
      decisions: [],
      risks: [],
      idempotencyKey: 'run-1',
    });

    expect(repositories.WorkflowRun.findOne.mock.invocationCallOrder[0])
      .toBeLessThan(repositories.SalesMeeting.findOne.mock.invocationCallOrder[0]);
  });

  it('renews the WF11 execution lease before exposing meeting context', async () => {
    repositories.SalesMeeting.findOne.mockResolvedValue({ ...meeting });
    repositories.WorkflowRun.findOne.mockResolvedValue({
      ...workflowRun,
      n8nExecutionId: 'execution-1',
      claimExpiresAt: new Date(Date.now() + 60_000),
    });

    const result = await service.getContext('meeting-1', 'execution-1');

    expect(result.meeting.id).toBe('meeting-1');
    expect(executionClaims.heartbeat).toHaveBeenCalledWith({
      workflowRunId: 'run-1',
      workflowName: 'T12-WF11_SALES_MEETING',
      n8nExecutionId: 'execution-1',
    });
  });

  it('rejects WF11 meeting context reads from a stale execution owner', async () => {
    repositories.SalesMeeting.findOne.mockResolvedValue({ ...meeting });
    repositories.WorkflowRun.findOne.mockResolvedValue({
      ...workflowRun,
      n8nExecutionId: 'current-execution',
      claimExpiresAt: new Date(Date.now() + 60_000),
    });
    executionClaims.heartbeat.mockRejectedValueOnce(
      new ConflictException('Workflow execution no longer owns this claim'),
    );

    await expect(
      service.getContext('meeting-1', 'stale-execution'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(executionClaims.heartbeat).toHaveBeenCalledWith({
      workflowRunId: 'run-1',
      workflowName: 'T12-WF11_SALES_MEETING',
      n8nExecutionId: 'stale-execution',
    });
    expect(repositories.WorkflowRun.save).not.toHaveBeenCalled();
  });

  it('saves the redacted transcript and meeting reference in one transaction', async () => {
    repositories.SalesMeeting.findOne.mockResolvedValue({ ...meeting });
    repositories.WorkflowRun.findOne.mockResolvedValue({ ...workflowRun, n8nExecutionId: 'execution-1', claimExpiresAt: new Date(Date.now() + 60_000) });

    const result = await service.saveTranscript(transcriptDto);

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(repositories.WorkflowRun.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'run-1', n8nExecutionId: 'execution-1', status: WorkflowStatus.RUNNING }),
    );
    expect(repositories.ConversationTranscript.save).toHaveBeenCalledWith(
      expect.objectContaining({
        meetingId: 'meeting-1',
        workflowRunId: 'run-1',
        idempotencyKey: 'wf11:run-1:transcript',
        redactedText: expect.any(String),
      }),
    );
    expect(repositories.SalesMeeting.save).toHaveBeenCalledWith(
      expect.objectContaining({ transcriptId: 'transcript-1' }),
    );
    expect(result).toMatchObject({
      id: 'transcript-1',
      workflowRunId: 'run-1',
      redacted: true,
      redactedTranscript: redactMeetingTranscript(transcriptDto.transcript),
      reused: false,
    });
  });

  it('rejects a different n8n execution before saving a transcript', async () => {
    repositories.SalesMeeting.findOne.mockResolvedValue({ ...meeting });
    repositories.WorkflowRun.findOne.mockResolvedValue({
      ...workflowRun,
      n8nExecutionId: 'execution-original',
      claimExpiresAt: new Date(Date.now() + 60_000),
    });
    await expect(service.saveTranscript(transcriptDto)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(repositories.ConversationTranscript.save).not.toHaveBeenCalled();
    expect(repositories.WorkflowRun.save).not.toHaveBeenCalled();
  });

  it('rejects a blank n8n execution ID before opening a transaction', async () => {
    await expect(
      service.saveTranscript({ ...transcriptDto, n8nExecutionId: '   ' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('reuses a transcript when the winning n8n execution retries the same payload', async () => {
    const redactedText = redactMeetingTranscript(transcriptDto.transcript);
    const contentHash = createHash('sha256').update(redactedText).digest('hex');

    repositories.SalesMeeting.findOne.mockResolvedValue({
      ...meeting,
      transcriptId: 'transcript-1',
    });
    repositories.WorkflowRun.findOne.mockResolvedValue({
      ...workflowRun,
      n8nExecutionId: transcriptDto.n8nExecutionId,
    });
    repositories.ConversationTranscript.findOne.mockResolvedValue({
      id: 'transcript-1',
      meetingId: 'meeting-1',
      workflowRunId: 'run-1',
      sourceType: transcriptDto.sourceType,
      contentHash,
      idempotencyKey: 'wf11:run-1:transcript',
    });

    await expect(service.saveTranscript(transcriptDto)).resolves.toMatchObject({
      id: 'transcript-1',
      workflowRunId: 'run-1',
      reused: true,
    });

    expect(repositories.WorkflowRun.save).toHaveBeenCalledWith(expect.objectContaining({
      n8nExecutionId: transcriptDto.n8nExecutionId,
      claimExpiresAt: expect.any(Date),
    }));
    expect(repositories.ConversationTranscript.save).not.toHaveBeenCalled();
    expect(repositories.SalesMeeting.save).not.toHaveBeenCalled();
  });

  it('rejects a transcript idempotency key reused with different content', async () => {
    repositories.SalesMeeting.findOne.mockResolvedValue({ ...meeting });
    repositories.WorkflowRun.findOne.mockResolvedValue({ ...workflowRun });
    repositories.ConversationTranscript.findOne.mockResolvedValue({
      id: 'transcript-existing',
      meetingId: 'meeting-1',
      workflowRunId: 'run-1',
      sourceType: 'MEETING_TRANSCRIPT',
      contentHash: 'not-the-request-hash',
    });

    await expect(service.saveTranscript(transcriptDto)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(repositories.ConversationTranscript.save).not.toHaveBeenCalled();
  });

  it('saves the summary and meeting reference atomically', async () => {
    repositories.SalesMeeting.findOne.mockResolvedValue({
      ...meeting,
      transcriptId: 'transcript-1',
    });
    repositories.WorkflowRun.findOne.mockResolvedValue({ ...workflowRun, n8nExecutionId: 'execution-1', claimExpiresAt: new Date(Date.now() + 60_000) });
    repositories.ConversationTranscript.findOne.mockResolvedValue({
      id: 'transcript-1',
      meetingId: 'meeting-1',
      workflowRunId: 'run-1',
    });

    const dto: SaveMeetingSummaryDto = {
      workflowRunId: 'run-1',
      transcriptId: 'transcript-1',
      summary: 'Customer agreed to review the proposal.',
      decisions: [],
      risks: [],
      idempotencyKey: 'run-1',
      n8nExecutionId: 'execution-1',
    };
    const result = await service.saveSummary('meeting-1', dto);

    expect(repositories.ConversationSummary.save).toHaveBeenCalledWith(
      expect.objectContaining({
        meetingId: 'meeting-1',
        transcriptId: 'transcript-1',
        workflowRunId: 'run-1',
      }),
    );
    expect(repositories.SalesMeeting.save).toHaveBeenCalledWith(
      expect.objectContaining({ summaryId: 'summary-1' }),
    );
    expect(result).toMatchObject({
      id: 'summary-1',
      meetingId: 'meeting-1',
      workflowRunId: 'run-1',
      reused: false,
    });
  });

  it('recovers explicit decisions and risks when the n8n callback sends nested empty arrays', async () => {
    const decision = 'Proceed with a technical feasibility assessment before approving the full integration.';
    const risk = 'ERP vendor API compatibility has not been confirmed and could delay implementation or increase costs.';
    const redactedText = [
      'Meeting: CRM Integration Discovery',
      '',
      'Decision:',
      decision,
      '',
      'Risk:',
      risk,
    ].join('\n');

    repositories.SalesMeeting.findOne.mockResolvedValue({
      ...meeting,
      transcriptId: 'transcript-1',
    });
    repositories.WorkflowRun.findOne.mockResolvedValue({
      ...workflowRun,
      n8nExecutionId: 'execution-1',
      claimExpiresAt: new Date(Date.now() + 60_000),
    });
    repositories.ConversationTranscript.findOne.mockResolvedValue({
      id: 'transcript-1',
      meetingId: 'meeting-1',
      workflowRunId: 'run-1',
      redactedText,
    });
    repositories.ConversationSummary.findOne.mockResolvedValue(null);

    await service.saveSummary('meeting-1', {
      workflowRunId: 'run-1',
      n8nExecutionId: 'execution-1',
      transcriptId: 'transcript-1',
      summary: 'CRM and ERP integration feasibility review.',
      decisions: [[]] as unknown as SaveMeetingSummaryDto['decisions'],
      risks: [[]] as unknown as SaveMeetingSummaryDto['risks'],
      idempotencyKey: 'run-1',
    });

    expect(repositories.ConversationSummary.save).toHaveBeenCalledWith(
      expect.objectContaining({
        decisions: [{
          text: decision,
          evidence: 'Decision: ' + decision,
        }],
        risks: [{
          text: risk,
          evidence: 'Risk: ' + risk,
        }],
      }),
    );
  });

  it('rejects a summary callback from an execution that no longer owns the lease', async () => {
    repositories.SalesMeeting.findOne.mockResolvedValue({
      ...meeting,
      transcriptId: 'transcript-1',
    });
    repositories.WorkflowRun.findOne.mockResolvedValue({
      ...workflowRun,
      n8nExecutionId: 'newer-execution',
      claimExpiresAt: new Date(Date.now() + 60_000),
    });

    await expect(service.saveSummary('meeting-1', {
      workflowRunId: 'run-1',
      n8nExecutionId: 'execution-1',
      transcriptId: 'transcript-1',
      summary: 'An old execution must not overwrite this meeting.',
      decisions: [],
      risks: [],
      idempotencyKey: 'run-1',
    })).rejects.toBeInstanceOf(ConflictException);

    expect(repositories.ConversationSummary.save).not.toHaveBeenCalled();
  });

  it('rejects reuse of a summary workflow key with a different summary', async () => {
    repositories.SalesMeeting.findOne.mockResolvedValue({
      ...meeting,
      transcriptId: 'transcript-1',
      summaryId: 'summary-existing',
    });
    repositories.WorkflowRun.findOne.mockResolvedValue({ ...workflowRun });
    repositories.ConversationTranscript.findOne.mockResolvedValue({
      id: 'transcript-1',
      meetingId: 'meeting-1',
      workflowRunId: 'run-1',
    });
    repositories.ConversationSummary.findOne.mockResolvedValue({
      id: 'summary-existing',
      transcriptId: 'transcript-1',
      summary: 'Different saved summary',
      decisions: [],
      risks: [],
    });

    await expect(
      service.saveSummary('meeting-1', {
        workflowRunId: 'run-1',
        transcriptId: 'transcript-1',
        summary: 'Another summary payload',
        decisions: [],
        risks: [],
        idempotencyKey: 'run-1',
        n8nExecutionId: 'execution-1',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('reuses an already confirmed action item when the same action payload is retried', async () => {
    repositories.ConversationSummary.findOne.mockResolvedValue({
      id: 'summary-1',
      workflowRunId: 'run-1',
      meetingId: 'meeting-1',
    });
    repositories.SalesMeeting.findOne.mockResolvedValue({ ...meeting });
    repositories.WorkflowRun.findOne.mockResolvedValue({ ...workflowRun, n8nExecutionId: 'execution-1', claimExpiresAt: new Date(Date.now() + 60_000) });
    repositories.ConversationActionItem.findOne.mockResolvedValue({
      id: 'action-existing',
      summaryId: 'summary-1',
      workflowRunId: 'run-1',
      title: 'Send proposal',
      description: null,
      ownerAttendeeId: 'attendee-1',
      dueDate: null,
      evidence: null,
      confidence: 0.9,
      requiresConfirmation: false,
      status: 'CONFIRMED',
    });

    const dto: SaveMeetingActionItemsDto = {
      workflowRunId: 'run-1',
      idempotencyKey: 'run-1',
      n8nExecutionId: 'execution-1',
      actionItems: [{
        title: 'Send proposal',
        ownerAttendeeId: 'attendee-1',
        confidence: 0.9,
        requiresConfirmation: true,
      }],
    };
    const result = await service.saveActionItems('summary-1', dto);

    expect(repositories.ConversationActionItem.save).not.toHaveBeenCalled();
    expect(result.actionItems).toEqual([{
      id: 'action-existing',
      title: 'Send proposal',
      status: 'CONFIRMED',
      requiresConfirmation: false,
    }]);
  });

  it('rejects action item idempotency keys reused with changed action content', async () => {
    repositories.ConversationSummary.findOne.mockResolvedValue({
      id: 'summary-1',
      workflowRunId: 'run-1',
      meetingId: 'meeting-1',
    });
    repositories.SalesMeeting.findOne.mockResolvedValue({ ...meeting });
    repositories.WorkflowRun.findOne.mockResolvedValue({ ...workflowRun, n8nExecutionId: 'execution-1', claimExpiresAt: new Date(Date.now() + 60_000) });
    repositories.ConversationActionItem.findOne.mockResolvedValue({
      id: 'action-existing',
      summaryId: 'summary-1',
      workflowRunId: 'run-1',
      title: 'Old title',
      description: null,
      ownerAttendeeId: null,
      dueDate: null,
      evidence: null,
      confidence: 0.9,
    });

    await expect(
      service.saveActionItems('summary-1', {
        workflowRunId: 'run-1',
        idempotencyKey: 'run-1',
        n8nExecutionId: 'execution-1',
        actionItems: [{
          title: 'Changed title',
          confidence: 0.9,
          requiresConfirmation: true,
        }],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('serializes action-item confirmation and rejects a second concurrent decision', async () => {
    repositories.ConversationActionItem.findOne.mockResolvedValue({
      id: 'action-1',
      summaryId: 'summary-1',
      workflowRunId: 'run-1',
      title: 'Send proposal',
      description: 'Send the updated proposal',
      ownerAttendeeId: null,
      assignedTo: null,
      dueDate: null,
      evidence: 'Customer requested a proposal',
      confidence: 0.9,
      status: 'PENDING_CONFIRMATION',
      requiresConfirmation: true,
      confirmedBy: null,
      confirmationNote: null,
    });
    repositories.ConversationSummary.findOne.mockResolvedValue({
      id: 'summary-1',
      meetingId: 'meeting-1',
    });
    repositories.SalesMeeting.findOne.mockResolvedValue({ ...meeting });
    repositories.Customer.findOne.mockResolvedValue({ id: 'customer-1' });
    repositories.User.findOne.mockResolvedValue({ id: 'attendee-1', status: UserStatus.ACTIVE });

    const actor: AuthenticatedUser = {
      id: 'owner-1',
      name: 'Owner',
      email: 'owner@example.com',
      role: UserRole.SALES,
      status: UserStatus.ACTIVE,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const dto: ConfirmMeetingActionItemDto = {
      decision: 'CONFIRM',
      assignedTo: 'attendee-1',
      comment: 'Approved',
    };
    const result = await service.confirmActionItem('action-1', dto, actor);

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(repositories.ConversationActionItem.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'action-1' },
        lock: { mode: 'pessimistic_write' },
      }),
    );
    expect(repositories.ConversationActionItem.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'CONFIRMED',
        requiresConfirmation: false,
        confirmedBy: 'owner-1',
        confirmationNote: 'Approved',
      }),
    );
    expect(repositories.CustomerTask.save).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'customer-1',
        leadId: null,
        taskType: 'MEETING_ACTION',
        title: 'Send proposal',
        status: 'OPEN',
        assignedTo: 'attendee-1',
        sourceEntityType: 'ConversationActionItem',
        sourceEntityId: 'action-1',
        idempotencyKey: 'wf11:action-item:action-1',
      }),
    );
    expect(repositories.Notification.save).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'attendee-1',
        type: 'MEETING_ACTION_ASSIGNED',
        customerId: 'customer-1',
        idempotencyKey: 'wf11:action-item:action-1:assigned',
      }),
    );
    expect(result).toMatchObject({
      id: 'action-1',
      status: 'CONFIRMED',
      confirmedBy: 'owner-1',
      assignedTo: 'attendee-1',
      taskId: 'task-1',
    });
  });

  it('creates a Lead-linked CustomerTask when a meeting is not yet converted to a Customer', async () => {
    repositories.ConversationActionItem.findOne.mockResolvedValue({
      id: 'action-lead',
      summaryId: 'summary-1',
      workflowRunId: 'run-1',
      title: 'Send lead proposal',
      description: 'Send the proposal to the lead',
      status: 'PENDING_CONFIRMATION',
      requiresConfirmation: true,
      ownerAttendeeId: null,
      assignedTo: null,
      dueDate: null,
      evidence: 'Lead asked for a proposal',
      confidence: 0.7,
    });
    repositories.ConversationSummary.findOne.mockResolvedValue({
      id: 'summary-1',
      meetingId: 'meeting-1',
    });
    repositories.SalesMeeting.findOne.mockResolvedValue({
      ...meeting,
      customerId: null,
      leadId: 'lead-1',
    });
    repositories.Lead.findOne.mockResolvedValue({
      id: 'lead-1',
      convertedCustomerId: null,
    });
    repositories.User.findOne.mockResolvedValue({
      id: 'assignee-1',
      status: UserStatus.ACTIVE,
    });

    const actor: AuthenticatedUser = {
      id: 'owner-1',
      name: 'Owner',
      email: 'owner@example.com',
      role: UserRole.SALES,
      status: UserStatus.ACTIVE,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await service.confirmActionItem(
      'action-lead',
      { decision: 'CONFIRM', assignedTo: 'assignee-1' },
      actor,
    );

    expect(repositories.Customer.findOne).not.toHaveBeenCalled();
    expect(repositories.CustomerTask.save).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: null,
        leadId: 'lead-1',
        assignedTo: 'assignee-1',
        taskType: 'MEETING_ACTION',
      }),
    );
    expect(result).toMatchObject({
      status: 'CONFIRMED',
      taskId: 'task-1',
      assignedTo: 'assignee-1',
    });
  });

  it('rejects an action item without creating a CustomerTask or assignment notification', async () => {
    repositories.ConversationActionItem.findOne.mockResolvedValue({
      id: 'action-rejected',
      summaryId: 'summary-1',
      workflowRunId: 'run-1',
      title: 'Review budget',
      status: 'PENDING_CONFIRMATION',
      requiresConfirmation: true,
      confirmedBy: null,
      confirmationNote: null,
    });
    repositories.ConversationSummary.findOne.mockResolvedValue({
      id: 'summary-1',
      meetingId: 'meeting-1',
    });
    repositories.SalesMeeting.findOne.mockResolvedValue({ ...meeting });

    const actor: AuthenticatedUser = {
      id: 'owner-1',
      name: 'Owner',
      email: 'owner@example.com',
      role: UserRole.SALES,
      status: UserStatus.ACTIVE,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = await service.confirmActionItem(
      'action-rejected',
      { decision: 'REJECT', comment: 'Not agreed' },
      actor,
    );

    expect(repositories.CustomerTask.save).not.toHaveBeenCalled();
    expect(repositories.Notification.save).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      id: 'action-rejected',
      status: 'REJECTED',
      taskId: null,
    });
  });

  it('requires an active assignee before confirming an action item', async () => {
    repositories.ConversationActionItem.findOne.mockResolvedValue({
      id: 'action-unassigned',
      summaryId: 'summary-1',
      workflowRunId: 'run-1',
      title: 'Arrange follow-up',
      status: 'PENDING_CONFIRMATION',
      requiresConfirmation: true,
      ownerAttendeeId: null,
      assignedTo: null,
    });
    repositories.ConversationSummary.findOne.mockResolvedValue({
      id: 'summary-1',
      meetingId: 'meeting-1',
    });
    repositories.SalesMeeting.findOne.mockResolvedValue({ ...meeting });

    const actor: AuthenticatedUser = {
      id: 'owner-1',
      name: 'Owner',
      email: 'owner@example.com',
      role: UserRole.SALES,
      status: UserStatus.ACTIVE,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await expect(
      service.confirmActionItem('action-unassigned', { decision: 'CONFIRM' }, actor),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repositories.CustomerTask.save).not.toHaveBeenCalled();
  });

  it('commits meeting notifications and terminal workflow state in one transaction', async () => {
    repositories.SalesMeeting.findOne.mockResolvedValue({
      ...meeting,
      summaryId: 'summary-1',
      notificationSentAt: null,
    });
    repositories.WorkflowRun.findOne.mockResolvedValue({
      ...workflowRun,
      n8nExecutionId: 'execution-1',
      claimExpiresAt: new Date(Date.now() + 60_000),
      status: WorkflowStatus.RUNNING,
      outputPayload: {},
    });
    repositories.ConversationSummary.findOne.mockResolvedValue({
      id: 'summary-1',
      meetingId: 'meeting-1',
      workflowRunId: 'run-1',
    });
    repositories.Notification.find.mockResolvedValue([]);

    const dto: NotifyMeetingDto = {
      meetingId: 'meeting-1',
      workflowRunId: 'run-1',
      summaryId: 'summary-1',
      attendeeIds: ['attendee-1'],
      idempotencyKey: 'run-1',
      n8nExecutionId: 'execution-1',
    };
    const result = await service.notify(dto);

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(repositories.Notification.save).toHaveBeenCalledTimes(2);
    expect(repositories.SalesMeeting.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'COMPLETED',
        notificationSentAt: expect.any(Date),
      }),
    );
    expect(repositories.WorkflowRun.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: WorkflowStatus.SUCCESS,
        finishedAt: expect.any(Date),
        claimExpiresAt: null,
      }),
    );
    expect(result).toMatchObject({
      success: true,
      meetingId: 'meeting-1',
      summaryId: 'summary-1',
      notifiedUserIds: ['owner-1', 'attendee-1'],
      reused: false,
    });
  });


  it('creates the meeting and its n8n dispatch intent in the same transaction', async () => {
    repositories.WorkflowRun.findOne.mockResolvedValue(null);
    repositories.Lead.findOne.mockResolvedValue({
      id: 'lead-1',
      ownerId: 'owner-1',
    });
    repositories.User.find.mockResolvedValue([]);

    const dto: StartSalesMeetingDto = {
      leadId: 'lead-1',
      attendeeIds: [],
      transcript:
        'The customer reviewed the enterprise proposal and agreed to the next delivery steps.',
      meetingPurpose: 'Contact: Nguyen Van An, alice@example.com',
      scheduledAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      sourceType: 'MEETING_TRANSCRIPT',
    };
    const actor: AuthenticatedUser = {
      id: 'owner-1',
      name: 'Owner',
      email: 'owner@example.com',
      role: UserRole.SALES,
      status: UserStatus.ACTIVE,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = await service.request(dto, actor, 'meeting-key-0001');

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(repositories.WorkflowRun.save).toHaveBeenCalled();
    expect(repositories.SalesMeeting.save).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduledAt: expect.any(Date),
      }),
    );
    expect(dispatcher.enqueue).toHaveBeenCalledWith(
      manager,
      'N8N_BASE_URL',
      'internal/t12-wf11-sales-meeting',
      expect.objectContaining({
        meetingId: 'meeting-1',
        workflowRunId: 'run-1',
        requestedBy: 'owner-1',
        meetingPurpose: expect.not.stringContaining('Nguyen Van An'),
      }),
    );
    expect(result).toMatchObject({
      workflowRunId: 'run-1',
      meetingId: 'meeting-1',
      status: WorkflowStatus.PENDING,
      reused: false,
    });
  });

  it('rejects future meeting dates before persisting or dispatching transcript analysis', async () => {
    const dto: StartSalesMeetingDto = {
      leadId: 'lead-1',
      attendeeIds: [],
      transcript: 'The customer discussed the proposal and the delivery timeline.',
      scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      sourceType: 'MEETING_TRANSCRIPT',
    };
    const actor: AuthenticatedUser = {
      id: 'owner-1',
      name: 'Owner',
      email: 'owner@example.com',
      role: UserRole.SALES,
      status: UserStatus.ACTIVE,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await expect(
      service.request(dto, actor, 'meeting-key-future'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(repositories.WorkflowRun.findOne).not.toHaveBeenCalled();
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(dispatcher.enqueue).not.toHaveBeenCalled();
  });

  it('rejects invalid meeting date values before persisting or dispatching transcript analysis', async () => {
    const dto: StartSalesMeetingDto = {
      leadId: 'lead-1',
      attendeeIds: [],
      transcript: 'The customer discussed the proposal and the delivery timeline.',
      scheduledAt: 'not-a-date',
      sourceType: 'MEETING_TRANSCRIPT',
    };
    const actor: AuthenticatedUser = {
      id: 'owner-1',
      name: 'Owner',
      email: 'owner@example.com',
      role: UserRole.SALES,
      status: UserStatus.ACTIVE,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await expect(
      service.request(dto, actor, 'meeting-key-invalid'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(repositories.WorkflowRun.findOne).not.toHaveBeenCalled();
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(dispatcher.enqueue).not.toHaveBeenCalled();
  });

  it('blocks new transcript processing in production until policy is explicitly enabled', async () => {
    configService.get.mockImplementation((key: string) =>
      key === 'NODE_ENV' ? 'production' : undefined,
    );

    const dto: StartSalesMeetingDto = {
      leadId: 'lead-1',
      attendeeIds: [],
      transcript: 'The customer discussed the proposal and the delivery timeline.',
      sourceType: 'MEETING_TRANSCRIPT',
    };
    const actor: AuthenticatedUser = {
      id: 'owner-1',
      name: 'Owner',
      email: 'owner@example.com',
      role: UserRole.SALES,
      status: UserStatus.ACTIVE,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await expect(
      service.request(dto, actor, 'meeting-key-0001'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(repositories.WorkflowRun.findOne).not.toHaveBeenCalled();
    expect(dispatcher.enqueue).not.toHaveBeenCalled();
  });
});
