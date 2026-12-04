import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as path from 'path';
import { DataSource, EntityManager, In, MoreThan } from 'typeorm';
import { NotificationType } from '@platform/shared-types';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_PRIORITIES,
  SUPPORT_STATUSES,
  SupportCategory,
  SupportPriority,
  SupportStatus,
  SupportTicketAttachmentOrmEntity,
  SupportTicketMessageOrmEntity,
  SupportTicketOrmEntity,
} from '../../infrastructure/persistence/entities/support.orm-entity';
import { UserOrmEntity } from '../../infrastructure/persistence/entities/user.orm-entity';
import { CompanyOrmEntity } from '../../infrastructure/persistence/entities/company.orm-entity';
import { NotificationOrmEntity } from '../../infrastructure/persistence/entities/notification.orm-entity';
import { FileStorageService } from '../storage/file-storage.service';
import { EmailService } from '../email/email.service';
import { escapeHtml } from '../email/email-templates';
import { EntitlementService } from '../billing/entitlement.service';

export interface Actor {
  tenantId: string;
  userId: string;
  role: string;
}

export interface UploadedSupportFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/** Roles that see every ticket of their firm, not only their own. */
const FIRM_ADMIN_ROLES = new Set(['FIRM_PARTNER', 'FIRM_ADMIN', 'SUPER_ADMIN']);

export const SUPPORT_LIMITS = {
  subjectMax: 200,
  bodyMax: 10_000,
  filesPerMessage: 5,
  fileBytes: 10 * 1024 * 1024,
  ticketsPerUserPerDay: 10,
  activeTicketsPerTenant: 30,
};

/** Stored content type comes from the extension, after the file's first bytes are checked. */
const FILE_TYPES: Record<string, { type: string; check: (b: Buffer) => boolean }> = {
  '.pdf': { type: 'application/pdf', check: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  '.png': { type: 'image/png', check: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  '.jpg': { type: 'image/jpeg', check: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  '.jpeg': { type: 'image/jpeg', check: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  '.xlsx': { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', check: isZip },
  '.docx': { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', check: isZip },
  '.csv': { type: 'text/csv', check: isText },
  '.txt': { type: 'text/plain', check: isText },
};

function isZip(b: Buffer): boolean {
  return b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}
function isText(b: Buffer): boolean {
  return !b.subarray(0, 8192).includes(0);
}

/** Validates one attachment; returns the content type to store it with. */
export function checkSupportFile(f: UploadedSupportFile): string {
  const ext = path.extname(f.originalname || '').toLowerCase();
  const spec = FILE_TYPES[ext];
  if (!spec) {
    throw new UnsupportedMediaTypeException('Attach PDF, PNG, JPG, XLSX, DOCX, CSV or TXT files only.');
  }
  if (!f.size || f.size > SUPPORT_LIMITS.fileBytes) {
    throw new BadRequestException(`"${f.originalname}" is empty or larger than 10 MB.`);
  }
  if (!spec.check(f.buffer)) {
    throw new UnsupportedMediaTypeException(`"${f.originalname}" is not a valid ${ext.slice(1).toUpperCase()} file.`);
  }
  return spec.type;
}

export function ticketRef(n: string | number): string {
  return `BB-${n}`;
}

function appUrl(): string {
  return (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
}

function supportInbox(): string[] {
  return String(process.env.SUPPORT_INBOX_EMAIL || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function autoCloseDays(): number {
  const n = Number(process.env.SUPPORT_AUTO_CLOSE_DAYS);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 7;
}

function cleanText(v: unknown, max: number, label: string, min = 1): string {
  const s = String(v ?? '').replace(/\r\n/g, '\n').trim();
  if (s.length < min) throw new BadRequestException(`${label} is required${min > 1 ? ` (at least ${min} characters)` : ''}.`);
  if (s.length > max) throw new BadRequestException(`${label} is too long (max ${max.toLocaleString('en-IN')} characters).`);
  return s;
}

function displayName(u: Pick<UserOrmEntity, 'firstName' | 'lastName' | 'email'>): string {
  return `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email;
}

/**
 * Support tickets between firm users and BillsnBooks platform staff.
 *
 * Customers see only public messages. Staff (SUPER_ADMIN) also see and write
 * internal notes. Staff reach tickets of any tenant through narrow SECURITY
 * DEFINER lookups and then work inside that tenant's RLS context.
 */
@Injectable()
export class SupportService {
  private readonly logger = new Logger(SupportService.name);

  constructor(
    private readonly uow: UnitOfWorkService,
    private readonly dataSource: DataSource,
    private readonly storage: FileStorageService,
    private readonly email: EmailService,
    private readonly entitlements: EntitlementService,
  ) {}

  // ================================================================ customers

  private async loadCustomer(m: EntityManager, actor: Actor): Promise<UserOrmEntity> {
    const user = await m.findOne(UserOrmEntity, { where: { id: actor.userId, tenantId: actor.tenantId } });
    if (!user || !user.isActive) throw new ForbiddenException('Your account is not active.');
    if (String(user.role).startsWith('CLIENT_') || user.userKind === 'CLIENT_USER') {
      throw new ForbiddenException('Please contact your accountant for help. Support tickets are for firm members.');
    }
    return user;
  }

  /** Loads a ticket the actor may see, or throws 404. */
  private async visibleTicket(m: EntityManager, actor: Actor, id: string, lock = false): Promise<SupportTicketOrmEntity> {
    const t = await m.findOne(SupportTicketOrmEntity, {
      where: { id, tenantId: actor.tenantId },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!t || (!FIRM_ADMIN_ROLES.has(actor.role) && t.createdByUserId !== actor.userId)) {
      throw new NotFoundException('Ticket not found.');
    }
    return t;
  }

  async list(actor: Actor, filter: 'open' | 'closed' | 'all' = 'open') {
    return this.uow.executeInTransaction(async (qr) => {
      await this.loadCustomer(qr.manager, actor);
      const statuses: SupportStatus[] =
        filter === 'closed' ? ['RESOLVED', 'CLOSED'] : filter === 'all' ? [...SUPPORT_STATUSES] : ['OPEN', 'IN_PROGRESS', 'WAITING_ON_CUSTOMER'];
      const rows = await qr.manager.find(SupportTicketOrmEntity, {
        where: {
          tenantId: actor.tenantId,
          status: In(statuses),
          ...(FIRM_ADMIN_ROLES.has(actor.role) ? {} : { createdByUserId: actor.userId }),
        },
        order: { lastMessageAt: 'DESC' },
        take: 200,
      });
      return rows.map((t) => this.summary(t));
    });
  }

  async unreadCount(actor: Actor): Promise<{ unread: number }> {
    return this.uow.executeInTransaction(async (qr) => ({
      unread: await qr.manager.count(SupportTicketOrmEntity, {
        where: { tenantId: actor.tenantId, createdByUserId: actor.userId, customerUnread: true },
      }),
    }));
  }

  async create(
    actor: Actor,
    dto: { subject?: string; category?: string; priority?: string; body?: string; companyId?: string; context?: string },
    files: UploadedSupportFile[] = [],
  ) {
    const subject = cleanText(dto.subject, SUPPORT_LIMITS.subjectMax, 'Subject', 5);
    const body = cleanText(dto.body, SUPPORT_LIMITS.bodyMax, 'Description', 10);
    const category = String(dto.category || 'OTHER').toUpperCase() as SupportCategory;
    if (!SUPPORT_CATEGORIES.includes(category)) throw new BadRequestException('Choose a valid category.');
    const priority = String(dto.priority || 'NORMAL').toUpperCase() as SupportPriority;
    if (!SUPPORT_PRIORITIES.includes(priority)) throw new BadRequestException('Choose a valid priority.');
    const context = this.parseContext(dto.context);
    const prepared = this.prepareFiles(files);

    const uploaded: string[] = [];
    try {
      const result = await this.uow.executeInTransaction(async (qr) => {
        const m = qr.manager;
        const user = await this.loadCustomer(m, actor);

        const since = new Date(Date.now() - 86_400_000);
        const recent = await m.count(SupportTicketOrmEntity, {
          where: { tenantId: actor.tenantId, createdByUserId: actor.userId, createdAt: MoreThan(since) },
        });
        if (recent >= SUPPORT_LIMITS.ticketsPerUserPerDay) {
          throw new HttpException('You have opened many tickets today. Please add to an existing ticket instead.', HttpStatus.TOO_MANY_REQUESTS);
        }
        const active = await m.count(SupportTicketOrmEntity, {
          where: { tenantId: actor.tenantId, status: In(['OPEN', 'IN_PROGRESS', 'WAITING_ON_CUSTOMER']) },
        });
        if (active >= SUPPORT_LIMITS.activeTicketsPerTenant) {
          throw new HttpException('Your firm has many open tickets. Please continue in one of them.', HttpStatus.TOO_MANY_REQUESTS);
        }

        let companyId: string | null = null;
        if (dto.companyId) {
          const company = await m.findOne(CompanyOrmEntity, { where: { id: dto.companyId, tenantId: actor.tenantId } });
          companyId = company ? company.id : null;
        }

        const now = new Date();
        const ticket = await m.save(
          SupportTicketOrmEntity,
          m.create(SupportTicketOrmEntity, {
            tenantId: actor.tenantId,
            companyId,
            createdByUserId: user.id,
            createdByName: displayName(user),
            createdByEmail: user.email,
            subject,
            category,
            priority,
            status: 'OPEN',
            context,
            staffUnread: true,
            customerUnread: false,
            lastMessageAt: now,
            lastCustomerMessageAt: now,
          }),
        );
        const message = await this.addMessage(m, ticket, {
          authorType: 'CUSTOMER',
          authorUserId: user.id,
          authorName: displayName(user),
          body,
          isInternal: false,
        });
        await this.saveFiles(m, ticket, message.id, prepared, uploaded);
        const fresh = await m.findOneOrFail(SupportTicketOrmEntity, { where: { id: ticket.id } });
        return { ticket: fresh, body };
      });

      void this.notifyStaffNewMessage(result.ticket, result.body, true);
      void this.emailCustomer(
        result.ticket,
        `We received your request [${ticketRef(result.ticket.ticketNumber)}]`,
        `<p>Thank you for writing to BillsnBooks support. Your ticket <strong>${ticketRef(result.ticket.ticketNumber)}</strong> (“${escapeHtml(result.ticket.subject)}”) has been received. We'll reply here and by email.</p>`,
      );
      return this.summary(result.ticket);
    } catch (err) {
      await this.removeUploaded(uploaded);
      throw err;
    }
  }

  async get(actor: Actor, id: string) {
    return this.uow.executeInTransaction(async (qr) => {
      await this.loadCustomer(qr.manager, actor);
      const t = await this.visibleTicket(qr.manager, actor, id);
      if (t.customerUnread && t.createdByUserId === actor.userId) {
        await qr.manager.update(SupportTicketOrmEntity, { id: t.id }, { customerUnread: false });
        t.customerUnread = false;
      }
      const thread = await this.thread(qr.manager, t, false);
      return { ...this.summary(t), messages: thread };
    });
  }

  async reply(actor: Actor, id: string, dto: { body?: string }, files: UploadedSupportFile[] = []) {
    const body = cleanText(dto.body, SUPPORT_LIMITS.bodyMax, 'Message');
    const prepared = this.prepareFiles(files);
    const uploaded: string[] = [];
    try {
      const ticket = await this.uow.executeInTransaction(async (qr) => {
        const m = qr.manager;
        const user = await this.loadCustomer(m, actor);
        const t = await this.visibleTicket(m, actor, id, true);
        if (t.status === 'CLOSED') {
          throw new BadRequestException('This ticket is closed. Please open a new ticket and mention ' + ticketRef(t.ticketNumber) + '.');
        }
        const message = await this.addMessage(m, t, {
          authorType: 'CUSTOMER',
          authorUserId: user.id,
          authorName: displayName(user),
          body,
          isInternal: false,
        });
        await this.saveFiles(m, t, message.id, prepared, uploaded);
        const now = new Date();
        const reopen = t.status === 'WAITING_ON_CUSTOMER' || t.status === 'RESOLVED';
        await m.update(
          SupportTicketOrmEntity,
          { id: t.id },
          {
            status: reopen ? 'OPEN' : t.status,
            resolvedAt: reopen ? null : t.resolvedAt,
            staffUnread: true,
            lastMessageAt: now,
            lastCustomerMessageAt: now,
          },
        );
        return m.findOneOrFail(SupportTicketOrmEntity, { where: { id: t.id } });
      });
      void this.notifyStaffNewMessage(ticket, body, false);
      return this.summary(ticket);
    } catch (err) {
      await this.removeUploaded(uploaded);
      throw err;
    }
  }

  /** The customer says the problem is solved. */
  async close(actor: Actor, id: string) {
    return this.uow.executeInTransaction(async (qr) => {
      const m = qr.manager;
      const user = await this.loadCustomer(m, actor);
      const t = await this.visibleTicket(m, actor, id, true);
      if (t.status === 'CLOSED') return this.summary(t);
      await this.addMessage(m, t, {
        authorType: 'SYSTEM',
        authorUserId: user.id,
        authorName: 'System',
        body: `${displayName(user)} closed this ticket.`,
        isInternal: false,
      });
      await m.update(SupportTicketOrmEntity, { id: t.id }, { status: 'CLOSED', closedAt: new Date(), staffUnread: false });
      return this.summary(await m.findOneOrFail(SupportTicketOrmEntity, { where: { id: t.id } }));
    });
  }

  async attachment(actor: Actor, ticketId: string, attachmentId: string) {
    const att = await this.uow.executeInTransaction(async (qr) => {
      await this.loadCustomer(qr.manager, actor);
      const t = await this.visibleTicket(qr.manager, actor, ticketId);
      const a = await qr.manager.findOne(SupportTicketAttachmentOrmEntity, { where: { id: attachmentId, ticketId: t.id } });
      if (!a) throw new NotFoundException('Attachment not found.');
      const msg = await qr.manager.findOne(SupportTicketMessageOrmEntity, { where: { id: a.messageId } });
      if (!msg || msg.isInternal) throw new NotFoundException('Attachment not found.');
      return a;
    });
    return this.readAttachment(att);
  }

  // ==================================================================== staff

  private assertStaff(actor: Actor) {
    if (actor.role !== 'SUPER_ADMIN') throw new ForbiddenException('Platform support staff only.');
  }

  /** The staff member's own record lives in their own tenant. */
  private async staffUser(actor: Actor): Promise<UserOrmEntity> {
    this.assertStaff(actor);
    if (!actor.tenantId) {
      const rows = await this.dataSource.query(
        `SELECT id, email, name, is_active FROM super_admins WHERE id = $1 LIMIT 1`,
        [actor.userId],
      );
      const sa = rows[0];
      if (!sa || !sa.is_active) throw new ForbiddenException('Super Admin staff only.');
      return {
        id: sa.id,
        email: sa.email,
        firstName: sa.name || 'Super Admin',
        lastName: '',
        role: 'SUPER_ADMIN',
        isActive: sa.is_active,
      } as unknown as UserOrmEntity;
    }
    const u = await UnitOfWorkService.runWithContext({ tenantId: actor.tenantId }, () =>
      this.uow.executeInTransaction((qr) => qr.manager.findOne(UserOrmEntity, { where: { id: actor.userId } })),
    );
    if (!u || !u.isActive || u.role !== 'SUPER_ADMIN') throw new ForbiddenException('Platform support staff only.');
    return u;
  }

  private async inTicketTenant<T>(ticketId: string, fn: (m: EntityManager, tenantId: string) => Promise<T>): Promise<T> {
    if (!/^[0-9a-f-]{36}$/i.test(ticketId)) throw new NotFoundException('Ticket not found.');
    const [row] = await this.dataSource.query(`SELECT * FROM support_find_ticket($1)`, [ticketId]);
    if (!row) throw new NotFoundException('Ticket not found.');
    return UnitOfWorkService.runWithContext({ tenantId: row.tenant_id }, () =>
      this.uow.executeInTransaction((qr) => fn(qr.manager, row.tenant_id)),
    );
  }

  async adminList(actor: Actor, q: { status?: string; search?: string; page?: number; pageSize?: number }) {
    await this.staffUser(actor);
    const groups: Record<string, SupportStatus[] | null> = {
      active: ['OPEN', 'IN_PROGRESS'],
      waiting: ['WAITING_ON_CUSTOMER'],
      done: ['RESOLVED', 'CLOSED'],
      all: null,
    };
    const statuses = groups[String(q.status || 'active')] ?? groups.active;
    const pageSize = Math.min(Math.max(Number(q.pageSize) || 50, 1), 200);
    const page = Math.max(Number(q.page) || 1, 1);
    const search = String(q.search || '').trim().slice(0, 100) || null;
    const rows = await this.dataSource.query(`SELECT * FROM support_admin_list($1, $2, $3, $4)`, [
      statuses,
      search,
      pageSize,
      (page - 1) * pageSize,
    ]);
    const counts = await this.dataSource.query(`SELECT * FROM support_admin_counts()`);
    return {
      items: rows.map((r: any) => ({
        id: r.id,
        ref: ticketRef(r.ticket_number),
        tenantName: r.tenant_name,
        planCode: r.plan_code,
        subject: r.subject,
        category: r.category,
        priority: r.priority,
        status: r.status,
        createdByName: r.created_by_name,
        assignedToName: r.assigned_to_name,
        unread: r.staff_unread,
        lastMessageAt: r.last_message_at,
        waitingSince: ['OPEN', 'IN_PROGRESS'].includes(r.status) ? r.last_customer_message_at : null,
        createdAt: r.created_at,
      })),
      total: Number(rows[0]?.total_count ?? 0),
      page,
      pageSize,
      counts: Object.fromEntries(counts.map((c: any) => [c.status, Number(c.n)])),
    };
  }

  async adminGet(actor: Actor, id: string) {
    await this.staffUser(actor);
    return this.inTicketTenant(id, async (m, tenantId) => {
      const t = await m.findOneOrFail(SupportTicketOrmEntity, { where: { id } });
      if (t.staffUnread) {
        await m.update(SupportTicketOrmEntity, { id }, { staffUnread: false });
        t.staffUnread = false;
      }
      const [tenant] = await m.query(`SELECT name FROM tenants WHERE id = $1`, [tenantId]);
      const company = t.companyId ? await m.findOne(CompanyOrmEntity, { where: { id: t.companyId } }) : null;
      const plan = await this.entitlements.getState(tenantId);
      return {
        ...this.summary(t),
        assignedToUserId: t.assignedToUserId,
        createdByEmail: t.createdByEmail,
        context: t.context,
        customer: {
          tenantId,
          tenantName: tenant?.name ?? null,
          companyName: company?.tradeName || company?.legalName || null,
          planName: plan.planName,
          subscriptionStatus: plan.status,
        },
        messages: await this.thread(m, t, true),
      };
    });
  }

  async adminReply(
    actor: Actor,
    id: string,
    dto: { body?: string; internal?: string | boolean; status?: string },
    files: UploadedSupportFile[] = [],
  ) {
    const staff = await this.staffUser(actor);
    const body = cleanText(dto.body, SUPPORT_LIMITS.bodyMax, 'Message');
    const internal = dto.internal === true || dto.internal === 'true';
    const nextStatus = dto.status ? this.validStatus(dto.status) : null;
    const prepared = this.prepareFiles(files);
    const uploaded: string[] = [];
    try {
      const ticket = await this.inTicketTenant(id, async (m) => {
        const t = await m.findOneOrFail(SupportTicketOrmEntity, { where: { id }, lock: { mode: 'pessimistic_write' } });
        const message = await this.addMessage(m, t, {
          authorType: 'STAFF',
          authorUserId: staff.id,
          authorName: displayName(staff),
          body,
          isInternal: internal,
        });
        await this.saveFiles(m, t, message.id, prepared, uploaded);
        const now = new Date();
        const patch: Partial<SupportTicketOrmEntity> = { staffUnread: false };
        if (!t.assignedToUserId) {
          patch.assignedToUserId = staff.id;
          patch.assignedToName = displayName(staff);
        }
        if (!internal) {
          patch.lastMessageAt = now;
          patch.lastStaffReplyAt = now;
          patch.firstStaffReplyAt = t.firstStaffReplyAt ?? now;
          patch.customerUnread = true;
          Object.assign(patch, this.statusPatch(t, nextStatus ?? 'WAITING_ON_CUSTOMER'));
          if (t.createdByUserId) {
            await m.save(
              NotificationOrmEntity,
              m.create(NotificationOrmEntity, {
                tenantId: t.tenantId,
                userId: t.createdByUserId,
                title: `Support replied: ${ticketRef(t.ticketNumber)}`,
                message: t.subject,
                type: NotificationType.SUPPORT_REPLY,
                entityType: 'SUPPORT_TICKET',
                entityId: t.id,
                isRead: false,
              }),
            );
          }
        } else if (nextStatus) {
          Object.assign(patch, this.statusPatch(t, nextStatus));
        }
        await m.update(SupportTicketOrmEntity, { id }, patch);
        return m.findOneOrFail(SupportTicketOrmEntity, { where: { id } });
      });
      if (!internal) {
        const firstName = (staff.firstName || 'Support').trim();
        void this.emailCustomer(
          ticket,
          `Re: ${ticket.subject} [${ticketRef(ticket.ticketNumber)}]`,
          `<p><strong>${escapeHtml(firstName)}</strong> from BillsnBooks support replied:</p>
<blockquote style="margin:0 0 16px;padding:8px 12px;border-left:3px solid #d6d3d1;white-space:pre-wrap">${escapeHtml(body)}</blockquote>`,
        );
      }
      return this.summary(ticket);
    } catch (err) {
      await this.removeUploaded(uploaded);
      throw err;
    }
  }

  async adminUpdate(actor: Actor, id: string, dto: { status?: string; priority?: string; assign?: 'me' | 'none' }) {
    const staff = await this.staffUser(actor);
    const status = dto.status ? this.validStatus(dto.status) : null;
    let priority: SupportPriority | null = null;
    if (dto.priority) {
      priority = String(dto.priority).toUpperCase() as SupportPriority;
      if (!SUPPORT_PRIORITIES.includes(priority)) throw new BadRequestException('Invalid priority.');
    }
    const { ticket, resolvedNow } = await this.inTicketTenant(id, async (m) => {
      const t = await m.findOneOrFail(SupportTicketOrmEntity, { where: { id }, lock: { mode: 'pessimistic_write' } });
      const patch: Partial<SupportTicketOrmEntity> = {};
      if (priority) patch.priority = priority;
      if (dto.assign === 'me') {
        patch.assignedToUserId = staff.id;
        patch.assignedToName = displayName(staff);
      } else if (dto.assign === 'none') {
        patch.assignedToUserId = null;
        patch.assignedToName = null;
      }
      const resolved = status === 'RESOLVED' && t.status !== 'RESOLVED';
      if (status && status !== t.status) {
        Object.assign(patch, this.statusPatch(t, status));
        if (status === 'RESOLVED' || status === 'CLOSED') {
          await this.addMessage(m, t, {
            authorType: 'SYSTEM',
            authorUserId: staff.id,
            authorName: 'System',
            body:
              status === 'RESOLVED'
                ? `Support marked this ticket as resolved. Reply within ${autoCloseDays()} days if you still need help; after that it closes automatically.`
                : 'Support closed this ticket.',
            isInternal: false,
          });
          patch.customerUnread = true;
        }
      }
      if (Object.keys(patch).length) await m.update(SupportTicketOrmEntity, { id }, patch);
      return { ticket: await m.findOneOrFail(SupportTicketOrmEntity, { where: { id } }), resolvedNow: resolved };
    });
    if (resolvedNow) {
      void this.emailCustomer(
        ticket,
        `Resolved: ${ticket.subject} [${ticketRef(ticket.ticketNumber)}]`,
        `<p>We've marked your ticket as resolved. If you still need help, reply within ${autoCloseDays()} days and it will reopen.</p>`,
      );
    }
    return this.summary(ticket);
  }

  async adminAttachment(actor: Actor, ticketId: string, attachmentId: string) {
    await this.staffUser(actor);
    const att = await this.inTicketTenant(ticketId, async (m) => {
      const a = await m.findOne(SupportTicketAttachmentOrmEntity, { where: { id: attachmentId, ticketId } });
      if (!a) throw new NotFoundException('Attachment not found.');
      return a;
    });
    return this.readAttachment(att);
  }

  /** Daily job: close tickets that stayed resolved for SUPPORT_AUTO_CLOSE_DAYS. */
  async autoCloseResolved(): Promise<{ closed: number }> {
    const before = new Date(Date.now() - autoCloseDays() * 86_400_000);
    let closed = 0;
    for (;;) {
      const rows: Array<{ id: string; tenant_id: string }> = await this.dataSource.query(
        `SELECT * FROM support_list_auto_close($1, $2)`,
        [before, 200],
      );
      if (!rows.length) break;
      for (const r of rows) {
        await UnitOfWorkService.runWithContext({ tenantId: r.tenant_id }, () =>
          this.uow.executeInTransaction(async (qr) => {
            const t = await qr.manager.findOne(SupportTicketOrmEntity, { where: { id: r.id }, lock: { mode: 'pessimistic_write' } });
            if (!t || t.status !== 'RESOLVED') return;
            await this.addMessage(qr.manager, t, {
              authorType: 'SYSTEM',
              authorUserId: null,
              authorName: 'System',
              body: `Closed automatically after ${autoCloseDays()} days without a reply.`,
              isInternal: false,
            });
            await qr.manager.update(SupportTicketOrmEntity, { id: t.id }, { status: 'CLOSED', closedAt: new Date() });
            closed++;
          }),
        );
      }
      if (rows.length < 200) break;
    }
    return { closed };
  }

  // ================================================================== helpers

  private validStatus(s: string): SupportStatus {
    const v = String(s).toUpperCase() as SupportStatus;
    if (!SUPPORT_STATUSES.includes(v)) throw new BadRequestException('Invalid status.');
    return v;
  }

  private statusPatch(t: SupportTicketOrmEntity, status: SupportStatus): Partial<SupportTicketOrmEntity> {
    const now = new Date();
    return {
      status,
      resolvedAt: status === 'RESOLVED' ? (t.status === 'RESOLVED' ? t.resolvedAt : now) : status === 'CLOSED' ? t.resolvedAt : null,
      closedAt: status === 'CLOSED' ? now : null,
    };
  }

  private parseContext(raw: unknown): Record<string, string> {
    let obj: any = {};
    // Only page / userAgent / screen are kept (trimmed); anything else is dropped.
    if (typeof raw === 'string' && raw.length < 50_000) {
      try {
        obj = JSON.parse(raw);
      } catch {
        obj = {};
      }
    }
    const out: Record<string, string> = {};
    for (const k of ['page', 'userAgent', 'screen']) {
      if (typeof obj?.[k] === 'string' && obj[k].trim()) out[k] = obj[k].trim().slice(0, 300);
    }
    return out;
  }

  private prepareFiles(files: UploadedSupportFile[] = []) {
    if (files.length > SUPPORT_LIMITS.filesPerMessage) {
      throw new BadRequestException(`Attach at most ${SUPPORT_LIMITS.filesPerMessage} files per message.`);
    }
    return files.map((f) => ({ file: f, contentType: checkSupportFile(f) }));
  }

  private async saveFiles(
    m: EntityManager,
    t: SupportTicketOrmEntity,
    messageId: string,
    prepared: Array<{ file: UploadedSupportFile; contentType: string }>,
    uploaded: string[],
  ) {
    for (const { file, contentType } of prepared) {
      const ext = path.extname(file.originalname).toLowerCase();
      const key = `support/${t.tenantId}/${t.id}/${crypto.randomUUID()}${ext}`;
      await this.storage.put(key, file.buffer, contentType);
      uploaded.push(key);
      await m.save(
        SupportTicketAttachmentOrmEntity,
        m.create(SupportTicketAttachmentOrmEntity, {
          tenantId: t.tenantId,
          ticketId: t.id,
          messageId,
          fileName: path.basename(file.originalname).replace(/[^\w.\- ()]+/g, '_').slice(0, 200),
          contentType,
          sizeBytes: file.size,
          storageKey: key,
        }),
      );
    }
  }

  private async removeUploaded(keys: string[]) {
    for (const k of keys) {
      await this.storage.delete(k).catch((e) => this.logger.warn(`Could not remove orphaned upload ${k}: ${e?.message || e}`));
    }
  }

  private async readAttachment(a: SupportTicketAttachmentOrmEntity) {
    const stored = await this.storage.get(a.storageKey);
    return { body: stored.body, contentType: a.contentType, fileName: a.fileName };
  }

  private addMessage(
    m: EntityManager,
    t: SupportTicketOrmEntity,
    msg: Pick<SupportTicketMessageOrmEntity, 'authorType' | 'authorUserId' | 'authorName' | 'body' | 'isInternal'>,
  ) {
    return m.save(SupportTicketMessageOrmEntity, m.create(SupportTicketMessageOrmEntity, { tenantId: t.tenantId, ticketId: t.id, ...msg }));
  }

  private async thread(m: EntityManager, t: SupportTicketOrmEntity, staffView: boolean) {
    const messages = await m.find(SupportTicketMessageOrmEntity, {
      where: { ticketId: t.id, ...(staffView ? {} : { isInternal: false }) },
      order: { createdAt: 'ASC' },
    });
    const atts = messages.length
      ? await m.find(SupportTicketAttachmentOrmEntity, { where: { messageId: In(messages.map((x) => x.id)) }, order: { createdAt: 'ASC' } })
      : [];
    return messages.map((x) => ({
      id: x.id,
      authorType: x.authorType,
      // Customers see staff by first name only.
      authorName:
        x.authorType === 'STAFF' && !staffView ? `${x.authorName.split(' ')[0]} · BillsnBooks Support` : x.authorName,
      body: x.body,
      isInternal: x.isInternal,
      createdAt: x.createdAt.toISOString(),
      attachments: atts
        .filter((a) => a.messageId === x.id)
        .map((a) => ({ id: a.id, fileName: a.fileName, contentType: a.contentType, sizeBytes: a.sizeBytes })),
    }));
  }

  summary(t: SupportTicketOrmEntity) {
    return {
      id: t.id,
      ref: ticketRef(t.ticketNumber),
      subject: t.subject,
      category: t.category,
      priority: t.priority,
      status: t.status,
      createdByName: t.createdByName,
      assignedToName: t.assignedToName,
      unread: t.customerUnread,
      lastMessageAt: t.lastMessageAt?.toISOString?.() ?? null,
      createdAt: t.createdAt?.toISOString?.() ?? null,
      resolvedAt: t.resolvedAt?.toISOString?.() ?? null,
      closedAt: t.closedAt?.toISOString?.() ?? null,
    };
  }

  private async emailCustomer(t: SupportTicketOrmEntity, subject: string, html: string) {
    if (!t.createdByEmail) return;
    try {
      const link = `${appUrl()}/support/${t.id}`;
      await this.email.send({
        to: [t.createdByEmail],
        subject,
        html: `${html}<p><a href="${escapeHtml(link)}">Open ticket ${ticketRef(t.ticketNumber)}</a></p>
<p style="color:#57534e;font-size:13px">Please reply in the app so your message reaches the support team.</p>`,
      });
    } catch (err) {
      this.logger.warn(`Support email to customer failed for ${ticketRef(t.ticketNumber)}: ${(err as Error)?.message || err}`);
    }
  }

  private async notifyStaffNewMessage(t: SupportTicketOrmEntity, body: string, isNew: boolean) {
    const to = supportInbox();
    if (!to.length) {
      this.logger.warn(`SUPPORT_INBOX_EMAIL is not set: no email for ${ticketRef(t.ticketNumber)}.`);
      return;
    }
    try {
      const plan = await this.entitlements.getState(t.tenantId).catch(() => null);
      const link = `${appUrl()}/admin/support/${t.id}`;
      await this.email.send({
        to,
        subject: `${isNew ? 'New ticket' : 'Customer replied'} ${ticketRef(t.ticketNumber)} [${t.priority}] ${t.subject}`,
        html: `<p><strong>${escapeHtml(t.createdByName)}</strong>${plan ? ` (${escapeHtml(plan.planName)})` : ''} ${isNew ? 'opened a ticket' : 'replied'} · ${escapeHtml(t.category)}</p>
<blockquote style="margin:0 0 16px;padding:8px 12px;border-left:3px solid #d6d3d1;white-space:pre-wrap">${escapeHtml(body.slice(0, 3000))}</blockquote>
<p><a href="${escapeHtml(link)}">Open in the support queue</a></p>`,
      });
    } catch (err) {
      this.logger.warn(`Support inbox email failed for ${ticketRef(t.ticketNumber)}: ${(err as Error)?.message || err}`);
    }
  }
}
