import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

@Entity('rule_learning_events')
@Index(['tenantId', 'companyId', 'scope', 'createdAt'])
export class RuleLearningEventOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Index()
  @Column({ name: 'company_id', type: 'uuid' })
  companyId!: string;

  @Column({ name: 'scope', type: 'varchar', length: 50 })
  scope!: string;

  @Column({ name: 'field_type', type: 'varchar', length: 50, default: 'ledger' })
  fieldType!: string;

  @Column({ name: 'reference_id', type: 'uuid', nullable: true })
  referenceId!: string | null;

  @Column({ name: 'rule_id', type: 'uuid', nullable: true })
  ruleId!: string | null;

  @Column({ name: 'raw_text', type: 'text' })
  rawText!: string;

  @Column({ name: 'extracted_key', type: 'varchar', length: 300 })
  extractedKey!: string;

  @Column({ name: 'suggested_actions', type: 'jsonb', nullable: true })
  suggestedActions!: Record<string, any> | null;

  @Column({ name: 'suggested_source', type: 'varchar', length: 40, nullable: true })
  suggestedSource!: string | null;

  @Column({ name: 'final_actions', type: 'jsonb', nullable: true })
  finalActions!: Record<string, any> | null;

  @Column({ name: 'user_action', type: 'varchar', length: 30 })
  userAction!: string;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
