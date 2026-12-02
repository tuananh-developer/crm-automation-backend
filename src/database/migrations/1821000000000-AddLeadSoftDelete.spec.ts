import { AddLeadSoftDelete1821000000000 } from './1821000000000-AddLeadSoftDelete.js';

describe('AddLeadSoftDelete1821000000000', () => {
  it('adds the deleted_at column to leads', async () => {
    const queryRunner = {
      query: jest.fn().mockResolvedValue(undefined),
    };

    const migration = new AddLeadSoftDelete1821000000000();
    await migration.up(queryRunner as never);

    expect(queryRunner.query).toHaveBeenCalledWith(
      'ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "deleted_at" timestamptz',
    );
  });

  it('drops deleted_at when rolling back', async () => {
    const queryRunner = {
      query: jest.fn().mockResolvedValue(undefined),
    };

    const migration = new AddLeadSoftDelete1821000000000();
    await migration.down(queryRunner as never);

    expect(queryRunner.query).toHaveBeenCalledWith(
      'ALTER TABLE "leads" DROP COLUMN IF EXISTS "deleted_at"',
    );
  });
});
