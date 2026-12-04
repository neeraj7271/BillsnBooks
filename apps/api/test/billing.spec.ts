import * as crypto from 'crypto';
import {
  addCycle,
  effectiveStatus,
  financialYear,
  istDate,
  nextPeriod,
  splitGst,
} from '../src/modules/billing/billing-math';
import { CashfreeClient } from '../src/modules/billing/cashfree.client';
import { normalisePhone } from '../src/modules/billing/billing.service';

const D = (s: string) => new Date(s);
const DAY = 86_400_000;

describe('billing-math', () => {
  describe('splitGst', () => {
    it('intra-state: CGST + SGST, 9% each', () => {
      expect(splitGst(59900, '27', '27')).toEqual({
        taxablePaise: 59900,
        cgstPaise: 5391,
        sgstPaise: 5391,
        igstPaise: 0,
        taxPaise: 10782,
        totalPaise: 70682,
      });
    });
    it('inter-state: IGST 18%', () => {
      const g = splitGst(19900, '27', '29');
      expect(g).toMatchObject({ cgstPaise: 0, sgstPaise: 0, igstPaise: 3582, totalPaise: 23482 });
    });
    it('odd tax amounts split without losing a paisa', () => {
      const g = splitGst(1, '07', '07'); // 0.18 → 0
      expect(g.cgstPaise + g.sgstPaise).toBe(g.taxPaise);
      const h = splitGst(19950, '07', '07'); // 3591 → 1795 + 1796
      expect(h.cgstPaise + h.sgstPaise).toBe(3591);
    });
  });

  describe('addCycle', () => {
    it('adds a month', () => expect(addCycle(D('2026-03-15T10:00:00Z'), 'MONTHLY').toISOString()).toBe('2026-04-15T10:00:00.000Z'));
    it('clamps month ends', () => {
      expect(addCycle(D('2026-01-31T00:00:00Z'), 'MONTHLY').toISOString()).toBe('2026-02-28T00:00:00.000Z');
      expect(addCycle(D('2028-01-31T00:00:00Z'), 'MONTHLY').toISOString()).toBe('2028-02-29T00:00:00.000Z');
    });
    it('adds a year, including from 29 Feb', () => {
      expect(addCycle(D('2026-12-03T00:00:00Z'), 'YEARLY').toISOString()).toBe('2027-12-03T00:00:00.000Z');
      expect(addCycle(D('2028-02-29T00:00:00Z'), 'YEARLY').toISOString()).toBe('2029-02-28T00:00:00.000Z');
    });
  });

  describe('financialYear / istDate (IST)', () => {
    it('April starts a new financial year in IST', () => {
      expect(financialYear(D('2026-03-31T18:29:00Z'))).toBe('2025-26'); // 31 Mar 23:59 IST
      expect(financialYear(D('2026-03-31T18:31:00Z'))).toBe('2026-27'); // 1 Apr 00:01 IST
      expect(financialYear(D('2099-06-01T00:00:00Z'))).toBe('2099-00');
    });
    it('istDate uses the Indian calendar day', () => {
      expect(istDate(D('2026-12-03T19:00:00Z'))).toBe('2026-12-04');
    });
  });

  describe('nextPeriod', () => {
    const now = D('2026-12-03T00:00:00Z');
    const buy = { planCode: 'BUSINESS', cycle: 'MONTHLY' as const, pricePaise: 59900 };

    it('no subscription or expired: starts now', () => {
      expect(nextPeriod(now, null, buy)).toEqual({ start: now, end: D('2027-01-03T00:00:00Z'), creditDays: 0 });
      const expired = { status: 'ACTIVE' as const, planCode: 'BUSINESS', cycle: 'MONTHLY' as const, start: D('2026-10-01'), end: D('2026-11-01'), pricePaise: 59900 };
      expect(nextPeriod(now, expired, buy).start).toEqual(now);
    });

    it('trial: remaining trial days are kept', () => {
      const trial = { status: 'TRIALING' as const, planCode: 'CA_100', cycle: null, start: D('2026-11-26'), end: D('2026-12-10T00:00:00Z'), pricePaise: null };
      const p = nextPeriod(now, trial, buy);
      expect(p.end.toISOString()).toBe('2027-01-10T00:00:00.000Z');
      expect(p.creditDays).toBeCloseTo(7);
    });

    it('early renewal of the same plan extends from the current end', () => {
      const cur = { status: 'ACTIVE' as const, planCode: 'BUSINESS', cycle: 'MONTHLY' as const, start: D('2026-11-20T00:00:00Z'), end: D('2026-12-20T00:00:00Z'), pricePaise: 59900 };
      const p = nextPeriod(now, cur, buy);
      expect(p.end.toISOString()).toBe('2027-01-20T00:00:00.000Z');
      expect(p.start).toEqual(cur.start);
    });

    it('upgrade: unused value becomes extra days on the new plan', () => {
      // 15 of 30 days left on ₹599 → ₹299.50 unused; CA_100 is ₹4,999/month (31 days Dec→Jan).
      const cur = { status: 'ACTIVE' as const, planCode: 'BUSINESS', cycle: 'MONTHLY' as const, start: D('2026-11-18T00:00:00Z'), end: D('2026-12-18T00:00:00Z'), pricePaise: 59900 };
      const p = nextPeriod(now, cur, { planCode: 'CA_100', cycle: 'MONTHLY', pricePaise: 499900 });
      const expectedCreditDays = ((59900 * 15) / 30 / 499900) * 31;
      expect(p.creditDays).toBeCloseTo(expectedCreditDays, 3);
      expect(p.end.getTime() - D('2027-01-03T00:00:00Z').getTime()).toBeCloseTo(expectedCreditDays * DAY, -3);
    });

    it('monthly → yearly on the same plan is treated as a change, with credit', () => {
      const cur = { status: 'ACTIVE' as const, planCode: 'BUSINESS', cycle: 'MONTHLY' as const, start: D('2026-11-18T00:00:00Z'), end: D('2026-12-18T00:00:00Z'), pricePaise: 59900 };
      const p = nextPeriod(now, cur, { planCode: 'BUSINESS', cycle: 'YEARLY', pricePaise: 599900 });
      expect(p.start).toEqual(now);
      expect(p.end.getTime()).toBeGreaterThan(D('2027-12-03T00:00:00Z').getTime());
    });
  });

  describe('effectiveStatus', () => {
    const end = D('2026-12-01T00:00:00Z');
    it('trial ends without grace', () => {
      expect(effectiveStatus({ status: 'TRIALING', currentPeriodEnd: end, graceDays: 7 }, D('2026-11-30')).status).toBe('TRIALING');
      expect(effectiveStatus({ status: 'TRIALING', currentPeriodEnd: end, graceDays: 7 }, D('2026-12-02')).status).toBe('EXPIRED');
    });
    it('paid: active, then 7 days grace, then expired (read-only)', () => {
      const sub = { status: 'ACTIVE', currentPeriodEnd: end, graceDays: 7 };
      expect(effectiveStatus(sub, D('2026-11-30')).status).toBe('ACTIVE');
      expect(effectiveStatus(sub, D('2026-12-05')).status).toBe('GRACE');
      expect(effectiveStatus(sub, D('2026-12-08T00:00:00Z')).status).toBe('GRACE');
      expect(effectiveStatus(sub, D('2026-12-08T00:00:01Z')).status).toBe('EXPIRED');
    });
  });
});

describe('normalisePhone', () => {
  it.each([
    ['9876543210', '9876543210'],
    ['+91 98765 43210', '9876543210'],
    ['919876543210', '9876543210'],
    ['09876543210', '9876543210'],
    ['1234567890', null],
    ['98765', null],
  ])('%s → %s', (input, out) => expect(normalisePhone(input)).toBe(out));
});

describe('CashfreeClient.verifyWebhookSignature', () => {
  const client = new CashfreeClient();
  const body = '{"data":{"order":{"order_id":"BB_1"}},"type":"PAYMENT_SUCCESS_WEBHOOK"}';
  const ts = '1764720000000';

  beforeEach(() => {
    process.env.CASHFREE_CLIENT_SECRET = 'test_secret';
  });
  afterAll(() => {
    delete process.env.CASHFREE_CLIENT_SECRET;
  });

  const sign = (b: string, t: string, secret = 'test_secret') =>
    crypto.createHmac('sha256', secret).update(t + b).digest('base64');

  it('accepts a correct signature', () => expect(client.verifyWebhookSignature(body, ts, sign(body, ts))).toBe(true));
  it('rejects a tampered body', () => expect(client.verifyWebhookSignature(body + ' ', ts, sign(body, ts))).toBe(false));
  it('rejects a different timestamp', () => expect(client.verifyWebhookSignature(body, '1', sign(body, ts))).toBe(false));
  it('rejects the wrong secret', () => expect(client.verifyWebhookSignature(body, ts, sign(body, ts, 'other'))).toBe(false));
  it('rejects missing headers or secret', () => {
    expect(client.verifyWebhookSignature(body, undefined, sign(body, ts))).toBe(false);
    delete process.env.CASHFREE_CLIENT_SECRET;
    expect(client.verifyWebhookSignature(body, ts, sign(body, ts))).toBe(false);
  });
});
