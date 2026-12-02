import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddLeadSoftDelete1821000000000 implements MigrationInterface {
  name = 'AddLeadSoftDelete1821000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "deleted_at" timestamptz`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "leads" DROP COLUMN IF EXISTS "deleted_at"`,
    );
  }
}
