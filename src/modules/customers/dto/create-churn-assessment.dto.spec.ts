import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateChurnAssessmentDto } from './create-churn-assessment.dto.js';

describe('CreateChurnAssessmentDto evidence whitelist', () => {
  it('accepts canonical evidence emitted by the backend churn context', async () => {
    const dto = plainToInstance(CreateChurnAssessmentDto, {
      evidence: [{
        source: 'interactions',
        signal: 'recorded_interaction_count',
        value: 3,
        observedAt: '2026-11-29T10:00:00.000Z',
        customerId: '7a74a7ba-8445-47c7-84a9-f2cf75c6cf6a',
        leadId: '7a74a7ba-8445-47c7-84a9-f2cf75c6cf6b',
        interactionId: '7a74a7ba-8445-47c7-84a9-f2cf75c6cf6c',
      }],
    });
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors).toHaveLength(0);
  });

  it('rejects undeclared evidence keys under forbidNonWhitelisted', async () => {
    const dto = plainToInstance(CreateChurnAssessmentDto, {
      evidence: [{ source: 'interactions', arbitraryField: 'not-in-contract' }],
    });
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]?.children?.[0]?.children?.[0]?.property).toBe(
      'arbitraryField',
    );
  });
});
