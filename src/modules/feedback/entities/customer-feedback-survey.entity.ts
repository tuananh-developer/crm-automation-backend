import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { Customer } from '../../customers/entities/customer.entity.js';
import type { CustomerFeedback } from './customer-feedback.entity.js';
import type { User } from '../../users/entities/user.entity.js';

@Entity('customer_feedback_surveys')
@Index('idx_feedback_surveys_customer_id', ['customerId'])
@Index('uq_feedback_surveys_token_hash', ['tokenHash'], { unique: true })
export class CustomerFeedbackSurvey {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId!: string;

  @Column({ name: 'token_hash', type: 'varchar', length: 64 })
  tokenHash!: string;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy!: string | null;

  @Column({
    name: 'recipient_email',
    type: 'varchar',
    length: 320,
    nullable: true,
  })
  recipientEmail!: string | null;

  @Column({ name: 'email_sent_at', type: 'timestamptz', nullable: true })
  emailSentAt!: Date | null;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ name: 'used_at', type: 'timestamptz', nullable: true })
  usedAt!: Date | null;

  @Column({ name: 'feedback_id', type: 'uuid', nullable: true })
  feedbackId!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @ManyToOne('Customer', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'customer_id' })
  customer?: Customer;

  @ManyToOne('User', { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by' })
  creator?: User | null;

  @ManyToOne('CustomerFeedback', { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'feedback_id' })
  feedback?: CustomerFeedback | null;
}
