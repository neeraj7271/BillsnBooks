import type { BillingCycle } from '../../infrastructure/persistence/entities/billing.orm-entity';

/** GST on SaaS subscriptions: 18% (confirm the SAC code and rate with your CA). */
export const GST_RATE_PERCENT = 18;

export interface GstSplit {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
  totalPaise: number;
}

/** Intra-state supply: CGST + SGST (9% + 9%); inter-state: IGST 18%. */
export function splitGst(taxablePaise: number, sellerStateCode: string, placeOfSupply: string): GstSplit {
  const taxPaise = Math.round((taxablePaise * GST_RATE_PERCENT) / 100);
  const intraState = sellerStateCode === placeOfSupply;
  const cgstPaise = intraState ? Math.floor(taxPaise / 2) : 0;
  const sgstPaise = intraState ? taxPaise - cgstPaise : 0;
  return {
    taxablePaise,
    cgstPaise,
    sgstPaise,
    igstPaise: intraState ? 0 : taxPaise,
    taxPaise,
    totalPaise: taxablePaise + taxPaise,
  };
}

/**
 * Adds one billing cycle. Month ends are clamped: 31 Jan + 1 month = 28/29 Feb,
 * never 3 March.
 */
export function addCycle(from: Date, cycle: BillingCycle): Date {
  const months = cycle === 'YEARLY' ? 12 : 1;
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/** Indian financial year (April to March) of a date, in IST: "2026-27". */
export function financialYear(date: Date): string {
  const ist = new Date(date.getTime() + 330 * 60_000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** YYYY-MM-DD in IST. */
export function istDate(date: Date): string {
  return new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

export interface CurrentTerm {
  status: 'TRIALING' | 'ACTIVE' | 'CANCELLED';
  planCode: string;
  cycle: BillingCycle | null;
  start: Date;
  end: Date;
  /** Price paid for the current paid term (excl. GST), or null for trials and complimentary terms. */
  pricePaise: number | null;
}

/**
 * The subscription period a new purchase buys.
 * - Renewal of the same plan and cycle while paid time remains: extends from the current end.
 * - During a trial: starts now and keeps the remaining trial days.
 * - Plan or cycle change while paid time remains: starts now; the unused value
 *   of the current term is converted into extra days on the new plan.
 * - Otherwise (expired, in grace): starts now.
 */
export function nextPeriod(
  now: Date,
  current: CurrentTerm | null,
  purchase: { planCode: string; cycle: BillingCycle; pricePaise: number },
): { start: Date; end: Date; creditDays: number } {
  const remainingMs = current ? current.end.getTime() - now.getTime() : 0;

  if (!current || remainingMs <= 0 || current.status === 'CANCELLED') {
    return { start: now, end: addCycle(now, purchase.cycle), creditDays: 0 };
  }

  if (current.status === 'TRIALING') {
    return { start: now, end: addCycle(current.end, purchase.cycle), creditDays: remainingMs / 86_400_000 };
  }

  if (current.planCode === purchase.planCode && current.cycle === purchase.cycle) {
    return { start: current.start, end: addCycle(current.end, purchase.cycle), creditDays: 0 };
  }

  const baseEnd = addCycle(now, purchase.cycle);
  if (!current.pricePaise || purchase.pricePaise <= 0) {
    return { start: now, end: baseEnd, creditDays: 0 };
  }
  const currentTermMs = current.end.getTime() - current.start.getTime();
  const newTermMs = baseEnd.getTime() - now.getTime();
  const unusedValue = (current.pricePaise * remainingMs) / currentTermMs;
  const creditMs = (unusedValue / purchase.pricePaise) * newTermMs;
  return {
    start: now,
    end: new Date(baseEnd.getTime() + Math.floor(creditMs)),
    creditDays: creditMs / 86_400_000,
  };
}

export type EffectiveStatus = 'TRIALING' | 'ACTIVE' | 'GRACE' | 'EXPIRED';

/**
 * Paid terms get `graceDays` after the end date before the account turns
 * read-only; trials end without grace.
 */
export function effectiveStatus(
  sub: { status: string; currentPeriodEnd: Date; graceDays: number },
  now: Date = new Date(),
): { status: EffectiveStatus; graceEndsAt: Date | null } {
  const end = sub.currentPeriodEnd.getTime();
  if (sub.status === 'TRIALING') {
    return { status: now.getTime() <= end ? 'TRIALING' : 'EXPIRED', graceEndsAt: null };
  }
  if (now.getTime() <= end) return { status: 'ACTIVE', graceEndsAt: null };
  const graceEndsAt = new Date(end + sub.graceDays * 86_400_000);
  return { status: now <= graceEndsAt ? 'GRACE' : 'EXPIRED', graceEndsAt };
}

/** Start of the current calendar month in IST, as a UTC instant. */
export function istMonthStart(now = new Date()): Date {
  const ist = new Date(now.getTime() + 330 * 60_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 330 * 60_000);
}
