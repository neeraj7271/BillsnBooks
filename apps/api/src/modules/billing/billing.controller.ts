import { Body, Controller, Get, HttpCode, Param, Post, Req, Request } from '@nestjs/common';
import type { Request as ExpressRequest } from 'express';
import { UserRole } from '@platform/shared-types';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { requireContext } from '../../common/http/request-context';
import { BillingService, CheckoutRequest } from './billing.service';

@Controller('v1/billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  /** Plans and prices (public, for a pricing page). */
  @Public()
  @Get('catalog')
  async catalog() {
    return { success: true, data: await this.billing.catalog() };
  }

  @Get('subscription')
  async subscription(@Request() req: any) {
    const { tenantId } = requireContext(req);
    return { success: true, data: await this.billing.subscriptionView(tenantId) };
  }

  @Post('checkout')
  async checkout(@Body() body: CheckoutRequest, @Request() req: any) {
    const { tenantId, userId, role } = requireContext(req);
    return { success: true, data: await this.billing.createCheckout(tenantId, userId, role, body) };
  }

  /** Called by the billing page when Cashfree redirects back. */
  @Post('orders/:orderId/verify')
  @HttpCode(200)
  async verify(@Param('orderId') orderId: string, @Request() req: any) {
    const { tenantId } = requireContext(req);
    return { success: true, data: await this.billing.verifyOrder(tenantId, orderId) };
  }

  @Get('invoices')
  async invoices(@Request() req: any) {
    const { tenantId } = requireContext(req);
    return { success: true, data: await this.billing.listInvoices(tenantId) };
  }

  @Get('invoices/:id')
  async invoice(@Param('id') id: string, @Request() req: any) {
    const { tenantId } = requireContext(req);
    return { success: true, data: await this.billing.getInvoice(tenantId, id) };
  }

  /** Cashfree payment webhook. Authenticated by its HMAC signature, not by a session. */
  @Public()
  @Post('webhooks/cashfree')
  @HttpCode(200)
  async cashfreeWebhook(@Req() req: ExpressRequest) {
    const raw = (req as any).rawBody as string | undefined;
    const result = await this.billing.handleCashfreeWebhook(
      raw ?? '',
      req.headers['x-webhook-timestamp'] as string | undefined,
      req.headers['x-webhook-signature'] as string | undefined,
    );
    return { success: true, data: result };
  }
}

/** Platform staff only. */
@Controller(['v1/admin/billing', 'v1/super-admin/billing'])
export class BillingAdminController {
  constructor(private readonly billing: BillingService) {}

  @Roles(UserRole.SUPER_ADMIN)
  @Get('subscriptions')
  async list() {
    return { success: true, data: await this.billing.adminList() };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Post('tenants/:tenantId/subscription')
  @HttpCode(200)
  async update(
    @Param('tenantId') tenantId: string,
    @Body() body: { planCode?: string; currentPeriodEnd?: string; status?: 'TRIALING' | 'ACTIVE' | 'CANCELLED'; graceDays?: number; notes?: string },
  ) {
    return { success: true, data: await this.billing.adminUpdate(tenantId, body) };
  }
}
