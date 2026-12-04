import { chromium } from '@playwright/test';

const API = 'http://localhost:4000';
const WEB = 'http://localhost:3005';

async function api(path, opts = {}) {
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  if (!res.ok) throw new Error(`${opts.method || 'GET'} ${path} -> ${res.status}: ${JSON.stringify(json)}`);
  return json?.data !== undefined ? json.data : json;
}

async function run() {
  const email = `gst_qa_${Date.now()}@example.com`;
  const reg = await api('/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({ firstName: 'Rohan', lastName: 'Shah', email, password: 'Password123!', accountType: 'CA' }),
  });
  const token = reg.tokens.accessToken;
  const tenantId = reg.user.tenantId;
  const auth = { Authorization: `Bearer ${token}`, 'x-tenant-id': tenantId };

  const comp = await api('/v1/companies', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ legalName: 'Shah GST Traders', pan: 'AABCS1234F', stateCode: '27', defaultCurrency: 'INR' }),
  });
  const branchId = comp.branches[0].id;
  const fyId = comp.financialYears[0].id;
  const today = new Date().toISOString().split('T')[0];

  const cust = await api(`/v1/companies/${comp.id}/parties`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'B2C Walkin Buyer', partyType: 'CUSTOMER', registrationType: 'UNREGISTERED', billingStateCode: '27' }),
  });
  const vend = await api(`/v1/companies/${comp.id}/parties`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Wholesale Vendor', partyType: 'VENDOR', registrationType: 'UNREGISTERED', billingStateCode: '27' }),
  });

  // 1. Sales Invoice: Qty 10 @ 1000 + 18% GST = 10,000 taxable + 1,800 tax = 11,800
  const inv = await api(`/v1/companies/${comp.id}/invoices`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      branchId,
      financialYearId: fyId,
      partyId: cust.id,
      invoiceDate: today,
      documentType: 'TAX_INVOICE',
      items: [{ description: 'Accounting Software License', hsnSacCode: '998314', quantity: 10, uom: 'NOS', unitPrice: 1000, gstRatePercent: 18 }],
    }),
  });

  // 2. Credit Note: Qty 2 @ 1000 + 18% GST = 2,000 taxable + 360 tax = 2,360
  await api(`/v1/companies/${comp.id}/notes`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      noteType: 'CREDIT_NOTE',
      originalVoucherId: inv.voucherId,
      noteDate: today,
      reason: 'Sales Return',
      items: [{ description: 'Returned 2 Licenses', hsnSacCode: '998314', quantity: 2, uom: 'NOS', unitPrice: 1000, gstRatePercent: 18 }],
    }),
  });

  // 3. Purchase Bill: 5,000 taxable + 900 GST = 5,900
  const pb = await api(`/v1/companies/${comp.id}/invoices`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      branchId,
      financialYearId: fyId,
      partyId: vend.id,
      invoiceDate: today,
      documentType: 'PURCHASE_INVOICE',
      items: [{ description: 'Server Hosting', hsnSacCode: '998315', quantity: 1, uom: 'NOS', unitPrice: 5000, gstRatePercent: 18 }],
    }),
  });

  // 4. Debit Note: 1,000 taxable + 180 GST = 1,180
  await api(`/v1/companies/${comp.id}/notes`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      noteType: 'DEBIT_NOTE',
      originalVoucherId: pb.voucherId,
      noteDate: today,
      reason: 'Correction in Invoice',
      items: [{ description: 'Hosting Credit Adjustment', hsnSacCode: '998315', quantity: 1, uom: 'NOS', unitPrice: 1000, gstRatePercent: 18 }],
    }),
  });

  // Check Item-Wise Sales Report (10,000 - 2,000 = 8,000 taxable!)
  const itemSales = await api(`/v1/companies/${comp.id}/reports/item-sales?fromDate=${today}&toDate=${today}`, { headers: auth });
  if (Math.abs(itemSales.totalTaxable - 8000) > 0.01) {
    throw new Error(`Expected Item-Wise Sales net taxable 8000, got ${itemSales.totalTaxable}`);
  }
  console.log('1. Item-Wise Sales Report net of Credit Note verified:', itemSales.totalTaxable);

  // Check GSTR-1 (net outward taxable = 8000, net tax = 1440)
  const gstr1 = await api(`/v1/companies/${comp.id}/reports/gst/gstr1?fromDate=${today}&toDate=${today}`, { headers: auth });
  if (Math.abs(gstr1.summary.netOutward.taxableValue - 8000) > 0.01) {
    throw new Error(`Expected GSTR-1 net taxable 8000, got ${gstr1.summary.netOutward.taxableValue}`);
  }
  console.log('2. GSTR-1 verified: netOutward taxable =', gstr1.summary.netOutward.taxableValue, 'tax =', gstr1.summary.netOutward.totalTax);

  // Check GSTR-3B (Output tax = 1440, Eligible ITC = 900 - 180 = 720, Net Payable = 720)
  const gstr3b = await api(`/v1/companies/${comp.id}/reports/gst/gstr3b?fromDate=${today}&toDate=${today}`, { headers: auth });
  if (Math.abs(gstr3b.netPayable.outputTax.totalTax - 1440) > 0.01) {
    throw new Error(`Expected GSTR-3B outputTax 1440, got ${gstr3b.netPayable.outputTax.totalTax}`);
  }
  if (Math.abs(gstr3b.table4.netItc.totalTax - 720) > 0.01) {
    throw new Error(`Expected GSTR-3B netItc 720, got ${gstr3b.table4.netItc.totalTax}`);
  }
  console.log('3. GSTR-3B verified: outputTax =', gstr3b.netPayable.outputTax.totalTax, 'netItc =', gstr3b.table4.netItc.totalTax, 'netPayable =', gstr3b.netPayable.netPayableAfterItc.totalTax);

  // Check /reports/gst UI in Playwright
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${WEB}/auth/login`);
    await page.evaluate(
      ({ token, tenantId, compId, email }) => {
        localStorage.setItem('antigravity_access_token', token);
        localStorage.setItem('antigravity_tenant_id', tenantId);
        localStorage.setItem('antigravity_active_company_id', compId);
        localStorage.setItem('antigravity_user_email', email);
        localStorage.setItem('antigravity_user_name', 'Rohan Shah');
      },
      { token, tenantId, compId: comp.id, email },
    );

    await page.goto(`${WEB}/reports/gst`);
    await page.waitForSelector('text=Statutory GST Returns', { timeout: 10000 });
    await page.waitForSelector('text=Table 7 — B2C (Small) Consolidated', { timeout: 10000 });
    await page.click('button:has-text("Form GSTR-3B")');
    await page.waitForSelector('text=Table 3.1 — Outward Supplies', { timeout: 5000 });
    await page.waitForSelector('text=Table 4 — Eligible Input Tax Credit', { timeout: 5000 });
    console.log('4. /reports/gst UI (GSTR-1 & GSTR-3B tabs) verified!');
  } finally {
    await browser.close();
  }
  console.log('ALL GST & REPORT VERIFICATIONS PASSED!');
}

run().catch((e) => {
  console.error('FAILED:', e);
  process.exit(1);
});
