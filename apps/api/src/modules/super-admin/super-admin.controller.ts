import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Request,
} from '@nestjs/common';
import { UserRole } from '@platform/shared-types';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { requireSuperAdminContext } from '../../common/http/request-context';
import { SuperAdminService } from './super-admin.service';

@Controller('v1/super-admin')
export class SuperAdminController {
  constructor(private readonly sa: SuperAdminService) {}

  @Public()
  @Post('auth/login')
  @HttpCode(200)
  async login(@Body() body: { email: string; password: string }) {
    return {
      success: true,
      data: await this.sa.login(body?.email, body?.password),
    };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Get('auth/me')
  async me(@Request() req: any) {
    const { userId } = requireSuperAdminContext(req);
    return { success: true, data: await this.sa.getMe(userId) };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Get('overview')
  async overview() {
    return { success: true, data: await this.sa.getOverview() };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Get('clients')
  async listClients(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return {
      success: true,
      data: await this.sa.listClients({
        search,
        status,
        page: page ? parseInt(page, 10) : 1,
        pageSize: pageSize ? parseInt(pageSize, 10) : 25,
      }),
    };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Get('clients/:tenantId')
  async getClientDetail(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return { success: true, data: await this.sa.getClientDetail(tenantId) };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Post('clients/:tenantId/suspend')
  @HttpCode(200)
  async suspendClient(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() body: { isSuspended: boolean; reason?: string },
  ) {
    return {
      success: true,
      data: await this.sa.setClientSuspended(tenantId, Boolean(body?.isSuspended), body?.reason),
    };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Post('clients/:tenantId/features')
  @HttpCode(200)
  async setClientFeature(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() body: { featureKey: string; enabled: boolean; notes?: string },
    @Request() req: any,
  ) {
    const { userId } = requireSuperAdminContext(req);
    return {
      success: true,
      data: await this.sa.setClientFeatureOverride(
        tenantId,
        body?.featureKey,
        Boolean(body?.enabled),
        body?.notes,
        userId,
      ),
    };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Delete('clients/:tenantId/features/:featureKey')
  async clearClientFeature(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('featureKey') featureKey: string,
  ) {
    return {
      success: true,
      data: await this.sa.clearClientFeatureOverride(tenantId, featureKey),
    };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Get('plans')
  async listPlans() {
    return { success: true, data: await this.sa.listPlans() };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Patch('plans/:code')
  async updatePlan(@Param('code') code: string, @Body() body: any) {
    return { success: true, data: await this.sa.updatePlan(code, body || {}) };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Get('features')
  async listFeatures() {
    return { success: true, data: await this.sa.listFeatures() };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Patch('features/:featureKey')
  async toggleGlobalFeature(
    @Param('featureKey') featureKey: string,
    @Body() body: { isGloballyEnabled: boolean },
  ) {
    return {
      success: true,
      data: await this.sa.toggleGlobalFeature(featureKey, Boolean(body?.isGloballyEnabled)),
    };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Get('payments')
  async listPayments(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return {
      success: true,
      data: await this.sa.listPayments({
        search,
        status,
        page: page ? parseInt(page, 10) : 1,
        pageSize: pageSize ? parseInt(pageSize, 10) : 25,
      }),
    };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Post('payments/offline')
  @HttpCode(200)
  async recordOfflinePayment(
    @Body()
    body: {
      tenantId: string;
      planCode: string;
      billingCycle: 'MONTHLY' | 'YEARLY';
      amountPaise: number;
      reference: string;
      notes?: string;
    },
  ) {
    return {
      success: true,
      data: await this.sa.recordOfflinePayment(body),
    };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Get('users')
  async listUsers(
    @Query('search') search?: string,
    @Query('role') role?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return {
      success: true,
      data: await this.sa.listUsers({
        search,
        role,
        page: page ? parseInt(page, 10) : 1,
        pageSize: pageSize ? parseInt(pageSize, 10) : 25,
      }),
    };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Post('users/:userId/status')
  @HttpCode(200)
  async setUserStatus(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: { isActive: boolean },
    @Request() req: any,
  ) {
    const { userId: actorUserId } = requireSuperAdminContext(req);
    return {
      success: true,
      data: await this.sa.setUserActive(actorUserId, userId, Boolean(body?.isActive)),
    };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Get('system')
  async systemHealth() {
    return { success: true, data: await this.sa.getSystemHealth() };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Post('system/outbox/retry')
  @HttpCode(200)
  async retryOutbox() {
    return { success: true, data: await this.sa.retryFailedOutbox() };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Get('audit')
  async auditLogs(
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return {
      success: true,
      data: await this.sa.listAuditLogs({
        search,
        page: page ? parseInt(page, 10) : 1,
        pageSize: pageSize ? parseInt(pageSize, 10) : 50,
      }),
    };
  }
}
