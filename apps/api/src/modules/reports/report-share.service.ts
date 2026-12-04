import { Injectable, NotFoundException, GoneException } from '@nestjs/common';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import { ReportShareOrmEntity } from '../../infrastructure/persistence/entities/report-share.orm-entity';
import { CompanyOrmEntity } from '../../infrastructure/persistence/entities/company.orm-entity';
import {
  ReportShareRequestDto,
  ReportShareResponseDto,
} from '@platform/shared-types';
import * as crypto from 'crypto';
import { EmailService } from '../email/email.service';
import { reportShareEmail } from '../email/email-templates';

@Injectable()
export class ReportShareService {
  constructor(
    private readonly uow: UnitOfWorkService,
    private readonly email: EmailService,
  ) {}

  /**
   * Create an expiring share token for a report and the links to send it.
   * When a recipient email is given, the link is emailed after the share is
   * saved; emailSent is true only if the email provider accepted the message.
   * The link is always returned so it can be copied or sent on WhatsApp.
   */
  async createReportShare(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: ReportShareRequestDto,
    baseUrl: string,
  ): Promise<ReportShareResponseDto & { whatsappUrl: string }> {
    const created = await this.uow.executeInTransaction(async (qr) => {
      const company = await qr.manager.findOne(CompanyOrmEntity, {
        where: { id: companyId, tenantId },
      });
      if (!company) {
        throw new NotFoundException(`Company '${companyId}' not found for this tenant.`);
      }
      const companyName = company.legalName;

      const token = `rpt_${crypto.randomBytes(16).toString('hex')}`;
      const days = Math.min(Math.max(Number(dto.expiresInDays) || 7, 1), 90);
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + days);
      const title = dto.reportTitle || dto.reportKey?.replace(/_/g, ' ') || 'Financial Report';

      const share = qr.manager.create(ReportShareOrmEntity, {
        tenantId,
        companyId,
        userId,
        reportKey: dto.reportKey,
        reportTitle: title,
        filters: dto.filters || {},
        format: dto.format || 'PDF',
        token,
        recipientEmail: dto.recipientEmail || null,
        recipientPhone: dto.recipientPhone || null,
        shareChannel: dto.recipientEmail ? 'EMAIL' : 'LINK',
        expiresAt,
        downloadCount: 0,
      });
      await qr.manager.save(ReportShareOrmEntity, share);

      const shareUrl = `${baseUrl}/reports/shared/${token}`;
      const whatsappShareText = encodeURIComponent(
        `Hello,\n\nPlease find the ${title} shared by ${companyName}.\n` +
          (dto.personalMessage ? `Note: "${dto.personalMessage}"\n` : '') +
          `\nSecure download link (valid for ${days} days):\n${shareUrl}`,
      );
      const phone = (dto.recipientPhone || '').replace(/\D/g, '');
      const whatsappUrl = phone ? `https://wa.me/${phone}?text=${whatsappShareText}` : `https://wa.me/?text=${whatsappShareText}`;

      return {
        shareId: share.id,
        token: share.token,
        shareUrl,
        whatsappUrl,
        whatsappShareText,
        expiresAt: share.expiresAt.toISOString(),
        emailSent: false,
        emailContext: { companyName, title, days },
      };
    });

    const { emailContext, ...response } = created;
    if (dto.recipientEmail) {
      const content = reportShareEmail({
        companyName: emailContext.companyName,
        reportTitle: emailContext.title,
        shareUrl: response.shareUrl,
        days: emailContext.days,
        personalMessage: dto.personalMessage,
      });
      const result = await this.email.send({ to: [dto.recipientEmail.trim()], ...content });
      response.emailSent = result.status === 'ACCEPTED';
    }
    return response;
  }

  /**
   * Resolve a share token (public, unauthenticated). The tenant is taken from
   * the token row, never from the caller. `countAccess` increments the view
   * counter (page views count; the file downloads they trigger do not).
   */
  async resolveSharedReport(
    token: string,
    opts: { countAccess: boolean } = { countAccess: true },
  ): Promise<ReportShareOrmEntity & { companyName: string }> {
    return this.uow.executeInTransaction(async (qr) => {
      const rows = await qr.query(
        `SELECT id, tenant_id AS "tenantId", expires_at AS "expiresAt" FROM resolve_shared_report_by_token($1)`,
        [token],
      );
      const found = rows?.[0];
      if (!found) {
        throw new NotFoundException('Shared report link does not exist or has been revoked.');
      }
      if (new Date() > new Date(found.expiresAt)) {
        throw new GoneException('This report link has expired. Please request an updated share link.');
      }
      await qr.query(`SELECT set_config('app.tenant_id', $1, true)`, [found.tenantId]);
      const share = await qr.manager.findOne(ReportShareOrmEntity, {
        where: { id: found.id, tenantId: found.tenantId },
      });
      if (!share) {
        throw new NotFoundException('Shared report link does not exist or has been revoked.');
      }
      if (opts.countAccess) {
        share.downloadCount++;
        await qr.manager.save(ReportShareOrmEntity, share);
      }
      const company = await qr.manager.findOne(CompanyOrmEntity, {
        where: { id: share.companyId, tenantId: share.tenantId },
      });
      return Object.assign(share, { companyName: company?.legalName || '' });
    });
  }
}
