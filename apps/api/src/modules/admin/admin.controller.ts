import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Request,
} from '@nestjs/common';
import { UserRole } from '@platform/shared-types';
import { Roles } from '../../common/decorators/roles.decorator';
import { requireContext } from '../../common/http/request-context';
import { AdminService } from './admin.service';

@Controller('v1/admin')
@Roles(UserRole.SUPER_ADMIN)
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('overview')
  async overview() {
    return { success: true, data: await this.admin.getOverview() };
  }

  @Get('tenants')
  async listTenants(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return {
      success: true,
      data: await this.admin.listTenants({
        search,
        status,
        page: page ? parseInt(page, 10) : 1,
        pageSize: pageSize ? parseInt(pageSize, 10) : 25,
      }),
    };
  }

  @Get('users')
  async listUsers(
    @Query('search') search?: string,
    @Query('role') role?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return {
      success: true,
      data: await this.admin.listUsers({
        search,
        role,
        page: page ? parseInt(page, 10) : 1,
        pageSize: pageSize ? parseInt(pageSize, 10) : 25,
      }),
    };
  }

  @Post('users/:userId/status')
  @HttpCode(200)
  async setUserStatus(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: { isActive: boolean },
    @Request() req?: any,
  ) {
    const { userId: actorUserId } = requireContext(req);
    return {
      success: true,
      data: await this.admin.setUserActive(actorUserId, userId, Boolean(body?.isActive)),
    };
  }

  @Get('system')
  async systemHealth() {
    return { success: true, data: await this.admin.getSystemHealth() };
  }

  @Post('system/outbox/retry')
  @HttpCode(200)
  async retryOutbox() {
    return { success: true, data: await this.admin.retryFailedOutbox() };
  }

  @Get('audit')
  async auditLogs(
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return {
      success: true,
      data: await this.admin.listAuditLogs({
        search,
        page: page ? parseInt(page, 10) : 1,
        pageSize: pageSize ? parseInt(pageSize, 10) : 50,
      }),
    };
  }
}
