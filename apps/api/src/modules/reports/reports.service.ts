import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { QueryRunner, Between, MoreThanOrEqual, LessThanOrEqual } from 'typeorm';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import { LedgerOrmEntity } from '../../infrastructure/persistence/entities/ledger.orm-entity';
import { LedgerGroupOrmEntity } from '../../infrastructure/persistence/entities/ledger-group.orm-entity';
import { VoucherOrmEntity } from '../../infrastructure/persistence/entities/voucher.orm-entity';
import { JournalEntryOrmEntity } from '../../infrastructure/persistence/entities/journal-entry.orm-entity';
import { InvoiceOrmEntity } from '../../infrastructure/persistence/entities/invoice.orm-entity';
import { InvoiceItemOrmEntity } from '../../infrastructure/persistence/entities/invoice-item.orm-entity';
import { PartyOrmEntity } from '../../infrastructure/persistence/entities/party.orm-entity';
import { ItemOrmEntity } from '../../infrastructure/persistence/entities/item.orm-entity';
import { CompanyOrmEntity } from '../../infrastructure/persistence/entities/company.orm-entity';
import { BranchOrmEntity } from '../../infrastructure/persistence/entities/branch.orm-entity';
import { UserFavoriteReportOrmEntity } from '../../infrastructure/persistence/entities/user-favorite-report.orm-entity';
import { SettingValueOrmEntity } from '../../infrastructure/persistence/entities/setting-value.orm-entity';
import { FileStorageService } from '../storage/file-storage.service';
import {
  AccountNature,
  CustomerSalesReport,
  CustomerSalesRow,
  ItemSalesReport,
  ItemSalesRow,
  FavoriteReportDto,
  InvoiceStatus,
  ExpensesMonthlyReport,
  ExpensesMonthlyRow,
  ExpensesVendorReport,
  ExpensesVendorRow,
  ExpensesCategoryReport,
  ExpensesCategoryRow,
  ExpensesRegisterReport,
  ExpensesRegisterRow,
  PurchasesItemReport,
  PurchasesItemRow,
  CashBankAuditReport,
  CashBankAuditRow,
  PayablesSummaryReport,
  PayablesSummaryRow,
  PayablesAgeingReport,
  PayablesAgeingRow,
  LedgerHygieneRow,
} from '@platform/shared-types';
import {
  aggregateByLedger,
  bookedSql,
  classifyLedger,
  computeReceivables,
  daysBetween,
  emptyBuckets,
  addToBucket,
  allocateOutstandingFifo,
  fyStartOf,
  groupByVoucher,
  issuedTaxInvoiceSql,
  LedgerKind,
  LedgerLite,
  loadGroupIndex,
  loadLedgers,
  loadPartiesByLedger,
  loadPostedLines,
  netByLedger,
  openingAsDebit,
  PostedLine,
  r2,
  soleParty,
  todayIso,
} from './report-helpers';

export interface TrialBalanceRow {
  ledgerId: string;
  ledgerCode: string;
  ledgerName: string;
  groupId: string;
  groupName: string;
  nature: AccountNature;
  openingDebit: number;
  openingCredit: number;
  periodDebit: number;
  periodCredit: number;
  closingDebit: number;
  closingCredit: number;
  affectsGrossProfit?: boolean;
}

export interface TrialBalanceReport {
  companyId: string;
  asOfDate: string;
  fromDate?: string;
  totalOpeningDebit: number;
  totalOpeningCredit: number;
  totalPeriodDebit: number;
  totalPeriodCredit: number;
  totalClosingDebit: number;
  totalClosingCredit: number;
  totalDebit?: number;
  totalCredit?: number;
  netDifference: number;
  isBalanced: boolean;
  rows: TrialBalanceRow[];
  groupsSummary: Record<string, { groupName: string; nature: AccountNature; totalDebit: number; totalCredit: number }>;
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly uow: UnitOfWorkService,
    private readonly storage: FileStorageService,
  ) {}

  private async resolveCompanyAndTenant(
    qr: QueryRunner,
    tenantId: string,
    companyId: string,
  ): Promise<{ company: CompanyOrmEntity; actualTenantId: string }> {
    // SECURITY: `tenantId` is always trusted input - the authenticated user's
    // tenant, or the tenant stored on a verified share token. Bind the RLS
    // context to it first (public share downloads have no request-scoped
    // tenant), then resolve the company strictly within that tenant. Never
    // match a company by id alone or rebind RLS to the company's own tenant
    // (that was a cross-tenant IDOR).
    try {
      await qr.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    } catch {
      // ignore if RLS/set_config not available in this environment
    }
    const company = await qr.manager.findOne(CompanyOrmEntity, {
      where: { id: companyId, tenantId },
    });
    if (!company) {
      throw new NotFoundException(`Company '${companyId}' not found for this tenant.`);
    }

    return { company, actualTenantId: tenantId };
  }

  async getTrialBalance(
    tenantId: string,
    companyId: string,
    asOfDate: string,
    fromDate?: string,
  ): Promise<TrialBalanceReport> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      const groups = await loadGroupIndex(qr, tenantId, companyId);
      const ledgers = (await loadLedgers(qr, tenantId, companyId)).sort((a, b) => a.name.localeCompare(b.name));
      const movement = await aggregateByLedger(qr, tenantId, companyId, { from: fromDate, to: asOfDate });

      let totalOpeningDebit = new Decimal(0);
      let totalOpeningCredit = new Decimal(0);
      let totalPeriodDebit = new Decimal(0);
      let totalPeriodCredit = new Decimal(0);
      let totalClosingDebit = new Decimal(0);
      let totalClosingCredit = new Decimal(0);

      const rows: TrialBalanceRow[] = [];
      const groupsSummary: TrialBalanceReport['groupsSummary'] = {};

      for (const l of ledgers) {
        const kind = classifyLedger(l, groups);
        const mv = movement.get(l.id) || { preDr: 0, preCr: 0, dr: 0, cr: 0 };
        // Debit-positive opening = stored opening (nature sign) + movement before fromDate.
        const openingNet = new Decimal(openingAsDebit(l, kind)).plus(mv.preDr).minus(mv.preCr);
        const closingNet = openingNet.plus(mv.dr).minus(mv.cr);

        const openingDebit = openingNet.gt(0) ? openingNet : new Decimal(0);
        const openingCredit = openingNet.lt(0) ? openingNet.abs() : new Decimal(0);
        const closingDebit = closingNet.gt(0) ? closingNet : new Decimal(0);
        const closingCredit = closingNet.lt(0) ? closingNet.abs() : new Decimal(0);

        const isZero = openingNet.isZero() && mv.dr === 0 && mv.cr === 0;
        if (isZero && !(l.isBankOrCash && l.isActive)) continue;
        if (!l.isActive && isZero) continue;

        rows.push({
          ledgerId: l.id,
          ledgerCode: l.code,
          ledgerName: l.name,
          groupId: l.groupId,
          groupName: kind.groupName,
          nature: kind.nature as AccountNature,
          openingDebit: r2(openingDebit),
          openingCredit: r2(openingCredit),
          periodDebit: r2(mv.dr),
          periodCredit: r2(mv.cr),
          closingDebit: r2(closingDebit),
          closingCredit: r2(closingCredit),
          affectsGrossProfit: kind.isDirect,
          _exactClosingDebit: closingDebit.toNumber(),
          _exactClosingCredit: closingCredit.toNumber(),
          _exactPeriodDebit: mv.dr,
          _exactPeriodCredit: mv.cr,
        } as any);

        totalOpeningDebit = totalOpeningDebit.plus(openingDebit);
        totalOpeningCredit = totalOpeningCredit.plus(openingCredit);
        totalPeriodDebit = totalPeriodDebit.plus(mv.dr);
        totalPeriodCredit = totalPeriodCredit.plus(mv.cr);
        totalClosingDebit = totalClosingDebit.plus(closingDebit);
        totalClosingCredit = totalClosingCredit.plus(closingCredit);

        const gName = kind.groupName;
        if (!groupsSummary[gName]) {
          groupsSummary[gName] = { groupName: gName, nature: kind.nature as AccountNature, totalDebit: 0, totalCredit: 0 };
        }
        groupsSummary[gName].totalDebit = r2(new Decimal(groupsSummary[gName].totalDebit).plus(closingDebit));
        groupsSummary[gName].totalCredit = r2(new Decimal(groupsSummary[gName].totalCredit).plus(closingCredit));
      }

      rows.sort((a, b) => a.nature.localeCompare(b.nature) || a.ledgerName.localeCompare(b.ledgerName));

      const netDifference = r2(totalClosingDebit.minus(totalClosingCredit).abs());
      return {
        companyId,
        asOfDate,
        fromDate,
        totalOpeningDebit: r2(totalOpeningDebit),
        totalOpeningCredit: r2(totalOpeningCredit),
        totalPeriodDebit: r2(totalPeriodDebit),
        totalPeriodCredit: r2(totalPeriodCredit),
        totalClosingDebit: r2(totalClosingDebit),
        totalClosingCredit: r2(totalClosingCredit),
        // Aliases read by the Trial Balance page (closing columns).
        totalDebit: r2(totalClosingDebit),
        totalCredit: r2(totalClosingCredit),
        netDifference,
        isBalanced: netDifference === 0,
        rows,
        groupsSummary,
      } as TrialBalanceReport;
    });
  }

  async getGeneralLedger(
    tenantId: string,
    companyId: string,
    ledgerId: string,
    fromDate: string,
    toDate: string,
  ): Promise<any> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      if (!ledgerId) throw new BadRequestException('ledgerId is required.');
      const ledger = await qr.manager.findOne(LedgerOrmEntity, {
        where: { id: ledgerId, tenantId, companyId },
      });
      if (!ledger) {
        throw new NotFoundException(`Ledger ${ledgerId} not found.`);
      }
      const groups = await loadGroupIndex(qr, tenantId, companyId);
      const lite: LedgerLite = {
        id: ledger.id,
        code: ledger.code,
        name: ledger.name,
        groupId: ledger.groupId,
        openingBalance: Number(ledger.openingBalance) || 0,
        isBankOrCash: ledger.isBankOrCash,
        gstTaxType: ledger.gstTaxType,
        isActive: ledger.isActive,
      };
      const kind = classifyLedger(lite, groups);
      // Running balance is shown in the ledger's natural direction (Dr for assets/expenses, Cr otherwise).
      const isDebitNature = kind.nature === 'ASSET' || kind.nature === 'EXPENSE';
      const sign = isDebitNature ? 1 : -1;

      const pre = await loadPostedLines(qr, tenantId, companyId, { ledgerIds: [ledgerId], before: fromDate });
      let runningDr = new Decimal(openingAsDebit(lite, kind));
      for (const e of pre) runningDr = e.isDebit ? runningDr.plus(e.amount) : runningDr.minus(e.amount);
      const openingBalance = runningDr.times(sign);

      const period = await loadPostedLines(qr, tenantId, companyId, { ledgerIds: [ledgerId], from: fromDate, to: toDate });
      let totalDebit = new Decimal(0);
      let totalCredit = new Decimal(0);
      const lines = period.map((e) => {
        if (e.isDebit) {
          totalDebit = totalDebit.plus(e.amount);
          runningDr = runningDr.plus(e.amount);
        } else {
          totalCredit = totalCredit.plus(e.amount);
          runningDr = runningDr.minus(e.amount);
        }
        return {
          id: e.entryId,
          voucherId: e.voucherId,
          date: e.date,
          voucherDate: e.date,
          voucherNumber: e.voucherNumber,
          voucherType: e.voucherType,
          narration: e.narration,
          particulars: e.narration,
          entryType: e.isDebit ? 'DEBIT' : 'CREDIT',
          amount: r2(e.amount),
          debit: e.isDebit ? r2(e.amount) : 0,
          credit: e.isDebit ? 0 : r2(e.amount),
          runningBalance: r2(runningDr.times(sign)),
        };
      });

      return {
        ledger: {
          id: ledger.id,
          code: ledger.code,
          name: ledger.name,
          currency: ledger.currency,
          groupName: kind.groupName,
          nature: kind.nature,
        },
        fromDate,
        toDate,
        balanceSide: isDebitNature ? 'DR' : 'CR',
        openingBalance: r2(openingBalance),
        totalDebit: r2(totalDebit),
        totalCredit: r2(totalCredit),
        closingBalance: r2(runningDr.times(sign)),
        lines,
        entries: lines,
      };
    });
  }

  /**
   * Statement of Profit & Loss for a period.
   * Trading section = ledgers whose group affects gross profit (Sales/Purchase
   * Accounts, Direct Incomes/Expenses); everything else is below gross profit.
   */
  async getProfitAndLoss(
    tenantId: string,
    companyId: string,
    fromDate: string,
    toDate: string,
  ): Promise<any> {
    const tb = await this.getTrialBalance(tenantId, companyId, toDate, fromDate);
    return this.buildProfitAndLoss(tb, fromDate, toDate);
  }

  private buildProfitAndLoss(tb: TrialBalanceReport, fromDate: string, toDate: string) {
    const incomeRows = tb.rows.filter((r) => r.nature === 'INCOME');
    const expenseRows = tb.rows.filter((r) => r.nature === 'EXPENSE');

    let tradingIncome = new Decimal(0);
    let otherIncome = new Decimal(0);
    let directExp = new Decimal(0);
    let indirectExp = new Decimal(0);
    const incomes: any[] = [];
    const expenses: any[] = [];

    for (const r of incomeRows as any[]) {
      const amt = new Decimal(r._exactPeriodCredit ?? r.periodCredit).minus(r._exactPeriodDebit ?? r.periodDebit);
      if (r.affectsGrossProfit) tradingIncome = tradingIncome.plus(amt);
      else otherIncome = otherIncome.plus(amt);
      if (!amt.isZero()) incomes.push({ ledgerName: r.ledgerName, groupName: r.groupName, isDirect: !!r.affectsGrossProfit, amount: r2(amt) });
    }
    for (const r of expenseRows as any[]) {
      const amt = new Decimal(r._exactPeriodDebit ?? r.periodDebit).minus(r._exactPeriodCredit ?? r.periodCredit);
      if (r.affectsGrossProfit) directExp = directExp.plus(amt);
      else indirectExp = indirectExp.plus(amt);
      if (!amt.isZero()) expenses.push({ ledgerName: r.ledgerName, groupName: r.groupName, isDirect: !!r.affectsGrossProfit, amount: r2(amt) });
    }

    const grossProfit = tradingIncome.minus(directExp);
    const netProfit = grossProfit.plus(otherIncome).minus(indirectExp);
    const totalIncome = tradingIncome.plus(otherIncome);
    const totalExpense = directExp.plus(indirectExp);

    return {
      fromDate,
      toDate,
      totalRevenue: r2(totalIncome),
      totalTradingIncome: r2(tradingIncome),
      totalOtherIncome: r2(otherIncome),
      totalDirectExpenses: r2(directExp),
      grossProfit: r2(grossProfit),
      totalIndirectExpenses: r2(indirectExp),
      netProfit: r2(netProfit),
      _exactNetProfit: netProfit.toNumber(),
      totalIncome: r2(totalIncome),
      totalExpense: r2(totalExpense),
      incomeRows,
      expenseRows,
      incomes,
      expenses,
    };
  }

  async getBalanceSheet(
    tenantId: string,
    companyId: string,
    asOfDate: string,
  ): Promise<any> {
    // Cumulative closing balances as at asOfDate, split at the start of the FY
    // that contains asOfDate (Indian FY starts 1 April) so the current year's
    // profit can be shown separately from profit brought forward.
    const fyStart = this.deriveFinancialYearStart(asOfDate);
    const tb = await this.getTrialBalance(tenantId, companyId, asOfDate, fyStart);
    const pnl = this.buildProfitAndLoss(tb, fyStart, asOfDate);

    const net = (r: any, creditPositive: boolean) => {
      const d = new Decimal(r._exactClosingDebit ?? r.closingDebit).minus(r._exactClosingCredit ?? r.closingCredit);
      return creditPositive ? d.negated() : d;
    };

    const assetRows = tb.rows.filter((r) => r.nature === 'ASSET');
    const liabilityRows = tb.rows.filter((r) => r.nature === 'LIABILITY');
    const equityRows = tb.rows.filter((r) => r.nature === 'EQUITY');

    let totalAssets = new Decimal(0);
    let totalLiabilities = new Decimal(0);
    let totalEquity = new Decimal(0);
    let cumulativeProfit = new Decimal(0);
    for (const r of assetRows) totalAssets = totalAssets.plus(net(r, false));
    for (const r of liabilityRows) totalLiabilities = totalLiabilities.plus(net(r, true));
    for (const r of equityRows) totalEquity = totalEquity.plus(net(r, true));
    for (const r of tb.rows) {
      if (r.nature === 'INCOME' || r.nature === 'EXPENSE') cumulativeProfit = cumulativeProfit.plus(net(r, true));
    }

    const currentYearProfit = new Decimal(pnl._exactNetProfit);
    // Income/expense of earlier years not yet transferred to reserves.
    const profitBroughtForward = cumulativeProfit.minus(currentYearProfit);
    const totalLiabilitiesAndEquity = totalLiabilities.plus(totalEquity).plus(cumulativeProfit);

    const roundedAssets = totalAssets.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const roundedLAndE = totalLiabilitiesAndEquity.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const variance = roundedAssets.minus(roundedLAndE).abs();

    const toLines = (rows: any[], creditPositive: boolean) =>
      rows.map((r) => ({ ledgerName: r.ledgerName, groupName: r.groupName, amount: r2(net(r, creditPositive)) }));
    const equity = toLines(equityRows, true);
    if (!profitBroughtForward.isZero()) {
      equity.push({ ledgerName: 'Profit & Loss b/f (earlier years)', groupName: 'Reserves & Surplus', amount: r2(profitBroughtForward) });
    }
    equity.push({ ledgerName: 'Profit / (Loss) for the current year', groupName: 'Reserves & Surplus', amount: r2(currentYearProfit) });

    return {
      asOfDate,
      financialYearStart: fyStart,
      totalAssets: roundedAssets.toNumber(),
      totalLiabilities: r2(totalLiabilities),
      totalEquity: r2(totalEquity),
      profitBroughtForward: r2(profitBroughtForward),
      netProfitCurrentYear: r2(currentYearProfit),
      totalLiabilitiesAndEquity: roundedLAndE.toNumber(),
      variance: variance.toNumber(),
      isBalanced: variance.isZero(),
      assetRows,
      liabilityRows,
      equityRows,
      assets: toLines(assetRows, false),
      liabilities: toLines(liabilityRows, true),
      equity,
    };
  }

  /** ISO start date of the Indian financial year (1 April) containing the date. */
  private deriveFinancialYearStart(asOfDate: string): string {
    return fyStartOf(asOfDate);
  }

  // ==========================================
  // PHASE 1: REPORT CATALOG & FAVORITES HUB
  // ==========================================

  public static readonly MASTER_REPORTS_CATALOG: Omit<FavoriteReportDto, 'isFavorite'>[] = [
    {
      reportKey: 'CUSTOMER_SALES',
      title: 'Customer-Wise Sales Summary',
      category: 'Sales & Revenue',
      description: 'Taxable sales, GST splits, invoice volume, and outstanding balances by customer.',
      displayOrder: 1,
      defaultPeriod: 'THIS_MONTH',
      href: '/reports/customer-sales',
    },
    {
      reportKey: 'ITEM_SALES',
      title: 'Product & Item-Wise Sales',
      category: 'Sales & Revenue',
      description: 'Sales volume, average unit realization, HSN/SAC breakout, and margin analysis.',
      displayOrder: 2,
      defaultPeriod: 'THIS_MONTH',
      href: '/reports/item-sales',
    },
    {
      reportKey: 'AR_AGEING',
      title: 'AR Ageing & Dunning Analysis',
      category: 'Receivables & Payables',
      description: 'Outstanding customer receivables bucketed across 0-30, 31-60, 61-90, 90+ days.',
      displayOrder: 3,
      defaultPeriod: 'THIS_MONTH',
      href: '/collections/ageing',
    },
    {
      reportKey: 'TRIAL_BALANCE',
      title: 'Trial Balance (ICAI Standard)',
      category: 'Financial Statements',
      description: 'Debit and credit balance verification across all real, personal, and nominal accounts.',
      displayOrder: 4,
      defaultPeriod: 'THIS_FY',
      href: '/reports/trial-balance',
    },
    {
      reportKey: 'PROFIT_LOSS',
      title: 'Profit & Loss (P&L) Statement',
      category: 'Financial Statements',
      description: 'Revenue from operations, operating expenses, tax provision, and net profit.',
      displayOrder: 5,
      defaultPeriod: 'THIS_FY',
      href: '/reports/profit-and-loss',
    },
    {
      reportKey: 'BALANCE_SHEET',
      title: 'Balance Sheet (Schedule III)',
      category: 'Financial Statements',
      description: 'Statement of assets, equity capital, liabilities, and retained earnings.',
      displayOrder: 6,
      defaultPeriod: 'THIS_FY',
      href: '/reports/balance-sheet',
    },
    {
      reportKey: 'GENERAL_LEDGER',
      title: 'General Ledger Account Drill-down',
      category: 'Financial Statements',
      description: 'Chronological transaction register and running balance for any ledger account.',
      displayOrder: 7,
      defaultPeriod: 'THIS_MONTH',
      href: '/reports/general-ledger',
    },

    // --- Statutory GST Returns ---
    {
      reportKey: 'GSTR_1',
      title: 'GSTR-1 (Outward Supplies & HSN)',
      category: 'Statutory GST',
      description: 'Table 4 B2B, Table 5 B2CL (> ₹1L), Table 7 B2CS, Table 9B CDNR/CDNUR, and Table 12 HSN summary.',
      displayOrder: 8.1,
      defaultPeriod: 'THIS_MONTH',
      href: '/reports/gst?tab=gstr1',
    },
    {
      reportKey: 'GSTR_3B',
      title: 'GSTR-3B (Output Tax, RCM & Eligible ITC)',
      category: 'Statutory GST',
      description: 'Table 3.1 outward/RCM tax liability, Table 4 Input Tax Credit (ITC), and net GST payable.',
      displayOrder: 8.2,
      defaultPeriod: 'THIS_MONTH',
      href: '/reports/gst?tab=gstr3b',
    },

    // --- Purchases & Expenses ---
    {
      reportKey: 'EXPENSES_MONTHLY',
      title: 'Expenses Monthly Trend',
      category: 'Purchases & Expenses',
      description: 'Month-on-month variation and run-rate trends across direct and indirect expenses.',
      displayOrder: 9,
      defaultPeriod: 'THIS_FY',
      href: '/reports/expenses?tab=monthly',
    },
    {
      reportKey: 'EXPENSES_VENDOR',
      title: 'Expenses Vendor-Wise',
      category: 'Purchases & Expenses',
      description: 'Aggregated expenses distribution by supplier/service provider for TDS tracking.',
      displayOrder: 10,
      defaultPeriod: 'THIS_FY',
      href: '/reports/expenses?tab=vendor',
    },
    {
      reportKey: 'EXPENSES_CATEGORY',
      title: 'Expenses Category-Wise',
      category: 'Purchases & Expenses',
      description: 'Cost-center breakout grouped by Primary Account Nature and Cost Heads.',
      displayOrder: 11,
      defaultPeriod: 'THIS_FY',
      href: '/reports/expenses?tab=category',
    },
    {
      reportKey: 'EXPENSES_REGISTER',
      title: 'Expenses Voucher Register',
      category: 'Purchases & Expenses',
      description: 'Chronological audit trail of all expense vouchers with supporting narrations.',
      displayOrder: 12,
      defaultPeriod: 'THIS_MONTH',
      href: '/reports/expenses?tab=register',
    },
    {
      reportKey: 'PURCHASES_ITEM',
      title: 'Purchases Ledger-Wise',
      category: 'Purchases & Expenses',
      description: 'Purchases and purchase returns by purchase ledger, with apportioned input tax.',
      displayOrder: 13,
      defaultPeriod: 'THIS_MONTH',
      href: '/reports/expenses?tab=item',
    },

    // --- Cash & Bank Audit (Statutory & Sanity Checks) ---
    {
      reportKey: 'CASH_NEGATIVE',
      title: 'Cash - Negative Balance Audit',
      category: 'Cash & Bank Audit',
      description: 'Identifies dates where physical cash balance dropped below zero.',
      displayOrder: 14,
      defaultPeriod: 'THIS_FY',
      href: '/reports/cash-bank-audit?tab=cash-negative',
    },
    {
      reportKey: 'BANK_NEGATIVE',
      title: 'Bank - Negative Balance Audit',
      category: 'Cash & Bank Audit',
      description: 'Detects unauthorized bank overdrafts and delayed deposit reconciliations.',
      displayOrder: 15,
      defaultPeriod: 'THIS_FY',
      href: '/reports/cash-bank-audit?tab=bank-negative',
    },
    {
      reportKey: 'INTER_BANK',
      title: 'Inter-Bank Transfers (Contra)',
      category: 'Cash & Bank Audit',
      description: 'Internal contra fund transfers between company bank accounts.',
      displayOrder: 16,
      defaultPeriod: 'THIS_MONTH',
      href: '/reports/cash-bank-audit?tab=inter-bank',
    },
    {
      reportKey: 'CASH_WITHDRAWALS',
      title: 'Cash Withdrawals from Bank',
      category: 'Cash & Bank Audit',
      description: 'Cheque and ATM cash withdrawals from bank to physical cash drawer.',
      displayOrder: 17,
      defaultPeriod: 'THIS_MONTH',
      href: '/reports/cash-bank-audit?tab=cash-withdrawals',
    },
    {
      reportKey: 'CASH_DEPOSITS',
      title: 'Cash Deposits into Bank',
      category: 'Cash & Bank Audit',
      description: 'Remittance of cash receipts to bank accounts.',
      displayOrder: 18,
      defaultPeriod: 'THIS_MONTH',
      href: '/reports/cash-bank-audit?tab=cash-deposits',
    },
    {
      reportKey: 'CASH_EXPENSES',
      title: 'Cash Expenses Register',
      category: 'Cash & Bank Audit',
      description: 'All payments made in hard cash across operational ledgers.',
      displayOrder: 19,
      defaultPeriod: 'THIS_MONTH',
      href: '/reports/cash-bank-audit?tab=cash-expenses',
    },
    {
      reportKey: 'CASH_PAYMENTS_ABOVE_10K',
      title: 'Cash Payments > ₹10,000 (Sec 40A(3))',
      category: 'Cash & Bank Audit',
      description: 'Income Tax disallowance risk: cash payments exceeding ₹10,000 per person per day.',
      displayOrder: 20,
      defaultPeriod: 'THIS_FY',
      href: '/reports/cash-bank-audit?tab=payments-above-10k',
    },
    {
      reportKey: 'CASH_RECEIPTS_ABOVE_2LAKH',
      title: 'Cash Receipts ≥ ₹2,00,000 (Sec 269ST)',
      category: 'Cash & Bank Audit',
      description: 'Severe 100% tax penalty violation: accepting cash of ₹2,00,000 or more.',
      displayOrder: 21,
      defaultPeriod: 'THIS_FY',
      href: '/reports/cash-bank-audit?tab=receipts-above-2lakh',
    },

    // --- Vendor Payables & Master Hygiene ---
    {
      reportKey: 'PAYABLES_SUMMARY',
      title: 'Payables Summary (Sundry Creditors)',
      category: 'Payables & Vendors',
      description: 'Bird’s-eye view of opening balance, period debits/credits, and closing dues per vendor.',
      displayOrder: 22,
      defaultPeriod: 'THIS_MONTH',
      href: '/reports/payables?tab=summary',
    },
    {
      reportKey: 'PAYABLES_AGEING',
      title: 'Payables Ageing (FIFO / Bill)',
      category: 'Payables & Vendors',
      description: 'Creditor liability ageing across 0-30, 31-60, 61-90, 90+ day credit terms.',
      displayOrder: 23,
      defaultPeriod: 'THIS_MONTH',
      href: '/reports/payables?tab=ageing-fifo',
    },
    {
      reportKey: 'ADVANCE_TO_VENDORS',
      title: 'Advance to Vendors',
      category: 'Payables & Vendors',
      description: 'Creditor ledgers with debit balance representing unadjusted supplier advances.',
      displayOrder: 24,
      defaultPeriod: 'THIS_MONTH',
      href: '/reports/payables?tab=advances',
    },
    {
      reportKey: 'LEDGERS_MISSING_PAN',
      title: 'Ledgers - Missing PAN (Sec 206AA)',
      category: 'Master Data Hygiene',
      description: 'Parties missing PAN subjected to higher 20% penal TDS deduction.',
      displayOrder: 25,
      defaultPeriod: 'THIS_FY',
      href: '/reports/payables?tab=missing-pan',
    },
    {
      reportKey: 'LEDGERS_MISSING_GSTIN',
      title: 'Ledgers - Missing GSTIN',
      category: 'Master Data Hygiene',
      description: 'Unregistered business counterparties for RCM audit and ITC verification.',
      displayOrder: 26,
      defaultPeriod: 'THIS_FY',
      href: '/reports/payables?tab=missing-gstin',
    },
    {
      reportKey: 'LEDGERS_SQUARED_OFF',
      title: 'Ledgers - Squared Off (Zero Balance)',
      category: 'Master Data Hygiene',
      description: 'Accounts with zero closing balance ready for audit confirmation.',
      displayOrder: 27,
      defaultPeriod: 'THIS_FY',
      href: '/reports/payables?tab=squared-off',
    },
    {
      reportKey: 'LEDGERS_SAME_BALANCE',
      title: 'Ledgers - Same Balance (No Movement)',
      category: 'Master Data Hygiene',
      description: 'Accounts with static balances and zero transactions throughout the period.',
      displayOrder: 28,
      defaultPeriod: 'THIS_FY',
      href: '/reports/payables?tab=same-balance',
    },
  ];

  /**
   * List all master catalog reports merged with user's starred/favorite preferences
   */
  async listReportCatalogWithFavorites(
    tenantId: string,
    companyId: string,
    userId: string,
  ): Promise<FavoriteReportDto[]> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const { company, actualTenantId } = await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      tenantId = actualTenantId;
      const favorites = await qr.manager.find(UserFavoriteReportOrmEntity, {
        where: { tenantId, companyId, userId },
      });

      const favSet = new Set(favorites.map((f) => f.reportKey));
      const hasAnyFavs = favorites.length > 0;

      // Default pinned favorites if user hasn't set any yet
      const defaultFavKeys = new Set(['CUSTOMER_SALES', 'ITEM_SALES', 'AR_AGEING', 'TRIAL_BALANCE']);

      return ReportsService.MASTER_REPORTS_CATALOG.map((cat) => {
        const isFav = hasAnyFavs ? favSet.has(cat.reportKey) : defaultFavKeys.has(cat.reportKey);
        return {
          ...cat,
          isFavorite: isFav,
        };
      });
    });
  }

  /**
   * Toggle a report favorite for user
   */
  async toggleFavoriteReport(
    tenantId: string,
    companyId: string,
    userId: string,
    reportKey: string,
  ): Promise<{ reportKey: string; isFavorite: boolean }> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const { company, actualTenantId } = await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      tenantId = actualTenantId;
      const existing = await qr.manager.findOne(UserFavoriteReportOrmEntity, {
        where: { tenantId, companyId, userId, reportKey },
      });

      if (existing) {
        await qr.manager.remove(UserFavoriteReportOrmEntity, existing);
        return { reportKey, isFavorite: false };
      } else {
        const ent = qr.manager.create(UserFavoriteReportOrmEntity, {
          tenantId,
          companyId,
          userId,
          reportKey,
          displayOrder: 0,
        });
        await qr.manager.save(UserFavoriteReportOrmEntity, ent);
        return { reportKey, isFavorite: true };
      }
    });
  }

  // ==========================================
  // PHASE 2: SALES & ITEM INTELLIGENCE REPORTS
  // ==========================================

  /**
   * Fetch company branding details (legal name, gstin, pan, address)
   */
  async getCompanyBranding(tenantId: string, companyId: string) {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const { company, actualTenantId } = await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      tenantId = actualTenantId;
      const branch = await qr.manager.findOne(BranchOrmEntity, {
        where: { companyId, tenantId },
      });

      let logoDataUri: string | undefined;
      try {
        const logoSetting = await qr.manager.findOne(SettingValueOrmEntity, {
          where: { settingKey: 'branding.logo_url', scopeId: companyId },
        });
        const rawLogo = typeof logoSetting?.value === 'string' ? logoSetting.value : '';
        if (rawLogo.startsWith('data:')) {
          logoDataUri = rawLogo;
        } else if (rawLogo.includes('key=')) {
          const parsedUrl = new URL(rawLogo, 'http://localhost');
          const key = parsedUrl.searchParams.get('key');
          if (key) {
            const stored = await this.storage.get(key);
            logoDataUri = `data:${stored.contentType};base64,${stored.body.toString('base64')}`;
          }
        }
      } catch {
        // Logo optional
      }

      return {
        legalName: company?.legalName || 'Enterprise Books',
        pan: company?.panEncrypted || undefined,
        gstin: branch?.gstin || undefined,
        address: branch?.addressLine1 || undefined,
        logoDataUri,
      };
    });
  }

  /** Bank accounts of the company (for the BRS export). */
  async listBankAccounts(tenantId: string, companyId: string): Promise<Array<{ id: string; bankName: string }>> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      return qr.query(`SELECT id, bank_name AS "bankName" FROM bank_accounts WHERE tenant_id = $1 AND company_id = $2 ORDER BY bank_name`, [
        tenantId,
        companyId,
      ]);
    });
  }

  /**
   * Customer-wise receivables ageing as at a date, aged by days past due.
   * Same basis as the Collections ageing screen (ledger-derived outstanding).
   */
  async getReceivablesAgeingByParty(tenantId: string, companyId: string, asOf: string) {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      const open = (await computeReceivables(qr, tenantId, companyId, asOf)).filter((r) => r.outstanding > 0.005);
      const parties: any[] = open.length
        ? await qr.query(`SELECT id, name, gstin FROM parties WHERE tenant_id = $1 AND id = ANY($2::uuid[])`, [tenantId, [...new Set(open.map((o) => o.partyId))]])
        : [];
      const info = new Map(parties.map((p) => [p.id, p]));
      const map = new Map<string, any>();
      for (const r of open) {
        const e =
          map.get(r.partyId) ||
          { partyId: r.partyId, partyName: info.get(r.partyId)?.name || 'Unknown', gstin: info.get(r.partyId)?.gstin, invoicesCount: 0, totalDue: 0, ...emptyBuckets() };
        const overdue = Math.max(0, daysBetween(r.dueDate, asOf));
        addToBucket(e, overdue, r.outstanding);
        e.totalDue += r.outstanding;
        e.invoicesCount++;
        map.set(r.partyId, e);
      }
      return [...map.values()]
        .map((e) => ({
          ...e,
          totalDue: r2(e.totalDue),
          current0To30: r2(e.current_0_30),
          days31To60: r2(e.bracket_31_60),
          days61To90: r2(e.bracket_61_90),
          days90Plus: r2(e.bracket_90_plus),
        }))
        .sort((a, b) => b.totalDue - a.totalDue);
    });
  }

  // =========================================================================
  // --- SALES SUITE ---
  // Only issued tax invoices count (no drafts, pending approvals, proformas or
  // delivery challans). Outstanding comes from the customer ledger (FIFO).
  // =========================================================================

  /**
   * Generate Customer-Wise Sales Summary Report
   */
  async getCustomerSalesReport(
    tenantId: string,
    companyId: string,
    fromDate?: string,
    toDate?: string,
  ): Promise<CustomerSalesReport> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const { company } = await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      const to = toDate || todayIso();
      const from = fromDate || fyStartOf(to);

      const qb = qr.manager
        .getRepository(InvoiceOrmEntity)
        .createQueryBuilder('inv')
        .leftJoinAndSelect('inv.party', 'party')
        .where('inv.tenant_id = :tenantId', { tenantId })
        .andWhere('inv.company_id = :companyId', { companyId })
        .andWhere(issuedTaxInvoiceSql('inv'))
        .andWhere('inv.invoice_date >= :from', { from })
        .andWhere('inv.invoice_date <= :to', { to });
      const invoices = await qb.getMany();

      // Outstanding per invoice as at the report end date.
      const receivables = await computeReceivables(qr, tenantId, companyId, to);
      const outstandingById = new Map(receivables.map((r) => [r.invoiceId, r.outstanding]));

      // Credit notes (sales returns / allowances) booked to each customer ledger.
      const partiesByLedger = await loadPartiesByLedger(qr, tenantId, companyId);
      const creditNoteLines = await loadPostedLines(qr, tenantId, companyId, { from, to, voucherTypes: ['CREDIT_NOTE'] });
      const creditNotesByParty = new Map<string, number>();
      for (const l of creditNoteLines) {
        if (l.isDebit) continue;
        const p = soleParty(partiesByLedger, l.ledgerId);
        if (p) creditNotesByParty.set(p.id, (creditNotesByParty.get(p.id) || 0) + l.amount);
      }

      const partyMap = new Map<string, CustomerSalesRow & { _cn: number }>();
      for (const inv of invoices) {
        const partyId = inv.partyId || 'unregistered';
        if (!partyMap.has(partyId)) {
          partyMap.set(partyId, {
            partyId,
            partyName: inv.party?.name || inv.partyNameSnapshot || 'Walk-in / Cash Customer',
            partyCode: inv.party?.partyCode || undefined,
            gstin: inv.party?.gstin || inv.partyGstinSnapshot || undefined,
            stateCode: inv.placeOfSupplyStateCode || inv.party?.billingStateCode || undefined,
            invoiceCount: 0,
            taxableAmount: 0,
            cgstAmount: 0,
            sgstAmount: 0,
            igstAmount: 0,
            cessAmount: 0,
            totalTax: 0,
            totalAmount: 0,
            creditNoteAmount: 0,
            netSales: 0,
            paidAmount: 0,
            outstandingBalance: 0,
            _cn: 0,
          } as any);
        }
        const e = partyMap.get(partyId)!;
        const total = Number(inv.totalAmount || 0);
        const cgst = Number(inv.cgstAmount || 0);
        const sgst = Number(inv.sgstAmount || 0);
        const igst = Number(inv.igstAmount || 0);
        const cess = Number(inv.cessAmount || 0);
        const outstanding = outstandingById.get(inv.id) ?? (inv.status === InvoiceStatus.PAID ? 0 : total);
        e.invoiceCount++;
        e.taxableAmount += Number(inv.subtotalAmount || 0);
        e.cgstAmount += cgst;
        e.sgstAmount += sgst;
        e.igstAmount += igst;
        (e as any).cessAmount += cess;
        e.totalTax += cgst + sgst + igst + cess;
        e.totalAmount += total;
        e.outstandingBalance += outstanding;
        e.paidAmount += total - outstanding;
      }
      for (const [partyId, cn] of creditNotesByParty) {
        const e = partyMap.get(partyId);
        if (e) (e as any).creditNoteAmount += cn;
      }

      const rows = Array.from(partyMap.values()).map(({ _cn, ...r }: any) => ({
        ...r,
        taxableAmount: r2(r.taxableAmount),
        cgstAmount: r2(r.cgstAmount),
        sgstAmount: r2(r.sgstAmount),
        igstAmount: r2(r.igstAmount),
        cessAmount: r2(r.cessAmount),
        totalTax: r2(r.totalTax),
        totalAmount: r2(r.totalAmount),
        creditNoteAmount: r2(r.creditNoteAmount),
        netSales: r2(r.totalAmount - r.creditNoteAmount),
        paidAmount: r2(r.paidAmount),
        outstandingBalance: r2(r.outstandingBalance),
      }));
      rows.sort((a, b) => b.totalAmount - a.totalAmount);

      const sum = (k: string) => r2(rows.reduce((s, r: any) => s.plus(r[k] || 0), new Decimal(0)));
      return {
        companyId,
        companyName: company.legalName,
        fromDate: from,
        toDate: to,
        generatedAt: new Date().toISOString(),
        currency: 'INR',
        totalInvoices: invoices.length,
        totalTaxable: sum('taxableAmount'),
        totalCgst: sum('cgstAmount'),
        totalSgst: sum('sgstAmount'),
        totalIgst: sum('igstAmount'),
        totalCess: sum('cessAmount'),
        totalTax: sum('totalTax'),
        totalSales: sum('totalAmount'),
        totalCreditNotes: sum('creditNoteAmount'),
        netSales: sum('netSales'),
        totalOutstanding: sum('outstandingBalance'),
        rows,
      } as CustomerSalesReport;
    });
  }

  /**
   * Generate Product & Item-Wise Sales Report
   */
  async getItemSalesReport(
    tenantId: string,
    companyId: string,
    fromDate?: string,
    toDate?: string,
  ): Promise<ItemSalesReport> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const { company } = await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      const to = toDate || todayIso();
      const from = fromDate || fyStartOf(to);

      const invoiceItems = await qr.manager
        .getRepository(InvoiceItemOrmEntity)
        .createQueryBuilder('item')
        .innerJoinAndSelect('item.invoice', 'inv')
        .leftJoinAndSelect('item.item', 'product')
        .where('inv.tenant_id = :tenantId', { tenantId })
        .andWhere('inv.company_id = :companyId', { companyId })
        .andWhere(`inv.status IN ('ISSUED','PAID') AND COALESCE(inv.document_type, 'TAX_INVOICE') IN ('TAX_INVOICE', 'CREDIT_NOTE')`)
        .andWhere('inv.invoice_date >= :from', { from })
        .andWhere('inv.invoice_date <= :to', { to })
        .getMany();

      const itemMap = new Map<string, ItemSalesRow>();
      for (const line of invoiceItems) {
        const sign = line.invoice?.documentType === 'CREDIT_NOTE' ? -1 : 1;
        // The same product sold at two GST rates is shown as two rows.
        const taxRate = Number(line.gstRatePercent ?? 0) || 0;
        const baseKey = line.itemId || line.description || 'unmapped';
        const key = `${baseKey}|${taxRate}`;
        if (!itemMap.has(key)) {
          itemMap.set(key, {
            itemId: line.itemId || baseKey,
            itemName: line.item?.name || line.description || 'Custom Item',
            itemCode: line.item?.itemCode,
            hsnSacCode: line.hsnSacCode || line.item?.hsnSacCode,
            uom: line.uom || line.item?.uom || 'NOS',
            quantitySold: 0,
            avgSellingPrice: 0,
            taxableAmount: 0,
            gstRatePercent: taxRate,
            cgstAmount: 0,
            sgstAmount: 0,
            igstAmount: 0,
            totalTax: 0,
            totalAmount: 0,
          });
        }
        const e = itemMap.get(key)!;
        const cgst = Number(line.cgstAmount || 0);
        const sgst = Number(line.sgstAmount || 0);
        const igst = Number(line.igstAmount || 0);
        const cess = Number(line.cessAmount || 0);
        e.quantitySold += sign * Number(line.quantity || 0);
        e.taxableAmount += sign * Number(line.taxableAmount || 0);
        e.cgstAmount += sign * cgst;
        e.sgstAmount += sign * sgst;
        e.igstAmount += sign * igst;
        e.totalTax += sign * (cgst + sgst + igst + cess);
        e.totalAmount += sign * Number(line.totalAmount || 0);
      }

      const raw = Array.from(itemMap.values());
      const rows = raw.map((r) => ({
        ...r,
        quantitySold: r2(r.quantitySold),
        avgSellingPrice: r.quantitySold > 0 ? r2(new Decimal(r.taxableAmount).div(r.quantitySold)) : 0,
        taxableAmount: r2(r.taxableAmount),
        cgstAmount: r2(r.cgstAmount),
        sgstAmount: r2(r.sgstAmount),
        igstAmount: r2(r.igstAmount),
        totalTax: r2(r.totalTax),
        totalAmount: r2(r.totalAmount),
      }));
      rows.sort((a, b) => b.totalAmount - a.totalAmount);

      const total = (k: keyof ItemSalesRow) => r2(raw.reduce((s, r) => s.plus(Number(r[k]) || 0), new Decimal(0)));
      return {
        companyId,
        companyName: company.legalName,
        fromDate: from,
        toDate: to,
        generatedAt: new Date().toISOString(),
        currency: 'INR',
        totalItemsSold: rows.length,
        totalQuantity: total('quantitySold'),
        totalTaxable: total('taxableAmount'),
        totalTax: total('totalTax'),
        totalSales: total('totalAmount'),
        rows,
      };
    });
  }

  // =========================================================================
  // --- PURCHASES & EXPENSES SUITE ---
  // Expense ledgers = groups of EXPENSE nature, excluding Purchase Accounts
  // (purchases have their own register). Amounts are net: a credit to an
  // expense ledger (refund, reversal, reclassification) reduces it.
  // =========================================================================

  private async loadExpenseContext(qr: QueryRunner, tenantId: string, companyId: string, from: string, to: string) {
    const groups = await loadGroupIndex(qr, tenantId, companyId);
    const ledgers = await loadLedgers(qr, tenantId, companyId);
    const kinds = new Map(ledgers.map((l) => [l.id, classifyLedger(l, groups)]));
    const byId = new Map(ledgers.map((l) => [l.id, l]));
    const expenseIds = ledgers.filter((l) => kinds.get(l.id)!.isExpense && !kinds.get(l.id)!.isPurchase).map((l) => l.id);
    const lines = await loadPostedLines(qr, tenantId, companyId, { from, to, ledgerIds: expenseIds });
    const signed = (l: PostedLine) => (l.isDebit ? l.amount : -l.amount);
    return { groups, ledgers, kinds, byId, lines, signed };
  }

  /**
   * Who was paid for each expense voucher: the credit legs on party, cash or
   * bank ledgers (tax/TDS legs are ignored), weighted by their amounts.
   */
  private async resolvePayees(
    qr: QueryRunner,
    tenantId: string,
    companyId: string,
    voucherIds: string[],
    ctx: { kinds: Map<string, LedgerKind>; byId: Map<string, LedgerLite> },
  ): Promise<Map<string, Array<{ key: string; name: string; isVendor: boolean; weight: number }>>> {
    const partiesByLedger = await loadPartiesByLedger(qr, tenantId, companyId);
    const all = await loadPostedLines(qr, tenantId, companyId, { voucherIds: [...new Set(voucherIds)] });
    const result = new Map<string, Array<{ key: string; name: string; isVendor: boolean; weight: number }>>();
    for (const [voucherId, legs] of groupByVoucher(all)) {
      const credits = legs.filter((l) => !l.isDebit);
      const pick = (pred: (k: LedgerKind) => boolean) => credits.filter((l) => pred(ctx.kinds.get(l.ledgerId)!));
      let chosen = pick((k) => k.isCreditor || k.isDebtor);
      let vendor = chosen.length > 0;
      if (!chosen.length) chosen = pick((k) => k.isCash || k.isBank);
      if (!chosen.length) chosen = pick((k) => !k.isTax && !k.isExpense);
      const total = chosen.reduce((s, l) => s + l.amount, 0) || 1;
      result.set(
        voucherId,
        chosen.map((l) => {
          const k = ctx.kinds.get(l.ledgerId)!;
          const party = soleParty(partiesByLedger, l.ledgerId);
          const ledgerName = ctx.byId.get(l.ledgerId)?.name || 'Unknown';
          const name = party?.name || (k.isCash || k.isBank ? `Paid directly (${ledgerName})` : ledgerName);
          return { key: party?.id || l.ledgerId, name, isVendor: vendor, weight: l.amount / total };
        }),
      );
      vendor = false;
    }
    return result;
  }

  async getExpensesMonthlyReport(
    tenantId: string,
    companyId: string,
    fromDate?: string,
    toDate?: string,
  ): Promise<ExpensesMonthlyReport> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const { company } = await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      const to = toDate || todayIso();
      const from = fromDate || fyStartOf(to);
      const { kinds, lines, signed } = await this.loadExpenseContext(qr, tenantId, companyId, from, to);

      const monthMap = new Map<string, { vouchers: Set<string>; direct: number; indirect: number }>();
      for (const l of lines) {
        const ym = l.date.substring(0, 7);
        const m = monthMap.get(ym) || { vouchers: new Set<string>(), direct: 0, indirect: 0 };
        m.vouchers.add(l.voucherId);
        if (kinds.get(l.ledgerId)!.isDirect) m.direct += signed(l);
        else m.indirect += signed(l);
        monthMap.set(ym, m);
      }

      let prevTotal: number | undefined;
      let grand = new Decimal(0);
      const rows: ExpensesMonthlyRow[] = Array.from(monthMap.keys())
        .sort()
        .map((ym) => {
          const m = monthMap.get(ym)!;
          const total = m.direct + m.indirect;
          const variation =
            prevTotal !== undefined && prevTotal !== 0 ? r2(((total - prevTotal) / Math.abs(prevTotal)) * 100) : undefined;
          prevTotal = total;
          grand = grand.plus(total);
          return {
            month: ym,
            voucherCount: m.vouchers.size,
            totalExpenses: r2(total),
            directExpenses: r2(m.direct),
            indirectExpenses: r2(m.indirect),
            variationPercentage: variation,
          };
        });

      return {
        companyId,
        companyName: company.legalName,
        fromDate: from,
        toDate: to,
        generatedAt: new Date().toISOString(),
        currency: 'INR',
        totalExpenses: r2(grand),
        monthlyAverage: rows.length > 0 ? r2(grand.div(rows.length)) : 0,
        rows,
      };
    });
  }

  async getExpensesVendorReport(
    tenantId: string,
    companyId: string,
    fromDate?: string,
    toDate?: string,
  ): Promise<ExpensesVendorReport> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const { company } = await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      const to = toDate || todayIso();
      const from = fromDate || fyStartOf(to);
      const ctx = await this.loadExpenseContext(qr, tenantId, companyId, from, to);

      const netByVoucher = new Map<string, number>();
      for (const l of ctx.lines) netByVoucher.set(l.voucherId, (netByVoucher.get(l.voucherId) || 0) + ctx.signed(l));
      const payees = await this.resolvePayees(qr, tenantId, companyId, [...netByVoucher.keys()], ctx);

      const vendorMap = new Map<string, { vendorId?: string; vendorName: string; isVendor: boolean; vouchers: Set<string>; total: number; maxSingle: number }>();
      let grand = 0;
      for (const [voucherId, amount] of netByVoucher) {
        grand += amount;
        const list = payees.get(voucherId);
        const targets = list && list.length ? list : [{ key: 'unattributed', name: 'Unattributed (journal adjustments)', isVendor: false, weight: 1 }];
        for (const t of targets) {
          const share = amount * t.weight;
          const v = vendorMap.get(t.key) || { vendorId: t.isVendor ? t.key : undefined, vendorName: t.name, isVendor: t.isVendor, vouchers: new Set<string>(), total: 0, maxSingle: 0 };
          v.vouchers.add(voucherId);
          v.total += share;
          v.maxSingle = Math.max(v.maxSingle, share);
          vendorMap.set(t.key, v);
        }
      }

      const rows: ExpensesVendorRow[] = Array.from(vendorMap.values()).map((v) => ({
        vendorId: v.vendorId,
        vendorName: v.vendorName,
        voucherCount: v.vouchers.size,
        totalAmount: r2(v.total),
        percentageOfTotal: grand !== 0 ? r2((v.total / grand) * 100) : 0,
        // Sec 194C thresholds (single bill > 30,000 or > 1,00,000 in the year);
        // other sections (194J/194I...) depend on the nature of the payment.
        tdsApplicable: v.isVendor && (v.maxSingle > 30000 || v.total > 100000),
      }));
      rows.sort((a, b) => b.totalAmount - a.totalAmount);

      return {
        companyId,
        companyName: company.legalName,
        fromDate: from,
        toDate: to,
        generatedAt: new Date().toISOString(),
        currency: 'INR',
        totalExpenses: r2(grand),
        rows,
      };
    });
  }

  async getExpensesCategoryReport(
    tenantId: string,
    companyId: string,
    fromDate?: string,
    toDate?: string,
  ): Promise<ExpensesCategoryReport> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const { company } = await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      const to = toDate || todayIso();
      const from = fromDate || fyStartOf(to);
      const { byId, kinds, lines, signed } = await this.loadExpenseContext(qr, tenantId, companyId, from, to);

      const catMap = new Map<string, { groupId: string; categoryName: string; nature: string; vouchers: Set<string>; total: number }>();
      let grand = 0;
      for (const l of lines) {
        const ledger = byId.get(l.ledgerId)!;
        const kind = kinds.get(l.ledgerId)!;
        const c = catMap.get(ledger.groupId) || { groupId: ledger.groupId, categoryName: kind.groupName, nature: kind.isDirect ? 'DIRECT' : 'INDIRECT', vouchers: new Set<string>(), total: 0 };
        c.vouchers.add(l.voucherId);
        c.total += signed(l);
        grand += signed(l);
        catMap.set(ledger.groupId, c);
      }

      const rows: ExpensesCategoryRow[] = Array.from(catMap.values()).map((c) => ({
        groupId: c.groupId,
        categoryName: c.categoryName,
        nature: c.nature,
        voucherCount: c.vouchers.size,
        totalAmount: r2(c.total),
        percentageOfTotal: grand !== 0 ? r2((c.total / grand) * 100) : 0,
      }));
      rows.sort((a, b) => b.totalAmount - a.totalAmount);

      return {
        companyId,
        companyName: company.legalName,
        fromDate: from,
        toDate: to,
        generatedAt: new Date().toISOString(),
        currency: 'INR',
        totalExpenses: r2(grand),
        rows,
      };
    });
  }

  async getExpensesRegisterReport(
    tenantId: string,
    companyId: string,
    fromDate?: string,
    toDate?: string,
    voucherType?: string,
  ): Promise<ExpensesRegisterReport> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const { company } = await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      const to = toDate || todayIso();
      const from = fromDate || fyStartOf(to);
      const ctx = await this.loadExpenseContext(qr, tenantId, companyId, from, to);
      const lines = voucherType ? ctx.lines.filter((l) => l.voucherType === voucherType) : ctx.lines;
      const payees = await this.resolvePayees(qr, tenantId, companyId, lines.map((l) => l.voucherId), ctx);

      let total = 0;
      const rows: ExpensesRegisterRow[] = [...lines].reverse().map((l) => {
        const amt = ctx.signed(l);
        total += amt;
        return {
          voucherId: l.voucherId,
          voucherDate: l.date,
          voucherNumber: l.voucherNumber,
          voucherType: l.voucherType,
          ledgerName: ctx.byId.get(l.ledgerId)?.name || '',
          categoryName: ctx.kinds.get(l.ledgerId)?.groupName || '',
          vendorName: (payees.get(l.voucherId) || []).map((p) => p.name).join(', ') || undefined,
          narration: l.narration || undefined,
          amount: r2(amt),
        };
      });

      return {
        companyId,
        companyName: company.legalName,
        fromDate: from,
        toDate: to,
        generatedAt: new Date().toISOString(),
        currency: 'INR',
        totalExpenses: r2(total),
        voucherCount: new Set(rows.map((r) => r.voucherId)).size,
        rows,
      };
    });
  }

  /**
   * Purchases by purchase ledger. Purchase bills are posted as PURCHASE
   * vouchers with no item lines, so there is no item/quantity data to report;
   * this groups purchases by the purchase/expense ledger they were booked to,
   * with the input-tax legs of each voucher apportioned to its purchase legs.
   * Debit notes (purchase returns) are deducted.
   */
  async getPurchasesItemReport(
    tenantId: string,
    companyId: string,
    fromDate?: string,
    toDate?: string,
  ): Promise<PurchasesItemReport> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const { company } = await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      const to = toDate || todayIso();
      const from = fromDate || fyStartOf(to);
      const groups = await loadGroupIndex(qr, tenantId, companyId);
      const ledgers = await loadLedgers(qr, tenantId, companyId);
      const kinds = new Map(ledgers.map((l) => [l.id, classifyLedger(l, groups)]));
      const byId = new Map(ledgers.map((l) => [l.id, l]));
      const lines = await loadPostedLines(qr, tenantId, companyId, { from, to, voucherTypes: ['PURCHASE', 'DEBIT_NOTE'] });

      const map = new Map<string, PurchasesItemRow & { vouchers: Set<string> }>();
      for (const [voucherId, legs] of groupByVoucher(lines)) {
        const isReturn = legs[0].voucherType === 'DEBIT_NOTE';
        const sign = isReturn ? -1 : 1;
        // Purchase side: debits on a purchase bill, credits on a debit note.
        const onSide = (l: PostedLine) => (isReturn ? !l.isDebit : l.isDebit);
        const goods = legs.filter((l) => onSide(l) && (kinds.get(l.ledgerId)!.isPurchase || kinds.get(l.ledgerId)!.isExpense));
        const tax = legs.filter((l) => onSide(l) && kinds.get(l.ledgerId)!.isTax).reduce((s, l) => s + l.amount, 0);
        const goodsTotal = goods.reduce((s, l) => s + l.amount, 0);
        for (const g of goods) {
          const ledger = byId.get(g.ledgerId)!;
          const row =
            map.get(g.ledgerId) ||
            ({
              itemId: g.ledgerId,
              itemName: ledger.name,
              itemCode: ledger.code,
              hsnSacCode: undefined,
              uom: '-',
              quantityPurchased: 0,
              avgPurchasePrice: 0,
              taxableAmount: 0,
              totalTax: 0,
              totalAmount: 0,
              voucherCount: 0,
              vouchers: new Set<string>(),
            } as any);
          const taxShare = goodsTotal > 0 ? (tax * g.amount) / goodsTotal : 0;
          row.taxableAmount += sign * g.amount;
          row.totalTax += sign * taxShare;
          row.totalAmount += sign * (g.amount + taxShare);
          row.vouchers.add(voucherId);
          map.set(g.ledgerId, row);
        }
      }

      const rows = Array.from(map.values()).map(({ vouchers, ...r }) => ({
        ...r,
        voucherCount: vouchers.size,
        taxableAmount: r2(r.taxableAmount),
        totalTax: r2(r.totalTax),
        totalAmount: r2(r.totalAmount),
      }));
      rows.sort((a, b) => b.totalAmount - a.totalAmount);
      const sum = (k: 'taxableAmount' | 'totalTax' | 'totalAmount') => r2(rows.reduce((s, r) => s.plus(r[k]), new Decimal(0)));

      return {
        companyId,
        companyName: company.legalName,
        fromDate: from,
        toDate: to,
        generatedAt: new Date().toISOString(),
        currency: 'INR',
        totalItemsPurchased: rows.length,
        totalQuantity: 0,
        totalTaxable: sum('taxableAmount'),
        totalTax: sum('totalTax'),
        totalPurchases: sum('totalAmount'),
        rows,
      };
    });
  }

  // =========================================================================
  // --- CASH & BANK AUDIT SUITE ---
  // =========================================================================

  /** Frontend tab ids and older API ids -> canonical audit type. */
  private static readonly CASH_AUDIT_ALIASES: Record<string, string> = {
    'cash-over-10k': 'payments-above-10k',
    'cash-payments-over-10k': 'payments-above-10k',
    'cash-over-2l': 'receipts-above-2lakh',
    'cash-receipts-over-2l': 'receipts-above-2lakh',
    'cash-payments-non-pv': 'payments-not-pv',
    'cash-receipts-non-rv': 'receipts-not-rv',
    'cash-capital-transactions': 'capital-cash',
    'cash-payments-above-10k': 'payments-above-10k',
    'cash-receipts-above-10k': 'receipts-above-10k',
    'cash-receipts-above-2lakh': 'receipts-above-2lakh',
  };

  async getCashBankAuditReport(
    tenantId: string,
    companyId: string,
    auditTypeRaw: string = 'cash-negative',
    fromDate?: string,
    toDate?: string,
  ): Promise<CashBankAuditReport> {
    const auditType = ReportsService.CASH_AUDIT_ALIASES[auditTypeRaw] || auditTypeRaw;
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const { company } = await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      const to = toDate || todayIso();
      const from = fromDate || fyStartOf(to);
      const groups = await loadGroupIndex(qr, tenantId, companyId);
      const ledgers = await loadLedgers(qr, tenantId, companyId);
      const kinds = new Map(ledgers.map((l) => [l.id, classifyLedger(l, groups)]));
      const byId = new Map(ledgers.map((l) => [l.id, l]));
      const partiesByLedger = await loadPartiesByLedger(qr, tenantId, companyId);
      const k = (id: string) => kinds.get(id)!;
      const nameOf = (id: string) => soleParty(partiesByLedger, id)?.name || byId.get(id)?.name || 'Unknown';

      const cashIds = ledgers.filter((l) => k(l.id).isCash).map((l) => l.id);
      const bankIds = ledgers.filter((l) => k(l.id).isBank).map((l) => l.id);
      const rows: CashBankAuditRow[] = [];
      let remarks = '';
      let actionGuidance = '';

      // Running end-of-day balances; one finding per account per day that closes negative.
      const negativeBalances = async (ids: string[], label: string) => {
        if (!ids.length) return;
        const pre = netByLedger(await loadPostedLines(qr, tenantId, companyId, { ledgerIds: ids, before: from }));
        const lines = await loadPostedLines(qr, tenantId, companyId, { ledgerIds: ids, from, to });
        for (const id of ids) {
          const l = byId.get(id)!;
          const p = pre.get(id) || { dr: 0, cr: 0 };
          let bal = openingAsDebit(l, k(id)) + p.dr - p.cr;
          const days = new Map<string, PostedLine[]>();
          for (const e of lines.filter((x) => x.ledgerId === id)) {
            const arr = days.get(e.date) || [];
            arr.push(e);
            days.set(e.date, arr);
          }
          for (const [date, entries] of days) {
            const dayNet = entries.reduce((s, e) => s + (e.isDebit ? e.amount : -e.amount), 0);
            bal += dayNet;
            if (bal < -0.005) {
              const last = entries[entries.length - 1];
              rows.push({
                date,
                accountName: l.name,
                voucherType: last.voucherType,
                voucherNumber: entries.map((e) => e.voucherNumber).filter((v, i, a) => a.indexOf(v) === i).join(', '),
                particulars: `${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}; net ${dayNet < 0 ? 'outflow' : 'inflow'} for the day`,
                amount: r2(Math.abs(dayNet)),
                balanceAfterTransaction: r2(bal),
                violationReason: `${label} balance negative at day end`,
                statutoryLimitExceeded: true,
              });
            }
          }
        }
      };

      if (auditType === 'cash-negative' || auditType === 'bank-negative') {
        const isCash = auditType === 'cash-negative';
        remarks = isCash
          ? 'Cash balance can never be negative - you cannot spend cash you do not have.'
          : 'Bank account balance went below zero (overdraft / cash-credit accounts are excluded).';
        actionGuidance = isCash
          ? 'Check for missing receipts, cash deposits recorded on the wrong date, or duplicate payments.'
          : 'Check for dishonoured cheques, unrecorded deposits, or reclassify the account as Bank OD if it is an overdraft.';
        await negativeBalances(isCash ? cashIds : bankIds.filter((id) => !k(id).isOverdraft), isCash ? 'Cash' : 'Bank');
      } else {
        // Every other audit looks at whole vouchers touching cash/bank ledgers in the period.
        const touched = await loadPostedLines(qr, tenantId, companyId, { from, to, ledgerIds: [...cashIds, ...bankIds] });
        const legsAll = await loadPostedLines(qr, tenantId, companyId, { voucherIds: [...new Set(touched.map((t) => t.voucherId))] });
        const vouchers = [...groupByVoucher(legsAll).values()];
        const isCashL = (l: PostedLine) => k(l.ledgerId).isCash;
        const isBankL = (l: PostedLine) => k(l.ledgerId).isBank;
        const counterNames = (legs: PostedLine[], debitSide: boolean, exclude: (l: PostedLine) => boolean) =>
          legs.filter((l) => l.isDebit === debitSide && !exclude(l)).map((l) => nameOf(l.ledgerId)).join(', ');
        const push = (legs: PostedLine[], account: PostedLine, amount: number, counter: string, extra: Partial<CashBankAuditRow> = {}) =>
          rows.push({
            date: account.date,
            accountName: byId.get(account.ledgerId)?.name || '',
            voucherType: account.voucherType,
            voucherNumber: account.voucherNumber,
            particulars: account.narration || legs.find((l) => l.narration)?.narration || '-',
            counterAccountName: counter || undefined,
            amount: r2(amount),
            ...extra,
          });

        // Per-person per-day cash aggregation (Sec 40A(3) / 269ST are per person per day).
        const cashByPersonDay = (paying: boolean) => {
          const agg = new Map<string, { date: string; person: string; total: number; vouchers: string[]; legs: PostedLine[] }>();
          for (const legs of vouchers) {
            const cashLegs = legs.filter((l) => isCashL(l) && l.isDebit !== paying);
            if (!cashLegs.length) continue;
            // Persons = opposite-side legs that are not cash/bank (bank legs are deposits/withdrawals, not payees).
            const persons = legs.filter((l) => l.isDebit === paying && !isCashL(l) && !isBankL(l) && !k(l.ledgerId).isTax);
            const cashAmt = cashLegs.reduce((s, l) => s + l.amount, 0);
            const personTotal = persons.reduce((s, l) => s + l.amount, 0) || 1;
            for (const p of persons) {
              const key = `${p.date}|${p.ledgerId}`;
              const a = agg.get(key) || { date: p.date, person: nameOf(p.ledgerId), total: 0, vouchers: [], legs: [] };
              a.total += (cashAmt * p.amount) / personTotal;
              a.vouchers.push(p.voucherNumber);
              a.legs.push(cashLegs[0]);
              agg.set(key, a);
            }
          }
          return [...agg.values()];
        };
        const pushAggregate = (a: { date: string; person: string; total: number; vouchers: string[]; legs: PostedLine[] }, reason: string) =>
          rows.push({
            date: a.date,
            accountName: byId.get(a.legs[0].ledgerId)?.name || 'Cash',
            voucherType: a.legs[0].voucherType,
            voucherNumber: [...new Set(a.vouchers)].join(', '),
            particulars: `${new Set(a.vouchers).size} voucher(s) with ${a.person} on this day`,
            counterAccountName: a.person,
            amount: r2(a.total),
            violationReason: reason,
            statutoryLimitExceeded: true,
          });

        switch (auditType) {
          case 'inter-bank': {
            remarks = 'Fund transfers between the company\'s own bank accounts.';
            actionGuidance = 'Reconcile with both bank statements to ensure both legs are cleared on the same dates.';
            for (const legs of vouchers) {
              const dr = legs.filter((l) => l.isDebit && isBankL(l));
              const cr = legs.filter((l) => !l.isDebit && isBankL(l));
              if (dr.length && cr.length) {
                for (const d of dr) push(legs, d, d.amount, `From ${cr.map((c) => nameOf(c.ledgerId)).join(', ')}`);
              }
            }
            break;
          }
          case 'cash-withdrawals':
          case 'cash-deposits': {
            const withdrawal = auditType === 'cash-withdrawals';
            remarks = withdrawal ? 'Cash withdrawn from bank accounts into cash-in-hand.' : 'Cash deposited from cash-in-hand into bank accounts.';
            actionGuidance = 'Match each entry with the bank statement and the cash book on the same date.';
            for (const legs of vouchers) {
              const cashSide = legs.filter((l) => isCashL(l) && l.isDebit === withdrawal);
              const bankSide = legs.filter((l) => isBankL(l) && l.isDebit !== withdrawal);
              if (cashSide.length && bankSide.length) {
                for (const c of cashSide) push(legs, c, c.amount, bankSide.map((b) => nameOf(b.ledgerId)).join(', '));
              }
            }
            break;
          }
          case 'cash-expenses':
          case 'cash-income': {
            const expenses = auditType === 'cash-expenses';
            remarks = expenses ? 'Expenses paid in cash.' : 'Income received in cash.';
            actionGuidance = expenses ? 'Ensure each cash expense has a supporting bill and is within limits.' : 'Verify cash income is deposited and reflected in sales/GST returns.';
            for (const legs of vouchers) {
              const cashLegs = legs.filter((l) => isCashL(l) && l.isDebit !== expenses);
              if (!cashLegs.length) continue;
              const targets = legs.filter((l) => l.isDebit === expenses && k(l.ledgerId).nature === (expenses ? 'EXPENSE' : 'INCOME'));
              for (const t of targets) push(legs, cashLegs[0], t.amount, nameOf(t.ledgerId));
            }
            break;
          }
          case 'payments-not-pv':
          case 'receipts-not-rv': {
            const payments = auditType === 'payments-not-pv';
            const expected = payments ? 'PAYMENT' : 'RECEIPT';
            remarks = payments ? 'Cash paid out through vouchers other than Payment vouchers.' : 'Cash received through vouchers other than Receipt vouchers.';
            actionGuidance = 'Check voucher classification; cash movements should go through Payment/Receipt (or Contra) vouchers.';
            for (const legs of vouchers) {
              if (legs[0].voucherType === expected || legs[0].voucherType === 'CONTRA') continue;
              for (const c of legs.filter((l) => isCashL(l) && l.isDebit !== payments)) {
                push(legs, c, c.amount, counterNames(legs, payments, isCashL));
              }
            }
            break;
          }
          case 'payments-above-10k': {
            remarks = 'Sec 40A(3): expenditure paid in cash above ₹10,000 to a person in a day is disallowed (₹35,000 for transporters).';
            actionGuidance = 'Pay through banking channels, or document the Rule 6DD exception that applies.';
            for (const a of cashByPersonDay(true)) if (a.total > 10000) pushAggregate(a, 'Sec 40A(3): cash paid to one person in a day exceeds ₹10,000');
            break;
          }
          case 'receipts-above-10k': {
            remarks = 'Cash received above ₹10,000 from a person in a day (watch Sec 269SS for loans/deposits ≥ ₹20,000).';
            actionGuidance = 'Confirm the nature of each receipt; loans and deposits must not be accepted in cash.';
            for (const a of cashByPersonDay(false)) if (a.total > 10000) pushAggregate(a, 'Cash received from one person in a day exceeds ₹10,000');
            break;
          }
          case 'receipts-above-2lakh': {
            remarks = 'Sec 269ST: receiving ₹2,00,000 or more in cash from a person in a day attracts a penalty equal to the amount (Sec 271DA).';
            actionGuidance = 'Stop accepting such cash receipts; accept only banking modes.';
            for (const a of cashByPersonDay(false)) if (a.total >= 200000) pushAggregate(a, 'Sec 269ST: cash received from one person in a day ≥ ₹2,00,000');
            break;
          }
          case 'capital-cash': {
            remarks = 'Capital introduced or withdrawn in cash.';
            actionGuidance = 'Verify the source of cash capital and keep owner confirmations on file.';
            for (const legs of vouchers) {
              const cashLegs = legs.filter(isCashL);
              const capital = legs.filter((l) => k(l.ledgerId).isCapital);
              if (cashLegs.length && capital.length) for (const c of capital) push(legs, cashLegs[0], c.amount, nameOf(c.ledgerId));
            }
            break;
          }
          default:
            throw new BadRequestException(`Unknown cash/bank audit type '${auditTypeRaw}'.`);
        }
      }

      rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      const totalAmount = rows.reduce((s, r) => s.plus(r.amount), new Decimal(0));
      return {
        companyId,
        companyName: company.legalName,
        reportType: auditType,
        remarks,
        actionGuidance,
        fromDate: from,
        toDate: to,
        totalCount: rows.length,
        totalAmount: r2(totalAmount),
        rows,
      };
    });
  }

  // =========================================================================
  // --- PAYABLES & MASTER HYGIENE SUITE ---
  // Creditors = ledgers under Sundry Creditors (by group, not by name).
  // Balances are credit-positive: positive = we owe the vendor.
  // =========================================================================

  private async loadCreditors(qr: QueryRunner, tenantId: string, companyId: string) {
    const groups = await loadGroupIndex(qr, tenantId, companyId);
    const ledgers = await loadLedgers(qr, tenantId, companyId);
    const partiesByLedger = await loadPartiesByLedger(qr, tenantId, companyId);
    const creditors = ledgers
      .map((l) => ({ l, kind: classifyLedger(l, groups) }))
      .filter((x) => x.kind.isCreditor);
    return { creditors, partiesByLedger };
  }

  async getPayablesSummaryReport(
    tenantId: string,
    companyId: string,
    fromDate?: string,
    toDate?: string,
    view: string = 'summary',
  ): Promise<PayablesSummaryReport> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const { company } = await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      const to = toDate || todayIso();
      const from = fromDate || fyStartOf(to);
      const { creditors, partiesByLedger } = await this.loadCreditors(qr, tenantId, companyId);
      const movement = await aggregateByLedger(qr, tenantId, companyId, { from, to });

      // For the 'receipts' / 'non-purchase' views, the period columns only show
      // the vouchers that view is about.
      let viewMovement: Map<string, { dr: number; cr: number }> | undefined;
      if (view === 'receipts' || view === 'non-purchase') {
        const lines = await loadPostedLines(qr, tenantId, companyId, { from, to, ledgerIds: creditors.map((c) => c.l.id) });
        const filtered = lines.filter((l) =>
          view === 'receipts' ? l.voucherType === 'RECEIPT' : !['PURCHASE', 'PAYMENT', 'DEBIT_NOTE', 'RECEIPT'].includes(l.voucherType),
        );
        viewMovement = netByLedger(filtered);
      }

      const rows: PayablesSummaryRow[] = [];
      for (const { l, kind } of creditors) {
        const mv = movement.get(l.id) || { preDr: 0, preCr: 0, dr: 0, cr: 0 };
        const opening = -openingAsDebit(l, kind) + mv.preCr - mv.preDr;
        const closing = opening + mv.cr - mv.dr;
        const period = viewMovement ? viewMovement.get(l.id) : { dr: mv.dr, cr: mv.cr };
        if (view === 'advances' && !(closing < -0.005)) continue;
        if (viewMovement && !period) continue;
        if (view === 'summary' && Math.abs(opening) < 0.005 && mv.dr === 0 && mv.cr === 0) continue;
        const party = soleParty(partiesByLedger, l.id);
        rows.push({
          ledgerId: l.id,
          ledgerName: party?.name || l.name,
          primaryGroup: kind.groupName,
          pan: party?.pan || undefined,
          gstin: party?.gstin || undefined,
          openingBalance: r2(opening),
          debitAmount: r2(period?.dr || 0),
          creditAmount: r2(period?.cr || 0),
          closingBalance: r2(closing),
          // Advances view: amount the vendor owes us back / must bill against.
          netPayable: view === 'advances' ? r2(-closing) : r2(Math.max(closing, 0)),
        });
      }
      rows.sort((a, b) => b.netPayable - a.netPayable);

      const meta: Record<string, [string, string]> = {
        summary: ['Outstanding payable to each vendor for the period.', 'Confirm balances with vendors and plan payments.'],
        advances: ['Vendors with a debit balance: advances paid or excess payments.', 'Obtain bills against advances or recover the excess.'],
        receipts: ['Money received from vendors (refunds) through Receipt vouchers.', 'Adjust against outstanding bills or verify the bank credit.'],
        'non-purchase': ['Vendor ledger entries booked through vouchers other than Purchase, Payment, Receipt or Debit Note.', 'Scrutinise journal and contra entries on vendor accounts.'],
      };
      const [remarks, actionGuidance] = meta[view] || meta.summary;
      return {
        companyId,
        companyName: company.legalName,
        remarks,
        actionGuidance,
        fromDate: from,
        toDate: to,
        totalPayable: r2(rows.reduce((s, r) => s.plus(r.netPayable), new Decimal(0))),
        totalVendors: rows.length,
        rows,
      };
    });
  }

  /**
   * Bill-wise ageing of vendor balances. Each credit to a vendor ledger is a
   * bill; payments and debit notes settle the oldest bills first (FIFO), so the
   * closing balance is aged by the dates of the most recent bills.
   */
  async getPayablesAgeingReport(
    tenantId: string,
    companyId: string,
    asOfDate?: string,
  ): Promise<{
    companyId: string;
    companyName: string;
    asOfDate: string;
    totalOutstanding: number;
    rows: PayablesAgeingRow[];
  }> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const { company } = await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      const asOf = asOfDate || todayIso();
      const { creditors, partiesByLedger } = await this.loadCreditors(qr, tenantId, companyId);
      const lines = await loadPostedLines(qr, tenantId, companyId, { to: asOf, ledgerIds: creditors.map((c) => c.l.id) });

      const rows: PayablesAgeingRow[] = [];
      for (const { l, kind } of creditors) {
        const own = lines.filter((x) => x.ledgerId === l.id);
        const openingCr = -openingAsDebit(l, kind);
        const closing = own.reduce((s, x) => s + (x.isDebit ? -x.amount : x.amount), openingCr);
        if (closing <= 0.005) continue;
        const bills = own.filter((x) => !x.isDebit).map((x) => ({ date: x.date, amount: x.amount }));
        // An opening credit balance is the oldest "bill".
        if (openingCr > 0) bills.unshift({ date: '0000-01-01', amount: openingCr });
        const buckets = emptyBuckets();
        for (const b of allocateOutstandingFifo(bills, closing)) {
          if (b.outstanding <= 0) continue;
          const age = b.date === '0000-01-01' ? Number.MAX_SAFE_INTEGER : daysBetween(b.date, asOf);
          addToBucket(buckets, age, b.outstanding);
        }
        const party = soleParty(partiesByLedger, l.id);
        rows.push({
          vendorId: l.id,
          vendorName: party?.name || l.name,
          pan: party?.pan || undefined,
          gstin: party?.gstin || undefined,
          totalOutstanding: r2(closing),
          current_0_30: r2(buckets.current_0_30),
          bracket_31_60: r2(buckets.bracket_31_60),
          bracket_61_90: r2(buckets.bracket_61_90),
          bracket_90_plus: r2(buckets.bracket_90_plus),
        });
      }
      rows.sort((a, b) => b.totalOutstanding - a.totalOutstanding);

      return {
        companyId,
        companyName: company.legalName,
        asOfDate: asOf,
        totalOutstanding: r2(rows.reduce((s, r) => s.plus(r.totalOutstanding), new Decimal(0))),
        rows,
      };
    });
  }

  async getLedgerHygieneReport(
    tenantId: string,
    companyId: string,
    hygieneTypeRaw: string = 'squared-off',
    fromDate?: string,
    toDate?: string,
  ): Promise<{
    companyId: string;
    companyName: string;
    hygieneType: string;
    remarks: string;
    actionGuidance: string;
    fromDate: string;
    toDate: string;
    rows: LedgerHygieneRow[];
  }> {
    const aliases: Record<string, string> = { stagnant: 'same-balance', 'negative-balance': 'negative', 'not-used': 'unused' };
    const hygieneType = aliases[hygieneTypeRaw] || hygieneTypeRaw;
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const { company } = await this.resolveCompanyAndTenant(qr, tenantId, companyId);
      const to = toDate || todayIso();
      const from = fromDate || fyStartOf(to);
      const groups = await loadGroupIndex(qr, tenantId, companyId);
      const ledgers = await loadLedgers(qr, tenantId, companyId);
      const kinds = new Map(ledgers.map((l) => [l.id, classifyLedger(l, groups)]));
      const partiesByLedger = await loadPartiesByLedger(qr, tenantId, companyId);
      const rows: LedgerHygieneRow[] = [];
      let remarks = '';
      let actionGuidance = '';

      if (hygieneType === 'missing-pan' || hygieneType === 'missing-gstin') {
        const parties = await qr.manager.getRepository(PartyOrmEntity).find({ where: { tenantId, companyId, isActive: true } as any });
        const ledgerOfParty = new Map<string, string>();
        for (const [ledgerId, ps] of partiesByLedger) for (const p of ps) ledgerOfParty.set(p.id, ledgerId);
        const groupFor = (p: PartyOrmEntity) => {
          const lid = ledgerOfParty.get(p.id);
          const l = lid ? ledgers.find((x) => x.id === lid) : undefined;
          return l ? kinds.get(l.id)!.groupName : p.partyType === 'CUSTOMER' ? 'Sundry Debtors' : 'Sundry Creditors';
        };
        const isVendor = (p: PartyOrmEntity) => p.partyType === 'VENDOR' || p.partyType === 'BOTH';
        const unregistered = (p: PartyOrmEntity) => ['UNREGISTERED', 'OVERSEAS'].includes(String(p.registrationType || ''));

        if (hygieneType === 'missing-pan') {
          remarks = 'Vendors without a PAN: TDS must be deducted at the higher rate (20%) under Sec 206AA.';
          actionGuidance = 'Collect PAN before the next payment to avoid higher TDS.';
          for (const p of parties) {
            if (isVendor(p) && !(p.pan || '').trim()) {
              rows.push({ ledgerId: p.id, ledgerName: p.name, groupName: groupFor(p), openingBalance: 0, closingBalance: 0, totalDebit: 0, totalCredit: 0, issueType: 'PAN_MISSING', description: 'PAN not recorded in the vendor master' });
            }
          }
        } else {
          remarks = 'Registered parties without a GSTIN, and unregistered vendors whose purchases may attract reverse charge.';
          actionGuidance = 'Collect the GSTIN (needed for ITC and B2B invoicing) or verify RCM liability for unregistered vendors.';
          for (const p of parties) {
            if ((p.gstin || '').trim()) continue;
            if (!unregistered(p)) {
              rows.push({ ledgerId: p.id, ledgerName: p.name, groupName: groupFor(p), openingBalance: 0, closingBalance: 0, totalDebit: 0, totalCredit: 0, issueType: 'GSTIN_MISSING', description: `Marked ${p.registrationType || 'registered'} but no GSTIN recorded` });
            } else if (isVendor(p) && p.registrationType !== 'OVERSEAS') {
              rows.push({ ledgerId: p.id, ledgerName: p.name, groupName: groupFor(p), openingBalance: 0, closingBalance: 0, totalDebit: 0, totalCredit: 0, issueType: 'GSTIN_MISSING', description: 'Unregistered vendor - verify reverse-charge applicability' });
            }
          }
        }
      } else {
        const movement = await aggregateByLedger(qr, tenantId, companyId, { from, to });
        const everUsed = new Set<string>(
          (await qr.query(
            `SELECT DISTINCT je.ledger_id AS "ledgerId" FROM journal_entries je JOIN vouchers v ON v.id = je.voucher_id
              WHERE je.tenant_id = $1 AND v.company_id = $2 AND ${bookedSql('v')}`,
            [tenantId, companyId],
          )).map((r: any) => r.ledgerId),
        );
        const meta: Record<string, [string, string]> = {
          'squared-off': ['Accounts with activity in the period and a zero closing balance.', 'Send balance confirmations and archive settled accounts.'],
          'same-balance': ['Balance-sheet accounts carrying a balance with no entries during the period.', 'Review for long-pending dues, disputes or write-backs.'],
          unused: ['Ledgers with no entries ever and no opening balance.', 'Deactivate unused or duplicate ledgers.'],
          negative: ['Expense ledgers with a credit (negative) balance.', 'Check for misclassified receipts or reversals posted twice.'],
        };
        if (!meta[hygieneType]) throw new BadRequestException(`Unknown ledger hygiene type '${hygieneTypeRaw}'.`);
        [remarks, actionGuidance] = meta[hygieneType];

        for (const l of ledgers) {
          const kind = kinds.get(l.id)!;
          const mv = movement.get(l.id) || { preDr: 0, preCr: 0, dr: 0, cr: 0 };
          const debitNature = kind.nature === 'ASSET' || kind.nature === 'EXPENSE';
          const s = debitNature ? 1 : -1; // show balances in the ledger's natural sign
          const openingDr = openingAsDebit(l, kind) + mv.preDr - mv.preCr;
          const closingDr = openingDr + mv.dr - mv.cr;
          const base = {
            ledgerId: l.id,
            ledgerName: l.name,
            groupName: kind.groupName,
            openingBalance: r2(openingDr * s),
            closingBalance: r2(closingDr * s),
            totalDebit: r2(mv.dr),
            totalCredit: r2(mv.cr),
          };
          const moved = mv.dr > 0 || mv.cr > 0;
          if (hygieneType === 'squared-off' && moved && Math.abs(closingDr) < 0.005) {
            rows.push({ ...base, issueType: 'SQUARED_OFF', description: 'Settled during the period - closing balance is zero' });
          } else if (
            hygieneType === 'same-balance' &&
            !moved &&
            Math.abs(openingDr) >= 0.005 &&
            // Income/expense ledgers start each year afresh; only balance-sheet accounts can be "stuck".
            ['ASSET', 'LIABILITY', 'EQUITY'].includes(kind.nature)
          ) {
            rows.push({ ...base, issueType: 'NO_MOVEMENT', description: 'Balance unchanged - no entries in the period' });
          } else if (hygieneType === 'unused' && !everUsed.has(l.id) && Math.abs(l.openingBalance) < 0.005) {
            rows.push({ ...base, issueType: 'NOT_USED', description: 'Never used in any voucher' });
          } else if (hygieneType === 'negative' && kind.isExpense && closingDr < -0.005) {
            rows.push({ ...base, issueType: 'NEGATIVE_BALANCE', description: 'Expense ledger shows a credit balance' });
          }
        }
      }

      rows.sort((a, b) => a.ledgerName.localeCompare(b.ledgerName));
      return {
        companyId,
        companyName: company.legalName,
        hygieneType,
        remarks,
        actionGuidance,
        fromDate: from,
        toDate: to,
        rows,
      };
    });
  }
}

