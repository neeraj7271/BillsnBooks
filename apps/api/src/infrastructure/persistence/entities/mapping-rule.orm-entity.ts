import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

export interface RuleConditions {
  direction?: 'DEBIT' | 'CREDIT';
  minAmount?: number;
  maxAmount?: number;
  channel?: string;
}

export interface RuleActions {
  targetLedgerId?: string | null;
  targetLedgerName?: string | null;
  bookingMode?: string | null;
  partyLedgerId?: string | null;
  gstConfig?: Record<string, any> | null;
  splitTemplate?: Array<Record<string, any>> | null;
}

export interface RuleStats {
  hitCount: number;
  confirmCount: number;
  overrideCount: number;
  lastHitAt: string | null;
  lastLearnedAt: string | null;
}

@Entity('mapping_rules')
@Index(['tenantId', 'companyId', 'scope', 'status'])
@Index(['companyId', 'scope', 'fieldType', 'sourceNorm'])
export class MappingRuleOrmEntity {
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

  @Column({ name: 'match_type', type: 'varchar', length: 30, default: 'exact_norm' })
  matchType!: string;

  @Column({ name: 'source_text', type: 'text' })
  sourceText!: string;

  @Column({ name: 'source_norm', type: 'varchar', length: 300 })
  sourceNorm!: string;

  @Column({ name: 'conditions', type: 'jsonb', default: () => "'{}'" })
  conditions!: RuleConditions;

  @Column({ name: 'actions', type: 'jsonb', default: () => "'{}'" })
  actions!: RuleActions;

  @Column({ name: 'priority', type: 'int', default: 100 })
  priority!: number;

  @Column({ name: 'origin', type: 'varchar', length: 30, default: 'learned' })
  origin!: string;

  @Column({ name: 'confidence_base', type: 'numeric', precision: 4, scale: 2, default: 0.95 })
  confidenceBase!: string;

  @Column({
    name: 'stats',
    type: 'jsonb',
    default: () => "'{\"hitCount\":0,\"confirmCount\":0,\"overrideCount\":0,\"lastHitAt\":null,\"lastLearnedAt\":null}'",
  })
  stats!: RuleStats;

  @Column({ name: 'status', type: 'varchar', length: 20, default: 'active' })
  status!: string;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
