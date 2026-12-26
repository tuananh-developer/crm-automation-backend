import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddQuoteEmailDelivery1824000000000 implements MigrationInterface {
  name = 'AddQuoteEmailDelivery1824000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "quotes"
        ADD COLUMN IF NOT EXISTS "email_delivery_status" varchar(24) NOT NULL DEFAULT 'NOT_SENT',
        ADD COLUMN IF NOT EXISTS "email_delivery_attempts" integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "email_delivery_started_at" timestamptz,
        ADD COLUMN IF NOT EXISTS "email_sent_to" varchar(320),
        ADD COLUMN IF NOT EXISTS "email_sent_at" timestamptz,
        ADD COLUMN IF NOT EXISTS "email_provider_message_id" varchar(255),
        ADD COLUMN IF NOT EXISTS "email_last_error" varchar(100)
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'CHK_quotes_email_delivery_status'
        ) THEN
          ALTER TABLE "quotes"
            ADD CONSTRAINT "CHK_quotes_email_delivery_status"
            CHECK ("email_delivery_status" IN ('NOT_SENT', 'PROCESSING', 'SENT', 'FAILED', 'UNKNOWN'));
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'CHK_quotes_email_delivery_attempts'
        ) THEN
          ALTER TABLE "quotes"
            ADD CONSTRAINT "CHK_quotes_email_delivery_attempts"
            CHECK ("email_delivery_attempts" >= 0);
        END IF;
      END $$;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "quotes"
        DROP CONSTRAINT IF EXISTS "CHK_quotes_email_delivery_status",
        DROP CONSTRAINT IF EXISTS "CHK_quotes_email_delivery_attempts",
        DROP COLUMN IF EXISTS "email_delivery_status",
        DROP COLUMN IF EXISTS "email_delivery_attempts",
        DROP COLUMN IF EXISTS "email_delivery_started_at",
        DROP COLUMN IF EXISTS "email_sent_to",
        DROP COLUMN IF EXISTS "email_sent_at",
        DROP COLUMN IF EXISTS "email_provider_message_id",
        DROP COLUMN IF EXISTS "email_last_error"
    `);
  }
}
