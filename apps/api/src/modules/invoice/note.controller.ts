import { Body, Controller, Get, Param, Post, Query, Request } from '@nestjs/common';
import { CreateNoteDto } from '@platform/shared-types';
import { requireContext } from '../../common/http/request-context';
import { InvoiceService } from './invoice.service';
import { NoteService } from './note.service';

/**
 * Credit notes (against sales invoices) and debit notes (purchase returns).
 * A created note is read, printed and cancelled through the invoice endpoints.
 */
@Controller('v1/companies/:companyId/notes')
export class NoteController {
  constructor(
    private readonly noteService: NoteService,
    private readonly invoiceService: InvoiceService,
  ) {}

  /** Posted invoices / bills a note of this type can still be raised against. */
  @Get('sources')
  async listSources(
    @Param('companyId') companyId: string,
    @Query('noteType') noteType: string,
    @Query('partyId') partyId: string,
    @Query('search') search: string,
    @Query('voucherId') voucherId: string,
    @Query('limit') limit: string,
    @Request() req: any,
  ) {
    const { tenantId } = requireContext(req);
    return this.noteService.listSources(tenantId, companyId, {
      noteType,
      partyId: partyId || undefined,
      search: search || undefined,
      voucherId: voucherId || undefined,
      limit: limit ? parseInt(limit, 10) : undefined,
    });
  }

  @Post()
  async createNote(@Param('companyId') companyId: string, @Body() dto: CreateNoteDto, @Request() req: any) {
    const { tenantId, userId } = requireContext(req);
    const id = await this.noteService.createNote(tenantId, companyId, userId, dto);
    return this.invoiceService.getInvoice(tenantId, companyId, id);
  }
}
