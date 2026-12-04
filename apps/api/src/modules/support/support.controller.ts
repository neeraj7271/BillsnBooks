import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Request,
  Res,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { UserRole } from '@platform/shared-types';
import { Roles } from '../../common/decorators/roles.decorator';
import { requireContext, requireSuperAdminContext } from '../../common/http/request-context';
import { SUPPORT_LIMITS, SupportService, UploadedSupportFile } from './support.service';

const uploads = FilesInterceptor('files', SUPPORT_LIMITS.filesPerMessage, {
  limits: { fileSize: SUPPORT_LIMITS.fileBytes, files: SUPPORT_LIMITS.filesPerMessage },
});

function sendFile(res: Response, f: { body: Buffer; contentType: string; fileName: string }) {
  res.setHeader('Content-Type', f.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(f.fileName)}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(f.body);
}

/** Firm users: their own support tickets (partners and firm admins see the whole firm's). */
@Controller('v1/support/tickets')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  async list(@Query('status') status: string, @Request() req: any) {
    const filter = status === 'closed' || status === 'all' ? status : 'open';
    return { success: true, data: await this.support.list(requireContext(req), filter) };
  }

  @Get('unread-count')
  async unread(@Request() req: any) {
    return { success: true, data: await this.support.unreadCount(requireContext(req)) };
  }

  @Post()
  @UseInterceptors(uploads)
  async create(@Body() body: any, @UploadedFiles() files: UploadedSupportFile[], @Request() req: any) {
    return { success: true, data: await this.support.create(requireContext(req), body || {}, files || []) };
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string, @Request() req: any) {
    return { success: true, data: await this.support.get(requireContext(req), id) };
  }

  @Post(':id/messages')
  @UseInterceptors(uploads)
  async reply(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: any,
    @UploadedFiles() files: UploadedSupportFile[],
    @Request() req: any,
  ) {
    return { success: true, data: await this.support.reply(requireContext(req), id, body || {}, files || []) };
  }

  @Post(':id/close')
  @HttpCode(200)
  async close(@Param('id', ParseUUIDPipe) id: string, @Request() req: any) {
    return { success: true, data: await this.support.close(requireContext(req), id) };
  }

  @Get(':id/attachments/:attachmentId')
  async attachment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Request() req: any,
    @Res() res: Response,
  ) {
    sendFile(res, await this.support.attachment(requireContext(req), id, attachmentId));
  }
}

/** BillsnBooks staff (SUPER_ADMIN): the support queue across all firms. */
@Controller(['v1/admin/support', 'v1/super-admin/support'])
export class SupportAdminController {
  constructor(private readonly support: SupportService) {}

  @Roles(UserRole.SUPER_ADMIN)
  @Get('tickets')
  async list(@Query() q: any, @Request() req: any) {
    return { success: true, data: await this.support.adminList(requireSuperAdminContext(req), q || {}) };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Get('tickets/:id')
  async get(@Param('id', ParseUUIDPipe) id: string, @Request() req: any) {
    return { success: true, data: await this.support.adminGet(requireSuperAdminContext(req), id) };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Post('tickets/:id/messages')
  @UseInterceptors(uploads)
  async reply(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: any,
    @UploadedFiles() files: UploadedSupportFile[],
    @Request() req: any,
  ) {
    return { success: true, data: await this.support.adminReply(requireSuperAdminContext(req), id, body || {}, files || []) };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Patch('tickets/:id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: any, @Request() req: any) {
    return { success: true, data: await this.support.adminUpdate(requireSuperAdminContext(req), id, body || {}) };
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Get('tickets/:id/attachments/:attachmentId')
  async attachment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Request() req: any,
    @Res() res: Response,
  ) {
    sendFile(res, await this.support.adminAttachment(requireSuperAdminContext(req), id, attachmentId));
  }
}
