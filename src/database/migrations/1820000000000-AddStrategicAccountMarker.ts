import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddStrategicAccountMarker1820000000000 implements MigrationInterface {
  name = 'AddStrategicAccountMarker1820000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "strategic_marked_by" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "strategic_marked_at" timestamptz`,
    );
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'FK_customers_strategic_marked_by'
        ) THEN
          ALTER TABLE "customers"
          ADD CONSTRAINT "FK_customers_strategic_marked_by"
          FOREIGN KEY ("strategic_marked_by") REFERENCES "users"("id")
          ON DELETE SET NULL;
        END IF;
      END
      $$;
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_customers_strategic_marked_by" ON "customers" ("strategic_marked_by")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_customers_strategic_marked_by"`);
    await queryRunner.query(`ALTER TABLE "customers" DROP CONSTRAINT IF EXISTS "FK_customers_strategic_marked_by"`);
    await queryRunner.query(`ALTER TABLE "customers" DROP COLUMN IF EXISTS "strategic_marked_at"`);
    await queryRunner.query(`ALTER TABLE "customers" DROP COLUMN IF EXISTS "strategic_marked_by"`);
  }
}
