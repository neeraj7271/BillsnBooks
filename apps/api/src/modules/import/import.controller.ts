import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Res,
  UseInterceptors,
  UploadedFile,
  Request,
  BadRequestException,
} from '@nestjs/common';
import { Response } from 'express';
import { requireContext } from '../../common/http/request-context';
import { FileInterceptor } from '@nestjs/platform-express';
import { ImportService } from './import.service';
import { ExcelTemplateService, TemplateType } from './excel-template.service';
import { BulkResolveMastersDto } from './import-masters.service';
import { IMPORT_MAX_FILE_BYTES } from './file-parser.service';
import {
  ColumnMappingConfig,
  BulkFixRowsRequest,
  RiskApprovalState,
  ImportType,
} from '@platform/shared-types';

@Controller('v1/companies/:companyId/imports')
export class ImportController {
  constructor(
    private readonly importService: ImportService,
    private readonly templateService: ExcelTemplateService,
  ) {}

  private getContext(req: any, companyId: string) {
    const { tenantId, userId } = requireContext(req);
    return { tenantId, userId, companyId };
  }

  @Post('parse-masters')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: IMPORT_MAX_FILE_BYTES, files: 1 } }))
  async parseMasters(
    @UploadedFile() file: Express.Multer.File,
    @Body('masterType') masterType: 'PARTIES_MASTER' | 'ITEMS_MASTER' = 'PARTIES_MASTER',
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException('No file uploaded. Please attach an Excel (.xlsx) or CSV file.');
    }
    const kind = masterType === 'ITEMS_MASTER' ? 'ITEMS_MASTER' : 'PARTIES_MASTER';
    return {
      success: true,
      data: await this.importService.parseMasterExcel(file.buffer, file.originalname, kind),
    };
  }

  @Post('import-masters')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: IMPORT_MAX_FILE_BYTES, files: 1 } }))
  async importMasters(
    @Param('companyId') companyId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('masterType') masterType: 'PARTIES_MASTER' | 'ITEMS_MASTER' = 'PARTIES_MASTER',
    @Request() req?: any,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException('No file uploaded. Please attach an Excel (.xlsx) or CSV file.');
    }
    const { tenantId } = this.getContext(req, companyId);
    const kind = masterType === 'ITEMS_MASTER' ? 'ITEMS_MASTER' : 'PARTIES_MASTER';
    return {
      success: true,
      data: await this.importService.importMasterExcel(
        tenantId,
        companyId,
        file.buffer,
        file.originalname,
        kind,
      ),
    };
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: IMPORT_MAX_FILE_BYTES, files: 1 } }))
  async uploadFile(
    @Param('companyId') companyId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('importType') importType: ImportType = ImportType.SALES_REGISTER,
    @Body('branchId') branchId?: string,
    @Body('bankLedgerId') bankLedgerId?: string,
    @Request() req?: any,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException('No file uploaded. Please attach an Excel (.xlsx) or CSV file.');
    }

    const { tenantId, userId } = this.getContext(req, companyId);
    const result = await this.importService.uploadFile(
      tenantId,
      companyId,
      userId,
      file.buffer,
      file.originalname,
      branchId || undefined,
      importType || ImportType.SALES_REGISTER,
      bankLedgerId || undefined,
    );

    return {
      success: true,
      data: result,
    };
  }

  @Post(':batchId/map')
  async applyMapping(
    @Param('companyId') companyId: string,
    @Param('batchId') batchId: string,
    @Body() mapping: ColumnMappingConfig,
    @Request() req?: any,
  ) {
    const { tenantId } = this.getContext(req, companyId);
    const batch = await this.importService.applyMappingAndValidate(
      tenantId,
      companyId,
      batchId,
      mapping,
    );

    return {
      success: true,
      data: batch,
    };
  }

  @Get()
  async listBatches(@Param('companyId') companyId: string, @Request() req?: any) {
    const { tenantId } = this.getContext(req, companyId);
    const batches = await this.importService.listBatches(tenantId, companyId);
    return {
      success: true,
      data: batches,
    };
  }

  @Get(':batchId')
  async getBatch(
    @Param('companyId') companyId: string,
    @Param('batchId') batchId: string,
    @Request() req?: any,
  ) {
    const { tenantId } = this.getContext(req, companyId);
    const batch = await this.importService.getBatch(tenantId, companyId, batchId);
    return {
      success: true,
      data: batch,
    };
  }

  @Get(':batchId/rows')
  async getBatchRows(
    @Param('companyId') companyId: string,
    @Param('batchId') batchId: string,
    @Query('status') status?: RiskApprovalState,
    @Query('page') page: string = '1',
    @Query('limit') limit: string = '50',
    @Request() req?: any,
  ) {
    const { tenantId } = this.getContext(req, companyId);
    const result = await this.importService.getBatchRows(
      tenantId,
      companyId,
      batchId,
      status && Object.values(RiskApprovalState).includes(status) ? status : undefined,
      parseInt(page, 10),
      parseInt(limit, 10),
    );

    return {
      success: true,
      data: result,
    };
  }

  @Patch(':batchId/rows/bulk-fix')
  async bulkFix(
    @Param('companyId') companyId: string,
    @Param('batchId') batchId: string,
    @Body() body: BulkFixRowsRequest,
    @Request() req?: any,
  ) {
    const { tenantId } = this.getContext(req, companyId);
    if (!body || typeof body.targetField !== 'string') throw new BadRequestException('targetField is required.');
    if (body.rowIds !== undefined && !Array.isArray(body.rowIds)) throw new BadRequestException('rowIds must be an array.');
    const batch = await this.importService.bulkFixRows(tenantId, companyId, batchId, body);
    return {
      success: true,
      data: batch,
    };
  }

  /** Remove staged rows from the batch (they will not be imported). */
  @Post(':batchId/rows/exclude')
  async excludeRows(
    @Param('companyId') companyId: string,
    @Param('batchId') batchId: string,
    @Body('rowIds') rowIds: string[],
    @Request() req?: any,
  ) {
    const { tenantId } = this.getContext(req, companyId);
    const batch = await this.importService.excludeRows(tenantId, companyId, batchId, rowIds);
    return { success: true, data: batch };
  }

  @Patch(':batchId/rows/:rowId')
  async updateRow(
    @Param('companyId') companyId: string,
    @Param('batchId') batchId: string,
    @Param('rowId') rowId: string,
    @Body() body: Record<string, any>,
    @Request() req?: any,
  ) {
    const { tenantId } = this.getContext(req, companyId);
    const row = await this.importService.updateRowAndRevalidate(tenantId, companyId, batchId, rowId, body);
    return {
      success: true,
      data: row,
    };
  }

  @Post(':batchId/approve')
  async approveBatch(
    @Param('companyId') companyId: string,
    @Param('batchId') batchId: string,
    @Request() req?: any,
  ) {
    const { tenantId, userId } = this.getContext(req, companyId);
    const batch = await this.importService.approveBatch(tenantId, companyId, batchId, userId);
    return {
      success: true,
      data: batch,
    };
  }

  @Get('templates/:type')
  async downloadTemplate(
    @Param('companyId') companyId: string,
    @Param('type') type: TemplateType,
    @Res() res: Response,
    @Request() req?: any,
  ) {
    this.getContext(req, companyId);
    const allowed: TemplateType[] = ['sales-invoices', 'purchase-bills', 'bank-statement', 'parties-master', 'items-master'];
    if (!allowed.includes(type)) throw new BadRequestException(`Unknown template '${type}'.`);
    const buffer = await this.templateService.generateTemplate(type, companyId);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${type}-template.xlsx"`,
    );
    res.send(buffer);
  }

  @Get(':batchId/masters/scan')
  async scanMissingMasters(
    @Param('companyId') companyId: string,
    @Param('batchId') batchId: string,
    @Request() req?: any,
  ) {
    const { tenantId } = this.getContext(req, companyId);
    const scanResult = await this.importService.scanBatchMissingMasters(tenantId, companyId, batchId);
    return {
      success: true,
      data: scanResult,
    };
  }

  @Post(':batchId/masters/resolve')
  async resolveMissingMasters(
    @Param('companyId') companyId: string,
    @Param('batchId') batchId: string,
    @Body() body: BulkResolveMastersDto,
    @Request() req?: any,
  ) {
    const { tenantId } = this.getContext(req, companyId);
    const result = await this.importService.resolveBatchMasters(tenantId, companyId, batchId, body);
    return {
      success: true,
      data: result,
    };
  }

  /** Dry run of the GST split fix: current vs corrected amounts per row. */
  @Get(':batchId/auto-fix-gst/preview')
  async previewAutoFixGst(@Param('companyId') companyId: string, @Param('batchId') batchId: string, @Request() req?: any) {
    const { tenantId } = this.getContext(req, companyId);
    return { success: true, data: await this.importService.previewGstFix(tenantId, companyId, batchId) };
  }

  @Post(':batchId/auto-fix-gst')
  async autoFixGst(
    @Param('companyId') companyId: string,
    @Param('batchId') batchId: string,
    @Body('rowIds') rowIds?: string[],
    @Request() req?: any,
  ) {
    const { tenantId } = this.getContext(req, companyId);
    if (rowIds !== undefined && !Array.isArray(rowIds)) throw new BadRequestException('rowIds must be an array.');
    const result = await this.importService.autoFixBatchGst(tenantId, companyId, batchId, rowIds);
    return { success: true, data: result };
  }

  /** The invoice / voucher a row will become (optionally with unsaved edits applied). Saves nothing. */
  @Post(':batchId/rows/:rowId/preview')
  async previewRow(
    @Param('companyId') companyId: string,
    @Param('batchId') batchId: string,
    @Param('rowId') rowId: string,
    @Body() patch: Record<string, any>,
    @Request() req?: any,
  ) {
    const { tenantId } = this.getContext(req, companyId);
    return { success: true, data: await this.importService.previewRow(tenantId, companyId, batchId, rowId, patch || {}) };
  }

  @Get(':batchId/ledger-options')
  async ledgerOptions(@Param('companyId') companyId: string, @Param('batchId') batchId: string, @Request() req?: any) {
    const { tenantId } = this.getContext(req, companyId);
    return { success: true, data: await this.importService.ledgerOptions(tenantId, companyId, batchId) };
  }

  /** Re-check rows against current masters (e.g. after parties were created elsewhere). */
  @Post(':batchId/revalidate')
  async revalidate(@Param('companyId') companyId: string, @Param('batchId') batchId: string, @Request() req?: any) {
    const { tenantId } = this.getContext(req, companyId);
    return { success: true, data: await this.importService.revalidate(tenantId, companyId, batchId) };
  }

  /** Delete an import that has not posted anything. */
  @Delete(':batchId')
  async deleteBatch(@Param('companyId') companyId: string, @Param('batchId') batchId: string, @Request() req?: any) {
    const { tenantId } = this.getContext(req, companyId);
    return { success: true, data: await this.importService.deleteBatch(tenantId, companyId, batchId) };
  }

  @Get(':batchId/missing-ledgers-template')
  async downloadMissingLedgersTemplate(
    @Param('companyId') companyId: string,
    @Param('batchId') batchId: string,
    @Res() res: Response,
    @Request() req?: any,
  ) {
    const { tenantId } = this.getContext(req, companyId);
    const { items, ledgerGroupNames, isBankStatement } = await this.importService.getMissingLedgersTemplateData(
      tenantId,
      companyId,
      batchId,
    );
    const buffer = await this.templateService.generateMissingLedgersTemplate(
      items,
      ledgerGroupNames,
      isBankStatement,
    );
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="missing-parties-ledgers-${batchId.slice(0, 8)}.xlsx"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  @Post(':batchId/parse-bulk-ledgers')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: IMPORT_MAX_FILE_BYTES, files: 1 } }))
  async parseBulkLedgersFile(
    @Param('companyId') companyId: string,
    @Param('batchId') batchId: string,
    @UploadedFile() file: Express.Multer.File,
    @Request() req?: any,
  ) {
    if (!file) throw new BadRequestException('File is required');
    const { tenantId } = this.getContext(req, companyId);
    const data = await this.importService.parseBulkLedgersFile(
      tenantId,
      companyId,
      batchId,
      file.buffer,
      file.originalname,
    );
    return { success: true, data };
  }

  @Post(':batchId/post')
  async postBatch(
    @Param('companyId') companyId: string,
    @Param('batchId') batchId: string,
    @Request() req?: any,
  ) {
    const { tenantId, userId } = this.getContext(req, companyId);
    const result = await this.importService.postBatchToVouchers(tenantId, companyId, userId, batchId);
    return {
      success: true,
      data: result,
    };
  }
}

