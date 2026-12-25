import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCustomerFeedbackSurveysTable1822000000000 implements MigrationInterface {
  name = 'CreateCustomerFeedbackSurveysTable1822000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "customer_feedback_surveys" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "customer_id" uuid NOT NULL,
        "token_hash" character varying(64) NOT NULL,
        "created_by" uuid,
        "recipient_email" character varying(320),
        "email_sent_at" timestamptz,
        "expires_at" timestamptz NOT NULL,
        "used_at" timestamptz,
        "feedback_id" uuid,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_customer_feedback_surveys" PRIMARY KEY ("id"),
        CONSTRAINT "FK_feedback_surveys_customer" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_feedback_surveys_created_by" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_feedback_surveys_feedback" FOREIGN KEY ("feedback_id") REFERENCES "customer_feedback"("id") ON DELETE SET NULL
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_feedback_surveys_customer_id" ON "customer_feedback_surveys" ("customer_id")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "uq_feedback_surveys_token_hash" ON "customer_feedback_surveys" ("token_hash")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "uq_feedback_surveys_token_hash"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_feedback_surveys_customer_id"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "customer_feedback_surveys"`);
  }
}
