import 'reflect-metadata';
import { validate } from 'class-validator';
import {
  NextBestActionReviewDto,
  SaveMeetingActionItemsDto,
  SaveMeetingSummaryDto,
  NotifyMeetingDto,
} from './t12-workflow.dto.js';

const executionIdDtos = [
  ['NextBestActionReviewDto', NextBestActionReviewDto],
  ['SaveMeetingSummaryDto', SaveMeetingSummaryDto],
  ['SaveMeetingActionItemsDto', SaveMeetingActionItemsDto],
  ['NotifyMeetingDto', NotifyMeetingDto],
] as const;

describe.each(executionIdDtos)('%s n8nExecutionId validation', (_name, DtoClass) => {
  const makeDto = (n8nExecutionId: string) =>
    Object.assign(new DtoClass(), { n8nExecutionId });

  it('accepts a nonblank execution ID', async () => {
    const errors = await validate(makeDto('n8n-execution-123'));

    expect(
      errors.find((error) => error.property === 'n8nExecutionId'),
    ).toBeUndefined();
  });

  it('rejects a whitespace-only execution ID', async () => {
    const errors = await validate(makeDto('   '));
    const executionIdError = errors.find(
      (error) => error.property === 'n8nExecutionId',
    );

    expect(executionIdError?.constraints).toHaveProperty('matches');
  });
});
