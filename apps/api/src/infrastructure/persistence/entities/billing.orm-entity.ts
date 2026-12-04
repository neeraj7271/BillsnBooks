import { Column, CreateDateColumn, Entity, PrimaryColumn, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type BillingCycle = 'MONTHLY' | 'YEARLY';

export interface PlanLimits {
  companies: number;
  users: number;
  storageGb: number;
  whatsappPerMonth: number;
}

/** Platform catalogue (not tenant-scoped). Prices in paise, excluding GST. */
@Entity('billing_plans')
export class BillingPlanOrmEntity {
  @PrimaryColumn({ type: 'varchar', length: 32 })
  code!: string;

  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @Column({ type: 'text', default: '' })
  description!: string;

  @Column({ type: 'varchar', length: 32 })
  segment!: string;

  @Column({ name: 'price_monthly_paise', type: 'integer' })
  priceMonthlyPaise!: number;

  @Column({ name: 'price_yearly_paise', type: 'integer' })
  priceYearlyPaise!: number;

  @Column({ type: 'jsonb' })
  limits!: PlanLimits;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  features!: string[];

  @Column({ name: 'is_public', type: 'boolean', default: true })
  isPublic!: boolean;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @Column({ name: 'sort_order', type: 'integer', default: 0 })
  sortOrder!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

/** One per tenant. The effective state (active / grace / expired) is derived from the dates. */
@Entity('subscriptions')
export class SubscriptionOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid', unique: true })
  tenantId!: string;

  @Column({ name: 'plan_code', type: 'varchar', length: 32 })
  planCode!: string;

  @Column({ name: 'billing_cycle', type: 'varchar', length: 16, nullable: true })
  billingCycle!: BillingCycle | null;

  @Column({ type: 'varchar', length: 16 })
  status!: 'TRIALING' | 'ACTIVE' | 'CANCELLED';

  @Column({ name: 'current_period_start', type: 'timestamptz' })
  currentPeriodStart!: Date;

  @Column({ name: 'current_period_end', type: 'timestamptz' })
  currentPeriodEnd!: Date;

  @Column({ name: 'grace_days', type: 'integer', default: 7 })
  graceDays!: number;

  @Column({ name: 'last_reminder_key', type: 'varchar', length: 64, nullable: true })
  lastReminderKey!: string | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity('billing_orders')
export class BillingOrderOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  /** Our order id, sent to Cashfree as order_id. */
  @Column({ name: 'order_id', type: 'varchar', length: 45, unique: true })
  orderId!: string;

  @Column({ type: 'varchar', length: 16, default: 'CASHFREE' })
  provider!: string;

  @Column({ name: 'cf_order_id', type: 'varchar', length: 64, nullable: true })
  cfOrderId!: string | null;

  @Column({ name: 'plan_code', type: 'varchar', length: 32 })
  planCode!: string;

  @Column({ name: 'billing_cycle', type: 'varchar', length: 16 })
  billingCycle!: BillingCycle;

  @Column({ name: 'taxable_paise', type: 'integer' })
  taxablePaise!: number;

  @Column({ name: 'tax_paise', type: 'integer' })
  taxPaise!: number;

  @Column({ name: 'total_paise', type: 'integer' })
  totalPaise!: number;

  @Column({ name: 'billing_name', type: 'varchar', length: 255 })
  billingName!: string;

  @Column({ type: 'varchar', length: 15, nullable: true })
  gstin!: string | null;

  @Column({ name: 'state_code', type: 'varchar', length: 2 })
  stateCode!: string;

  @Column({ name: 'customer_email', type: 'varchar', length: 255 })
  customerEmail!: string;

  @Column({ name: 'customer_phone', type: 'varchar', length: 20 })
  customerPhone!: string;

  @Column({ type: 'varchar', length: 16, default: 'CREATED' })
  status!: 'CREATED' | 'PAID' | 'EXPIRED' | 'FAILED';

  @Column({ name: 'cf_payment_id', type: 'varchar', length: 64, nullable: true })
  cfPaymentId!: string | null;

  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt!: Date | null;

  /** Set once the paid order has extended the subscription (makes activation idempotent). */
  @Column({ name: 'applied_at', type: 'timestamptz', nullable: true })
  appliedAt!: Date | null;

  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true })
  createdByUserId!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

export interface InvoiceSeller {
  legalName: string;
  gstin: string;
  address: string;
  stateCode: string;
  sacCode: string;
}

@Entity('billing_invoices')
export class BillingInvoiceOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'billing_order_id', type: 'uuid', unique: true })
  billingOrderId!: string;

  @Column({ name: 'invoice_number', type: 'varchar', length: 40, unique: true })
  invoiceNumber!: string;

  @Column({ name: 'invoice_date', type: 'date' })
  invoiceDate!: string;

  @Column({ name: 'plan_code', type: 'varchar', length: 32 })
  planCode!: string;

  @Column({ name: 'plan_name', type: 'varchar', length: 100 })
  planName!: string;

  @Column({ name: 'billing_cycle', type: 'varchar', length: 16 })
  billingCycle!: BillingCycle;

  @Column({ name: 'period_start', type: 'timestamptz' })
  periodStart!: Date;

  @Column({ name: 'period_end', type: 'timestamptz' })
  periodEnd!: Date;

  @Column({ name: 'billing_name', type: 'varchar', length: 255 })
  billingName!: string;

  @Column({ type: 'varchar', length: 15, nullable: true })
  gstin!: string | null;

  @Column({ name: 'place_of_supply', type: 'varchar', length: 2 })
  placeOfSupply!: string;

  @Column({ type: 'jsonb' })
  seller!: InvoiceSeller;

  @Column({ name: 'taxable_paise', type: 'integer' })
  taxablePaise!: number;

  @Column({ name: 'cgst_paise', type: 'integer', default: 0 })
  cgstPaise!: number;

  @Column({ name: 'sgst_paise', type: 'integer', default: 0 })
  sgstPaise!: number;

  @Column({ name: 'igst_paise', type: 'integer', default: 0 })
  igstPaise!: number;

  @Column({ name: 'total_paise', type: 'integer' })
  totalPaise!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity('billing_webhook_events')
export class BillingWebhookEventOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 16 })
  provider!: string;

  /** sha256 of the raw body: the same delivery received twice is stored once. */
  @Column({ name: 'event_key', type: 'varchar', length: 64, unique: true })
  eventKey!: string;

  @Column({ name: 'event_type', type: 'varchar', length: 64, nullable: true })
  eventType!: string | null;

  @Column({ name: 'order_id', type: 'varchar', length: 45, nullable: true })
  orderId!: string | null;

  @Column({ type: 'jsonb' })
  payload!: Record<string, unknown>;

  @CreateDateColumn({ name: 'received_at', type: 'timestamptz' })
  receivedAt!: Date;

  @Column({ name: 'processed_at', type: 'timestamptz', nullable: true })
  processedAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  error!: string | null;
}
