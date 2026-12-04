import { Column, CreateDateColumn, Entity, PrimaryColumn, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type WhatsAppMessageKind = 'INVOICE' | 'PAYMENT_REMINDER' | 'TEST';
export type WhatsAppMessageStatus = 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | 'SKIPPED';

@Entity('whatsapp_messages')
export class WhatsAppMessageOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'company_id', type: 'uuid', nullable: true })
  companyId!: string | null;

  @Column({ type: 'varchar', length: 32 })
  kind!: WhatsAppMessageKind;

  /** The reminder or notification row this message delivers, if any; its status is kept in step. */
  @Column({ name: 'source_type', type: 'varchar', length: 32, nullable: true })
  sourceType!: 'COLLECTION_REMINDER' | 'DISPATCH_LOG' | null;

  @Column({ name: 'source_id', type: 'uuid', nullable: true })
  sourceId!: string | null;

  @Column({ name: 'invoice_id', type: 'uuid', nullable: true })
  invoiceId!: string | null;

  /** International format without "+": 919876543210. */
  @Column({ name: 'to_phone', type: 'varchar', length: 20 })
  toPhone!: string;

  @Column({ name: 'recipient_name', type: 'varchar', length: 255, nullable: true })
  recipientName!: string | null;

  @Column({ name: 'template_name', type: 'varchar', length: 100 })
  templateName!: string;

  @Column({ name: 'template_language', type: 'varchar', length: 10 })
  templateLanguage!: string;

  /** Body text parameters, in template order. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  params!: string[];

  @Column({ type: 'varchar', length: 16, default: 'QUEUED' })
  status!: WhatsAppMessageStatus;

  @Column({ type: 'varchar', length: 16, nullable: true })
  provider!: string | null;

  /** Meta's message id (wamid.…), used to match status webhooks. */
  @Column({ type: 'varchar', length: 128, nullable: true, unique: true })
  wamid!: string | null;

  @Column({ name: 'error_code', type: 'varchar', length: 16, nullable: true })
  errorCode!: string | null;

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage!: string | null;

  @Column({ name: 'pricing_category', type: 'varchar', length: 32, nullable: true })
  pricingCategory!: string | null;

  @Column({ type: 'boolean', nullable: true })
  billable!: boolean | null;

  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true })
  createdByUserId!: string | null;

  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true })
  sentAt!: Date | null;

  @Column({ name: 'delivered_at', type: 'timestamptz', nullable: true })
  deliveredAt!: Date | null;

  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt!: Date | null;

  @Column({ name: 'failed_at', type: 'timestamptz', nullable: true })
  failedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity('whatsapp_opt_outs')
export class WhatsAppOptOutOrmEntity {
  @PrimaryColumn({ type: 'varchar', length: 20 })
  phone!: string;

  @Column({ name: 'opted_out_at', type: 'timestamptz', default: () => 'now()' })
  optedOutAt!: Date;

  @Column({ name: 'last_message', type: 'text', nullable: true })
  lastMessage!: string | null;
}

@Entity('invoice_shares')
export class InvoiceShareOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'company_id', type: 'uuid' })
  companyId!: string;

  @Column({ name: 'invoice_id', type: 'uuid' })
  invoiceId!: string;

  @Column({ name: 'token_hash', type: 'char', length: 64, unique: true })
  tokenHash!: string;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;

  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true })
  createdByUserId!: string | null;

  @Column({ name: 'view_count', type: 'integer', default: 0 })
  viewCount!: number;

  @Column({ name: 'last_viewed_at', type: 'timestamptz', nullable: true })
  lastViewedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
