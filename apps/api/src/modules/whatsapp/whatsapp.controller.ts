import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Request,
  Res,
} from '@nestjs/common';
import type { Request as ExpressRequest, Response } from 'express';
import { UserRole } from '@platform/shared-types';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { requireContext } from '../../common/http/request-context';
import { WhatsAppService } from './whatsapp.service';
import { WhatsAppCloudClient } from './whatsapp-cloud.client';
import { InvoiceShareService } from './invoice-share.service';

/** Sending an invoice on WhatsApp, and private invoice links. */
@Controller('v1/companies/:companyId/invoices/:invoiceId')
export class InvoiceSharingController {
  constructor(
    private readonly whatsapp: WhatsAppService,
    private readonly shares: InvoiceShareService,
  ) {}

  @Post('whatsapp')
  async send(
    @Param('companyId') companyId: string,
    @Param('invoiceId') invoiceId: string,
    @Body() body: { phone?: string; name?: string },
    @Request() req: any,
  ) {
    const { tenantId, userId } = requireContext(req);
    return { success: true, data: await this.whatsapp.queueInvoice(tenantId, companyId, invoiceId, userId, body || {}) };
  }

  @Get('whatsapp')
  async history(@Param('companyId') companyId: string, @Param('invoiceId') invoiceId: string, @Request() req: any) {
    const { tenantId } = requireContext(req);
    return { success: true, data: await this.whatsapp.listForInvoice(tenantId, companyId, invoiceId) };
  }

  @Post('share-link')
  async createLink(@Param('companyId') companyId: string, @Param('invoiceId') invoiceId: string, @Request() req: any) {
    const { tenantId, userId } = requireContext(req);
    return { success: true, data: await this.shares.createLink(tenantId, companyId, invoiceId, userId) };
  }

  @Post('share-link/revoke')
  @HttpCode(200)
  async revokeLinks(@Param('companyId') companyId: string, @Param('invoiceId') invoiceId: string, @Request() req: any) {
    const { tenantId } = requireContext(req);
    return { success: true, data: await this.shares.revokeAll(tenantId, companyId, invoiceId) };
  }
}

/** The public "View invoice" link. The token is the only credential. */
@Controller('v1/public/invoices')
export class PublicInvoiceController {
  constructor(private readonly shares: InvoiceShareService) {}

  @Public()
  @Get(':token')
  async view(@Param('token') token: string, @Query('render') render: string, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return { success: true, data: await this.shares.resolvePublic(token, render !== '1') };
  }
}

@Controller('v1/whatsapp')
export class WhatsAppController {
  constructor(
    private readonly whatsapp: WhatsAppService,
    private readonly client: WhatsAppCloudClient,
  ) {}

  /** Whether WhatsApp sending is live, and this month's usage against the plan. */
  @Get('status')
  async status(@Request() req: any) {
    const { tenantId } = requireContext(req);
    return { success: true, data: await this.whatsapp.status(tenantId) };
  }

  /** Meta's webhook verification handshake. */
  @Public()
  @Get('webhook')
  verify(@Query() q: Record<string, string>, @Res() res: Response) {
    const expected = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    if (expected && q['hub.mode'] === 'subscribe' && q['hub.verify_token'] === expected) {
      res.status(200).type('text/plain').send(String(q['hub.challenge'] ?? ''));
      return;
    }
    res.status(403).send('Forbidden');
  }

  /** Meta's webhook: message status updates and incoming messages, signed with the app secret. */
  @Public()
  @Post('webhook')
  @HttpCode(200)
  async receive(@Req() req: ExpressRequest) {
    const raw = (req as any).rawBody as string | undefined;
    if (!raw || !this.client.verifySignature(raw, req.headers['x-hub-signature-256'] as string | undefined)) {
      throw new ForbiddenException('Invalid signature.');
    }
    const result = await this.whatsapp.handleWebhook(JSON.parse(raw));
    return { success: true, data: result };
  }
}

/** Platform staff: check the WhatsApp setup end to end with Meta's test template. */
@Controller(['v1/admin/whatsapp', 'v1/super-admin/whatsapp'])
export class WhatsAppAdminController {
  constructor(private readonly whatsapp: WhatsAppService) {}

  @Roles(UserRole.SUPER_ADMIN)
  @Post('test')
  async test(@Body() body: { phone: string }, @Request() req: any) {
    const { tenantId, userId } = requireContext(req);
    return { success: true, data: await this.whatsapp.sendTest(tenantId, userId, body?.phone) };
  }
}
