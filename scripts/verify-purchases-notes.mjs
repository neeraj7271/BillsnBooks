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
  const email = `purch_qa_${Date.now()}@example.com`;
  const reg = await api('/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      firstName: 'Asha',
      lastName: 'Verma',
      email,
      password: 'Password123!',
      accountType: 'CA',
    }),
  });
  const token = reg.tokens.accessToken;
  const tenantId = reg.user.tenantId;
  const authHeaders = { Authorization: `Bearer ${token}`, 'x-tenant-id': tenantId };

  const comp = await api('/v1/companies', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      legalName: 'Verma Procurement Pvt Ltd',
      pan: 'AABCV1234F',
      stateCode: '27',
      defaultCurrency: 'INR',
    }),
  });

  const vendor = await api(`/v1/companies/${comp.id}/parties`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      name: 'Apex Steel Suppliers',
      partyType: 'VENDOR',
      registrationType: 'UNREGISTERED',
      billingStateCode: '27',
    }),
  });

  console.log('1. Created company & vendor:', comp.id, vendor.id);

  // Create Purchase Order via API (and verify non-posting)
  const branchId = comp.branches[0].id;
  const fyId = comp.financialYears[0].id;
  const po = await api(`/v1/companies/${comp.id}/invoices`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      branchId,
      financialYearId: fyId,
      partyId: vendor.id,
      invoiceDate: new Date().toISOString().split('T')[0],
      documentType: 'PURCHASE_ORDER',
      items: [{ description: 'Steel Rods 12mm', hsnSacCode: '7214', quantity: 10, uom: 'NOS', unitPrice: 1000, gstRatePercent: 18 }],
    }),
  });
  if (po.voucherId) throw new Error('PO should not post a voucher!');
  console.log('2. Purchase Order created (non-posting):', po.invoiceNumber);

  // Convert PO -> Purchase Bill
  const pb = await api(`/v1/companies/${comp.id}/invoices/${po.id}/convert-to-tax-invoice`, {
    method: 'POST',
    headers: authHeaders,
  });
  if (pb.documentType !== 'PURCHASE_INVOICE' || !pb.voucherId) {
    throw new Error(`Expected PURCHASE_INVOICE with voucherId, got ${JSON.stringify(pb)}`);
  }
  console.log('3. Converted PO -> Purchase Bill:', pb.invoiceNumber, 'voucherId:', pb.voucherId);

  // Verify voucher is PURCHASE
  const voucher = await api(`/v1/companies/${comp.id}/vouchers/${pb.voucherId}`, { headers: authHeaders });
  if (voucher.voucherType !== 'PURCHASE') {
    throw new Error(`Expected voucherType PURCHASE, got ${voucher.voucherType}`);
  }
  console.log('4. Verified GL Voucher:', voucher.voucherNumber, voucher.voucherType);

  // Verify Debit Note via UI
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
        localStorage.setItem('antigravity_user_name', 'Asha Verma');
      },
      { token, tenantId, compId: comp.id, email },
    );

    await page.goto(`${WEB}/purchases`);
    await page.waitForSelector(`text=${pb.invoiceNumber}`, { timeout: 10000 });
    console.log('5. Verified Purchase Bill visible on /purchases');

    await page.click('button:has-text("Raise Debit Note")');
    await page.waitForSelector('text=Raise Debit Note (Purchase Return)', { timeout: 5000 });
    await page.waitForSelector(`text=${pb.invoiceNumber}`, { timeout: 5000 });
    await page.locator('div[role="dialog"] button[type="submit"]').click();
    await page.waitForSelector('[data-testid="toast-success"]', { timeout: 8000 });
    console.log('6. Verified Debit Note raised via UI dialog!');

    await page.goto(`${WEB}/purchases/new`);
    await page.waitForSelector('text=New Purchase Bill', { timeout: 10000 });
    console.log('7. Verified /purchases/new renders Purchase Bill builder!');
  } finally {
    await browser.close();
  }
  console.log('ALL VERIFICATIONS PASSED!');
}

run().catch((e) => {
  console.error('FAILED:', e);
  process.exit(1);
});
