import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  NextBestActionReviewDto,
  SaveMeetingActionItemsDto,
  SaveMeetingSummaryDto,
  NotifyMeetingDto,
} from './t12-workflow.dto.js';

const executionIdDtos = [
  { name: 'NextBestActionReviewDto', dtoClass: NextBestActionReviewDto },
  { name: 'SaveMeetingSummaryDto', dtoClass: SaveMeetingSummaryDto },
  { name: 'SaveMeetingActionItemsDto', dtoClass: SaveMeetingActionItemsDto },
  { name: 'NotifyMeetingDto', dtoClass: NotifyMeetingDto },
] as const;

describe.each(executionIdDtos)('$name n8nExecutionId validation', ({ dtoClass }) => {
  it('accepts a nonblank execution ID', async () => {
    const dto = plainToInstance(dtoClass, {
      n8nExecutionId: 'n8n-execution-123',
    });

    const errors = await validate(dto);

    expect(
      errors.find((error) => error.property === 'n8nExecutionId'),
    ).toBeUndefined();
  });

  it('rejects a whitespace-only execution ID', async () => {
    const dto = plainToInstance(dtoClass, {
      n8nExecutionId: '   ',
    });

    const errors = await validate(dto);
    const executionIdError = errors.find(
      (error) => error.property === 'n8nExecutionId',
    );

    expect(executionIdError?.constraints).toHaveProperty('matches');
  });
});
