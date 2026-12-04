import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  Body,
  Request,
  Res,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { requireContext } from '../../common/http/request-context';
import { ReportsService } from './reports.service';
import { ReportExportService } from './report-export.service';
import { ReportShareService } from './report-share.service';
import { PdfRenderService } from './pdf-render.service';
import { GstReportService } from './gst-report.service';
import { ReportShareRequestDto } from '@platform/shared-types';
import { fyStartOf, todayIso } from './report-helpers';

type Cell = string | number;
interface ExportOptions {
  format?: string;
  fromDate?: string;
  toDate?: string;
  watermark?: string;
  ledgerId?: string;
}

/** Report keys whose data comes from the payables summary, and the view each one uses. */
const PAYABLES_VIEWS: Record<string, string> = {
  PAYABLES_SUMMARY: 'summary',
  ADVANCE_TO_VENDORS: 'advances',
  RECEIPTS_FROM_VENDORS: 'receipts',
  VENDORS_VOUCHER_TYPES: 'non-purchase',
};

@Controller('v1')
export class ReportsController {
  constructor(
    private readonly reportsService: ReportsService,
    private readonly exportService: ReportExportService,
    private readonly shareService: ReportShareService,
    private readonly pdfRenderService: PdfRenderService,
    private readonly gstReportService: GstReportService,
  ) {}

  private getContext(req: any) {
    return requireContext(req);
  }

  // --- Catalog & Favorites ---

  @Get('companies/:companyId/reports/catalog')
  async listCatalog(@Param('companyId') companyId: string, @Request() req: any) {
    const { tenantId, userId } = this.getContext(req);
    return await this.reportsService.listReportCatalogWithFavorites(tenantId, companyId, userId);
  }

  @Post('companies/:companyId/reports/favorites/:key/toggle')
  async toggleFavorite(@Param('companyId') companyId: string, @Param('key') key: string, @Request() req: any) {
    const { tenantId, userId } = this.getContext(req);
    return await this.reportsService.toggleFavoriteReport(tenantId, companyId, userId, key);
  }

  // --- Customer & Item Sales ---

  @Get('companies/:companyId/reports/customer-sales')
  async getCustomerSales(
    @Param('companyId') companyId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    return await this.reportsService.getCustomerSalesReport(tenantId, companyId, fromDate, toDate);
  }

  @Get('companies/:companyId/reports/item-sales')
  async getItemSales(
    @Param('companyId') companyId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    return await this.reportsService.getItemSalesReport(tenantId, companyId, fromDate, toDate);
  }

  // --- Purchases & Expenses ---

  @Get('companies/:companyId/reports/expenses/monthly')
  async getExpensesMonthly(
    @Param('companyId') companyId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    return await this.reportsService.getExpensesMonthlyReport(tenantId, companyId, fromDate, toDate);
  }

  @Get('companies/:companyId/reports/expenses/vendor')
  async getExpensesVendor(
    @Param('companyId') companyId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    return await this.reportsService.getExpensesVendorReport(tenantId, companyId, fromDate, toDate);
  }

  @Get('companies/:companyId/reports/expenses/category')
  async getExpensesCategory(
    @Param('companyId') companyId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    return await this.reportsService.getExpensesCategoryReport(tenantId, companyId, fromDate, toDate);
  }

  @Get('companies/:companyId/reports/expenses/register')
  async getExpensesRegister(
    @Param('companyId') companyId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Query('voucherType') voucherType: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    return await this.reportsService.getExpensesRegisterReport(tenantId, companyId, fromDate, toDate, voucherType);
  }

  @Get('companies/:companyId/reports/purchases/items')
  async getPurchasesItems(
    @Param('companyId') companyId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    return await this.reportsService.getPurchasesItemReport(tenantId, companyId, fromDate, toDate);
  }

  // --- Cash & Bank Audit ---

  @Get('companies/:companyId/reports/cash-bank-audit')
  async getCashBankAudit(
    @Param('companyId') companyId: string,
    @Query('auditType') auditType: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    return await this.reportsService.getCashBankAuditReport(tenantId, companyId, auditType || 'cash-negative', fromDate, toDate);
  }

  // --- Vendor Payables & Master Hygiene ---

  @Get('companies/:companyId/reports/payables/summary')
  async getPayablesSummary(
    @Param('companyId') companyId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Query('view') view: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    return await this.reportsService.getPayablesSummaryReport(tenantId, companyId, fromDate, toDate, view || 'summary');
  }

  @Get('companies/:companyId/reports/payables/ageing')
  async getPayablesAgeing(@Param('companyId') companyId: string, @Query('asOfDate') asOfDate: string, @Request() req: any) {
    const { tenantId } = this.getContext(req);
    return await this.reportsService.getPayablesAgeingReport(tenantId, companyId, asOfDate);
  }

  @Get('companies/:companyId/reports/ledger-hygiene')
  async getLedgerHygiene(
    @Param('companyId') companyId: string,
    @Query('hygieneType') hygieneType: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    return await this.reportsService.getLedgerHygieneReport(tenantId, companyId, hygieneType || 'squared-off', fromDate, toDate);
  }

  // --- Financial Statements ---

  @Get('companies/:companyId/reports/trial-balance')
  async getTrialBalance(
    @Param('companyId') companyId: string,
    @Query('asOfDate') asOfDate: string,
    @Query('fromDate') fromDate: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    return await this.reportsService.getTrialBalance(tenantId, companyId, asOfDate || todayIso(), fromDate || undefined);
  }

  @Get('companies/:companyId/reports/general-ledger')
  async getGeneralLedger(
    @Param('companyId') companyId: string,
    @Query('ledgerId') ledgerId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    const to = toDate || todayIso();
    return await this.reportsService.getGeneralLedger(tenantId, companyId, ledgerId, fromDate || fyStartOf(to), to);
  }

  @Get('companies/:companyId/reports/profit-and-loss')
  async getProfitAndLoss(
    @Param('companyId') companyId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    const to = toDate || todayIso();
    return await this.reportsService.getProfitAndLoss(tenantId, companyId, fromDate || fyStartOf(to), to);
  }

  @Get('companies/:companyId/reports/balance-sheet')
  async getBalanceSheet(@Param('companyId') companyId: string, @Query('asOfDate') asOfDate: string, @Request() req: any) {
    const { tenantId } = this.getContext(req);
    return await this.reportsService.getBalanceSheet(tenantId, companyId, asOfDate || todayIso());
  }

  // --- Statutory GST Returns (GSTR-1 & GSTR-3B) ---

  @Get('companies/:companyId/reports/gst/gstr1')
  async getGstr1(
    @Param('companyId') companyId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    return await this.gstReportService.getGstr1Report(tenantId, companyId, fromDate, toDate);
  }

  @Get('companies/:companyId/reports/gst/gstr1/json')
  async downloadGstr1Json(
    @Param('companyId') companyId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Request() req: any,
    @Res() res: Response,
  ) {
    const { tenantId } = this.getContext(req);
    const { filename, payload } = await this.gstReportService.exportGstr1Json(
      tenantId,
      companyId,
      fromDate,
      toDate,
    );
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(JSON.stringify(payload, null, 2));
  }

  @Get('companies/:companyId/reports/gst/gstr3b')
  async getGstr3b(
    @Param('companyId') companyId: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Request() req: any,
  ) {
    const { tenantId } = this.getContext(req);
    return await this.gstReportService.getGstr3bReport(tenantId, companyId, fromDate, toDate);
  }

  // --- Export (Excel / PDF / HTML) ---

  @Get('companies/:companyId/reports/:reportKey/export')
  async exportReport(
    @Param('companyId') companyId: string,
    @Param('reportKey') reportKey: string,
    @Query('format') format: string,
    @Query('fromDate') fromDate: string,
    @Query('toDate') toDate: string,
    @Query('watermark') watermark: string,
    @Query('ledgerId') ledgerId: string,
    @Request() req: any,
    @Res() res: Response,
  ) {
    const { tenantId } = this.getContext(req);
    return this.renderExport(res, tenantId, companyId, reportKey, { format, fromDate, toDate, watermark, ledgerId });
  }

  private async sendPrintResponse(res: Response, html: string, format: string, fileBase: string, branding: { legalName: string }) {
    if ((format || '').toLowerCase() === 'pdf') {
      const pdfHtml = html.replace(
        '</head>',
        '<style>.no-print{display:none!important;}body{background:#fff!important;padding:0!important;}.report-paper{border:none!important;box-shadow:none!important;padding:0!important;margin:0!important;max-width:100%!important;}</style></head>',
      );
      const pdfBuffer = await this.pdfRenderService.renderHtmlToPdf(pdfHtml, { firmName: branding.legalName });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${fileBase}_${Date.now()}.pdf"`);
      return res.send(pdfBuffer);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  }

  private sendExcel(res: Response, buffer: Buffer, fileBase: string) {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileBase}_${Date.now()}.xlsx"`);
    return res.send(buffer);
  }

  /**
   * Renders any report as Excel, PDF or printable HTML. Shared by the
   * authenticated export endpoint and the public shared-link download.
   */
  private async renderExport(res: Response, tenantId: string, companyId: string, reportKey: string, opts: ExportOptions) {
    const branding = await this.reportsService.getCompanyBranding(tenantId, companyId);
    const fmt = (opts.format || 'xlsx').toLowerCase();
    const isExcel = fmt.includes('xls');
    const printOpts = { forPdf: fmt === 'pdf', watermark: opts.watermark || undefined };
    const key = reportKey.toUpperCase();
    const to = opts.toDate || todayIso();
    const from = opts.fromDate || fyStartOf(to);
    const period = `${from} to ${to}`;

    // Generic table report: one code path for Excel and print.
    const table = async (title: string, periodStr: string, fileBase: string, headers: string[], rows: Cell[][], totals?: Cell[]) => {
      if (isExcel) {
        return this.sendExcel(res, await this.exportService.exportGenericReportExcel(title, periodStr, branding, headers, rows, totals), fileBase);
      }
      const html = this.exportService.generateBrandedReportHtml(title, periodStr, branding, headers, rows, totals, printOpts);
      return this.sendPrintResponse(res, html, fmt, fileBase, branding);
    };

    // --- Financial statements ---
    if (key === 'TRIAL_BALANCE') {
      const data = await this.reportsService.getTrialBalance(tenantId, companyId, to, opts.fromDate || undefined);
      if (isExcel) {
        const headers = ['Code', 'Ledger Name', 'Group', 'Nature', 'Opening Dr (₹)', 'Opening Cr (₹)', 'Period Dr (₹)', 'Period Cr (₹)', 'Closing Dr (₹)', 'Closing Cr (₹)'];
        const rows = data.rows.map((r) => [r.ledgerCode, r.ledgerName, r.groupName, r.nature, r.openingDebit, r.openingCredit, r.periodDebit, r.periodCredit, r.closingDebit, r.closingCredit]);
        const totals = ['', 'GRAND TOTAL', '', '', data.totalOpeningDebit, data.totalOpeningCredit, data.totalPeriodDebit, data.totalPeriodCredit, data.totalClosingDebit, data.totalClosingCredit];
        return this.sendExcel(res, await this.exportService.exportGenericReportExcel('Trial Balance', `As at ${data.asOfDate}`, branding, headers, rows, totals), 'Trial_Balance');
      }
      return this.sendPrintResponse(res, this.exportService.generateTrialBalancePrintHtml(data, branding, printOpts), fmt, 'Trial_Balance', branding);
    }

    if (key === 'PROFIT_LOSS' || key === 'PROFIT_AND_LOSS') {
      const data = await this.reportsService.getProfitAndLoss(tenantId, companyId, from, to);
      if (isExcel) {
        const rows: Cell[][] = [
          ...data.incomes.map((i: any) => [i.isDirect ? 'Trading income' : 'Other income', i.ledgerName, i.groupName, i.amount]),
          ['', 'GROSS PROFIT', '', data.grossProfit],
          ...data.expenses.map((e: any) => [e.isDirect ? 'Direct expense' : 'Indirect expense', e.ledgerName, e.groupName, e.amount]),
        ];
        return this.sendExcel(
          res,
          await this.exportService.exportGenericReportExcel('Statement of Profit & Loss', period, branding, ['Section', 'Particulars', 'Group', 'Amount (₹)'], rows, ['', 'NET PROFIT / (LOSS)', '', data.netProfit]),
          'Profit_and_Loss',
        );
      }
      return this.sendPrintResponse(res, this.exportService.generateProfitAndLossPrintHtml(data, branding, printOpts), fmt, 'Profit_and_Loss', branding);
    }

    if (key === 'BALANCE_SHEET') {
      const data = await this.reportsService.getBalanceSheet(tenantId, companyId, to);
      if (isExcel) {
        const rows: Cell[][] = [
          ...data.equity.map((e: any) => ['Equity', e.ledgerName, e.groupName, e.amount]),
          ...data.liabilities.map((l: any) => ['Liability', l.ledgerName, l.groupName, l.amount]),
          ['', 'TOTAL EQUITY & LIABILITIES', '', data.totalLiabilitiesAndEquity],
          ...data.assets.map((a: any) => ['Asset', a.ledgerName, a.groupName, a.amount]),
        ];
        return this.sendExcel(
          res,
          await this.exportService.exportGenericReportExcel('Balance Sheet', `As at ${data.asOfDate}`, branding, ['Section', 'Particulars', 'Group', 'Amount (₹)'], rows, ['', 'TOTAL ASSETS', '', data.totalAssets]),
          'Balance_Sheet',
        );
      }
      return this.sendPrintResponse(res, this.exportService.generateBalanceSheetPrintHtml(data, branding, printOpts), fmt, 'Balance_Sheet', branding);
    }

    if (key === 'GENERAL_LEDGER') {
      if (opts.ledgerId) {
        const gl = await this.reportsService.getGeneralLedger(tenantId, companyId, opts.ledgerId, from, to);
        const rows: Cell[][] = [
          [from, '', '', 'Opening balance', '', '', gl.openingBalance],
          ...gl.lines.map((l: any) => [l.date, l.voucherNumber, l.voucherType, l.narration || '-', l.debit || '', l.credit || '', l.runningBalance]),
        ];
        return table(`Ledger: ${gl.ledger.name}`, period, 'General_Ledger', ['Date', 'Voucher #', 'Type', 'Particulars', 'Debit (₹)', 'Credit (₹)', `Balance (${gl.balanceSide})`], rows, ['', '', '', 'TOTALS / CLOSING', gl.totalDebit, gl.totalCredit, gl.closingBalance]);
      }
      const tb = await this.reportsService.getTrialBalance(tenantId, companyId, to, from);
      const rows = tb.rows.map((r) => [r.ledgerCode, r.ledgerName, r.groupName, r.openingDebit - r.openingCredit, r.periodDebit, r.periodCredit, r.closingDebit, r.closingCredit]);
      return table('General Ledger Summary', period, 'General_Ledger', ['Code', 'Ledger Account', 'Group', 'Opening (Dr+/Cr-) (₹)', 'Debit (₹)', 'Credit (₹)', 'Closing Dr (₹)', 'Closing Cr (₹)'], rows, ['', 'TOTALS', '', '', tb.totalPeriodDebit, tb.totalPeriodCredit, tb.totalClosingDebit, tb.totalClosingCredit]);
    }

    // --- Receivables & banking ---
    if (key === 'AR_AGEING') {
      const parties = await this.reportsService.getReceivablesAgeingByParty(tenantId, companyId, to);
      const rows = parties.map((p: any, i: number) => [i + 1, p.partyName, p.gstin || 'Unregistered', p.invoicesCount, Number(p.current0To30), Number(p.days31To60), Number(p.days61To90), Number(p.days90Plus), Number(p.totalDue)]);
      const sum = (k: string) => parties.reduce((s: number, p: any) => s + Number(p[k] || 0), 0);
      return table('Receivables Ageing (by due date)', `As at ${to}`, 'AR_Ageing', ['#', 'Customer', 'GSTIN', 'Open Invoices', 'Current / 0-30 (₹)', '31-60 (₹)', '61-90 (₹)', '>90 (₹)', 'Outstanding (₹)'], rows, ['', 'TOTAL', '', '', sum('current0To30'), sum('days31To60'), sum('days61To90'), sum('days90Plus'), sum('totalDue')]);
    }

    // --- Sales ---
    if (key === 'CUSTOMER_SALES') {
      const data = await this.reportsService.getCustomerSalesReport(tenantId, companyId, from, to);
      if (isExcel) return this.sendExcel(res, await this.exportService.exportCustomerSalesExcel(data, branding), 'Customer_Sales_Report');
      const rows = data.rows.map((r, i) => [i + 1, r.partyName, r.gstin || 'Unregistered', r.stateCode || '-', r.invoiceCount, r.taxableAmount, r.totalTax, r.totalAmount, r.creditNoteAmount || 0, r.outstandingBalance]);
      return table('Customer-Wise Sales', period, 'Customer_Sales', ['#', 'Customer Name', 'GSTIN', 'POS', 'Invoices', 'Taxable (₹)', 'Taxes (₹)', 'Total Sales (₹)', 'Credit Notes (₹)', 'Outstanding (₹)'], rows, ['', 'TOTALS', '', '', data.totalInvoices, data.totalTaxable, data.totalTax, data.totalSales, data.totalCreditNotes || 0, data.totalOutstanding]);
    }

    if (key === 'ITEM_SALES') {
      const data = await this.reportsService.getItemSalesReport(tenantId, companyId, from, to);
      if (isExcel) return this.sendExcel(res, await this.exportService.exportItemSalesExcel(data, branding), 'Item_Sales_Report');
      const rows = data.rows.map((r, i) => [i + 1, r.itemName, r.itemCode || '-', r.hsnSacCode || '-', `${r.gstRatePercent}%`, r.uom, r.quantitySold, r.avgSellingPrice, r.taxableAmount, r.totalTax, r.totalAmount]);
      return table('Product & Item-Wise Sales', period, 'Item_Sales', ['#', 'Product Name', 'Code', 'HSN/SAC', 'GST', 'UOM', 'Qty Sold', 'Avg Price (₹)', 'Taxable (₹)', 'Tax (₹)', 'Total (₹)'], rows, ['', 'TOTALS', '', '', '', '', data.totalQuantity, '', data.totalTaxable, data.totalTax, data.totalSales]);
    }

    // --- Expenses & purchases ---
    if (key === 'EXPENSES_MONTHLY') {
      const data = await this.reportsService.getExpensesMonthlyReport(tenantId, companyId, from, to);
      const rows = data.rows.map((r, i) => [i + 1, r.month, r.voucherCount, r.directExpenses, r.indirectExpenses, r.totalExpenses, r.variationPercentage !== undefined ? `${r.variationPercentage > 0 ? '+' : ''}${r.variationPercentage}%` : '-']);
      return table('Expenses Monthly Trend', period, 'Expenses_Monthly', ['#', 'Month', 'Vouchers', 'Direct (₹)', 'Indirect (₹)', 'Total (₹)', 'MoM %'], rows, ['', 'TOTALS', '', '', '', data.totalExpenses, '']);
    }

    if (key === 'EXPENSES_VENDOR') {
      const data = await this.reportsService.getExpensesVendorReport(tenantId, companyId, from, to);
      const rows = data.rows.map((r, i) => [i + 1, r.vendorName, r.voucherCount, r.totalAmount, `${r.percentageOfTotal}%`, r.tdsApplicable ? 'Review TDS (194C thresholds crossed)' : '-']);
      return table('Expenses Vendor-Wise', period, 'Expenses_VendorWise', ['#', 'Vendor / Payee', 'Vouchers', 'Total Expense (₹)', 'Share %', 'TDS'], rows, ['', 'TOTALS', '', data.totalExpenses, '100%', '']);
    }

    if (key === 'EXPENSES_CATEGORY') {
      const data = await this.reportsService.getExpensesCategoryReport(tenantId, companyId, from, to);
      const rows = data.rows.map((r, i) => [i + 1, r.categoryName, r.nature, r.voucherCount, r.totalAmount, `${r.percentageOfTotal}%`]);
      return table('Expenses Category-Wise', period, 'Expenses_CategoryWise', ['#', 'Expense Group', 'Type', 'Vouchers', 'Total (₹)', '% of Spend'], rows, ['', 'TOTALS', '', '', data.totalExpenses, '100%']);
    }

    if (key === 'EXPENSES_REGISTER') {
      const data = await this.reportsService.getExpensesRegisterReport(tenantId, companyId, from, to);
      const rows = data.rows.map((r, i) => [i + 1, r.voucherDate, r.voucherNumber, r.voucherType, r.ledgerName, r.vendorName || '-', r.narration || '-', r.amount]);
      return table('Expenses Register', period, 'Expenses_Register', ['#', 'Date', 'Voucher No', 'Type', 'Ledger', 'Paid To', 'Narration', 'Amount (₹)'], rows, ['', 'TOTALS', '', '', '', '', '', data.totalExpenses]);
    }

    if (key === 'PURCHASES_ITEM') {
      const data = await this.reportsService.getPurchasesItemReport(tenantId, companyId, from, to);
      const rows = data.rows.map((r, i) => [i + 1, r.itemName, r.itemCode || '-', r.voucherCount || 0, r.taxableAmount, r.totalTax, r.totalAmount]);
      return table('Purchases Ledger-Wise', period, 'Purchases_LedgerWise', ['#', 'Purchase Ledger', 'Code', 'Vouchers', 'Taxable (₹)', 'Input Tax (₹)', 'Total (₹)'], rows, ['', 'TOTALS', '', '', data.totalTaxable, data.totalTax, data.totalPurchases]);
    }

    // --- Payables ---
    if (PAYABLES_VIEWS[key]) {
      const view = PAYABLES_VIEWS[key];
      const data = await this.reportsService.getPayablesSummaryReport(tenantId, companyId, from, to, view);
      const rows = data.rows.map((r, i) => [i + 1, r.ledgerName, r.primaryGroup, r.pan || '-', r.gstin || '-', r.openingBalance, r.debitAmount, r.creditAmount, r.closingBalance, r.netPayable]);
      const titles: Record<string, string> = { summary: 'Payables Summary', advances: 'Advances to Vendors', receipts: 'Receipts from Vendors', 'non-purchase': 'Vendor Entries Outside Purchase/Payment Vouchers' };
      return table(titles[view], period, key, ['#', 'Vendor', 'Group', 'PAN', 'GSTIN', 'Opening (Cr+) (₹)', 'Debit (₹)', 'Credit (₹)', 'Closing (Cr+) (₹)', view === 'advances' ? 'Advance (₹)' : 'Net Due (₹)'], rows, ['', 'TOTALS', '', '', '', '', '', '', '', data.totalPayable]);
    }

    if (key === 'PAYABLES_AGEING') {
      const data = await this.reportsService.getPayablesAgeingReport(tenantId, companyId, to);
      const rows = data.rows.map((r, i) => [i + 1, r.vendorName, r.pan || '-', r.current_0_30, r.bracket_31_60, r.bracket_61_90, r.bracket_90_plus, r.totalOutstanding]);
      const sum = (k: keyof (typeof data.rows)[number]) => data.rows.reduce((s, r) => s + Number(r[k] || 0), 0);
      return table('Payables Ageing (bill-wise, FIFO)', `As at ${data.asOfDate}`, 'Payables_Ageing', ['#', 'Vendor', 'PAN', '0-30 (₹)', '31-60 (₹)', '61-90 (₹)', '>90 (₹)', 'Outstanding (₹)'], rows, ['', 'TOTALS', '', sum('current_0_30'), sum('bracket_31_60'), sum('bracket_61_90'), sum('bracket_90_plus'), data.totalOutstanding]);
    }

    // --- Cash & bank audits ---
    if (key.startsWith('CASH_') || key.startsWith('BANK_') || key.startsWith('INTER_')) {
      const auditType = key.toLowerCase().replace(/_/g, '-');
      const data = await this.reportsService.getCashBankAuditReport(tenantId, companyId, auditType, from, to);
      const negative = data.reportType.endsWith('negative');
      const headers = ['#', 'Date', 'Account', 'Voucher Type', 'Voucher No', 'Counter Account', 'Particulars', 'Amount (₹)', ...(negative ? ['Day-end Balance (₹)'] : []), 'Finding'];
      const rows = data.rows.map((r, i) => [i + 1, r.date, r.accountName, r.voucherType, r.voucherNumber, r.counterAccountName || '-', r.particulars, r.amount, ...(negative ? [r.balanceAfterTransaction ?? 0] : []), r.violationReason || '-']);
      const totals = ['', 'TOTALS', '', '', '', '', '', data.totalAmount, ...(negative ? [''] : []), ''];
      return table(`${key.replace(/_/g, ' ')} - Cash & Bank Audit`, period, key, headers, rows, totals);
    }

    // --- Master data hygiene ---
    if (key.startsWith('LEDGERS_')) {
      const hygieneType = key.toLowerCase().replace('ledgers_', '').replace(/_/g, '-');
      const data = await this.reportsService.getLedgerHygieneReport(tenantId, companyId, hygieneType, from, to);
      const rows = data.rows.map((r, i) => [i + 1, r.ledgerName, r.groupName, r.openingBalance, r.totalDebit, r.totalCredit, r.closingBalance, r.description]);
      return table(`Ledger Hygiene - ${data.hygieneType.replace(/-/g, ' ')}`, period, key, ['#', 'Ledger / Party', 'Group', 'Opening (₹)', 'Debit (₹)', 'Credit (₹)', 'Closing (₹)', 'Finding'], rows);
    }

    throw new NotFoundException(`Report ${reportKey} export is not supported`);
  }

  // --- Sharing ---

  @Post('companies/:companyId/reports/:reportKey/share')
  async shareReport(
    @Param('companyId') companyId: string,
    @Param('reportKey') reportKey: string,
    @Body() body: ReportShareRequestDto,
    @Request() req: any,
  ) {
    const { tenantId, userId } = this.getContext(req);
    const cat = ReportsService.MASTER_REPORTS_CATALOG.find((c) => c.reportKey === reportKey);
    const title = body?.reportTitle || cat?.title || reportKey;
    // The link host comes from configuration, never from request headers
    // (Origin/Referer are client-controlled).
    const host = (process.env.APP_URL || process.env.WEB_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
    return await this.shareService.createReportShare(tenantId, companyId, userId, { ...body, reportKey, reportTitle: title }, host);
  }

  @Public()
  @Get('reports/shared/:token')
  async getSharedReport(@Param('token') token: string) {
    const share = await this.shareService.resolveSharedReport(token, { countAccess: true });
    return {
      success: true,
      reportKey: share.reportKey,
      reportTitle: share.reportTitle,
      companyName: share.companyName,
      format: share.format,
      filters: share.filters,
      expiresAt: share.expiresAt,
      downloadCount: share.downloadCount,
    };
  }

  /**
   * Public download for a share link. The token alone identifies the tenant,
   * company, report and filters; nothing is taken from the caller.
   */
  @Public()
  @Get('reports/shared/:token/download')
  async downloadSharedReport(@Param('token') token: string, @Query('format') format: string, @Res() res: Response) {
    const fmt = (format || 'pdf').toLowerCase();
    if (!['pdf', 'xlsx'].includes(fmt)) throw new BadRequestException('format must be pdf or xlsx');
    const share = await this.shareService.resolveSharedReport(token, { countAccess: false });
    const f = (share.filters || {}) as Record<string, any>;
    return this.renderExport(res, share.tenantId, share.companyId, share.reportKey, {
      format: fmt,
      fromDate: f.fromDate || undefined,
      toDate: f.toDate || f.asOfDate || undefined,
      ledgerId: f.ledgerId || undefined,
    });
  }
}
