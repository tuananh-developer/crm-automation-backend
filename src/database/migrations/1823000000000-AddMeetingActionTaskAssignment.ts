import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMeetingActionTaskAssignment1823000000000 implements MigrationInterface {
  name = 'AddMeetingActionTaskAssignment1823000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "customer_tasks"
        ALTER COLUMN "customer_id" DROP NOT NULL,
        ADD COLUMN IF NOT EXISTS "lead_id" uuid
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'FK_customer_tasks_lead'
        ) THEN
          ALTER TABLE "customer_tasks"
            ADD CONSTRAINT "FK_customer_tasks_lead"
            FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE;
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'CHK_customer_tasks_customer_or_lead'
        ) THEN
          ALTER TABLE "customer_tasks"
            ADD CONSTRAINT "CHK_customer_tasks_customer_or_lead"
            CHECK ("customer_id" IS NOT NULL OR "lead_id" IS NOT NULL);
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_customer_tasks_lead_id"
      ON "customer_tasks" ("lead_id")
    `);

    await queryRunner.query(`
      ALTER TABLE "conversation_action_items"
        ADD COLUMN IF NOT EXISTS "assigned_to" uuid
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'FK_conversation_action_items_assigned_to'
        ) THEN
          ALTER TABLE "conversation_action_items"
            ADD CONSTRAINT "FK_conversation_action_items_assigned_to"
            FOREIGN KEY ("assigned_to") REFERENCES "users"("id") ON DELETE SET NULL;
        END IF;
      END $$;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const leadOnlyTasksResult: unknown = await queryRunner.query(`
      SELECT COUNT(*)::int AS count
      FROM "customer_tasks"
      WHERE "customer_id" IS NULL AND "lead_id" IS NOT NULL
    `);
    const firstLeadOnlyTask: unknown = Array.isArray(leadOnlyTasksResult)
      ? leadOnlyTasksResult[0]
      : null;
    const leadOnlyTaskCount =
      firstLeadOnlyTask !== null &&
      typeof firstLeadOnlyTask === 'object' &&
      'count' in firstLeadOnlyTask
        ? Number(firstLeadOnlyTask.count)
        : 0;
    if (Number.isFinite(leadOnlyTaskCount) && leadOnlyTaskCount > 0) {
      throw new Error(
        'Cannot revert meeting action task migration while lead-only customer tasks exist.',
      );
    }

    await queryRunner.query(`
      ALTER TABLE "conversation_action_items"
        DROP CONSTRAINT IF EXISTS "FK_conversation_action_items_assigned_to",
        DROP COLUMN IF EXISTS "assigned_to"
    `);
    await queryRunner.query(`
      ALTER TABLE "customer_tasks"
        DROP CONSTRAINT IF EXISTS "CHK_customer_tasks_customer_or_lead",
        DROP CONSTRAINT IF EXISTS "FK_customer_tasks_lead"
    `);
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_customer_tasks_lead_id"');
    await queryRunner.query(`
      ALTER TABLE "customer_tasks"
        DROP COLUMN IF EXISTS "lead_id",
        ALTER COLUMN "customer_id" SET NOT NULL
    `);
  }
}
