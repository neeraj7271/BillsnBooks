import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export const SUPPORT_CATEGORIES = [
  'BILLING',
  'TECHNICAL',
  'GST_ACCOUNTING',
  'DATA_IMPORT',
  'ACCOUNT_ACCESS',
  'FEATURE_REQUEST',
  'OTHER',
] as const;
export const SUPPORT_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;
export const SUPPORT_STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING_ON_CUSTOMER', 'RESOLVED', 'CLOSED'] as const;

export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];
export type SupportPriority = (typeof SUPPORT_PRIORITIES)[number];
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

@Entity('support_tickets')
export class SupportTicketOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  /** Platform-wide number shown as BB-1001. */
  /** Filled by the database sequence; reload the row after insert to read it. */
  @Column({ name: 'ticket_number', type: 'bigint', insert: false, update: false })
  ticketNumber!: string;

  @Column({ name: 'company_id', type: 'uuid', nullable: true })
  companyId!: string | null;

  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true })
  createdByUserId!: string | null;

  @Column({ name: 'created_by_name', type: 'varchar', length: 200 })
  createdByName!: string;

  @Column({ name: 'created_by_email', type: 'varchar', length: 255, nullable: true })
  createdByEmail!: string | null;

  @Column({ type: 'varchar', length: 200 })
  subject!: string;

  @Column({ type: 'varchar', length: 32 })
  category!: SupportCategory;

  @Column({ type: 'varchar', length: 16, default: 'NORMAL' })
  priority!: SupportPriority;

  @Column({ type: 'varchar', length: 24, default: 'OPEN' })
  status!: SupportStatus;

  @Column({ name: 'assigned_to_user_id', type: 'uuid', nullable: true })
  assignedToUserId!: string | null;

  @Column({ name: 'assigned_to_name', type: 'varchar', length: 200, nullable: true })
  assignedToName!: string | null;

  /** Where the customer was when they asked for help (page, browser). */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  context!: Record<string, string>;

  /** Support replied and the customer hasn't opened the ticket since. */
  @Column({ name: 'customer_unread', type: 'boolean', default: false })
  customerUnread!: boolean;

  /** The customer wrote and no staff member has opened the ticket since. */
  @Column({ name: 'staff_unread', type: 'boolean', default: true })
  staffUnread!: boolean;

  @Column({ name: 'last_message_at', type: 'timestamptz', default: () => 'now()' })
  lastMessageAt!: Date;

  @Column({ name: 'last_customer_message_at', type: 'timestamptz', nullable: true })
  lastCustomerMessageAt!: Date | null;

  @Column({ name: 'first_staff_reply_at', type: 'timestamptz', nullable: true })
  firstStaffReplyAt!: Date | null;

  @Column({ name: 'last_staff_reply_at', type: 'timestamptz', nullable: true })
  lastStaffReplyAt!: Date | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt!: Date | null;

  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity('support_ticket_messages')
export class SupportTicketMessageOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'ticket_id', type: 'uuid' })
  ticketId!: string;

  @Column({ name: 'author_type', type: 'varchar', length: 16 })
  authorType!: 'CUSTOMER' | 'STAFF' | 'SYSTEM';

  @Column({ name: 'author_user_id', type: 'uuid', nullable: true })
  authorUserId!: string | null;

  @Column({ name: 'author_name', type: 'varchar', length: 200 })
  authorName!: string;

  @Column({ type: 'text' })
  body!: string;

  /** Staff-only note: never shown to the customer. */
  @Column({ name: 'is_internal', type: 'boolean', default: false })
  isInternal!: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

@Entity('support_ticket_attachments')
export class SupportTicketAttachmentOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'ticket_id', type: 'uuid' })
  ticketId!: string;

  @Column({ name: 'message_id', type: 'uuid' })
  messageId!: string;

  @Column({ name: 'file_name', type: 'varchar', length: 255 })
  fileName!: string;

  @Column({ name: 'content_type', type: 'varchar', length: 120 })
  contentType!: string;

  @Column({ name: 'size_bytes', type: 'integer' })
  sizeBytes!: number;

  @Column({ name: 'storage_key', type: 'varchar', length: 500 })
  storageKey!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
