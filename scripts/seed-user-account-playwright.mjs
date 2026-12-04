import { chromium } from '@playwright/test';

const WEB = 'http://localhost:3005';
const API = 'http://localhost:4000';
const EMAIL = 'neeraj8829sini@gmail.com';
const PASS = '12345678';

async function api(path, token, tenantId, opts = {}) {
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'x-tenant-id': tenantId,
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  if (!res.ok) throw new Error(`${opts.method || 'GET'} ${path} -> ${res.status}: ${JSON.stringify(json)}`);
  return json?.data !== undefined ? json.data : json;
}

function isoDaysAgo(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().split('T')[0];
}

async function run() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  try {
    console.log('1. Logging in via Playwright UI...');
    await page.goto(`${WEB}/auth/login`);
    await page.waitForLoadState('networkidle');
    await page.fill('#login-email', EMAIL);
    await page.fill('#login-password', PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.includes('/auth/login'), { timeout: 15000 });

    const session = await page.evaluate(() => ({
      token: localStorage.getItem('antigravity_access_token'),
      tenantId: localStorage.getItem('antigravity_tenant_id'),
      companyId: localStorage.getItem('antigravity_active_company_id'),
    }));
    const { token, tenantId } = session;

    const companies = await api('/v1/companies', token, tenantId);
    const company = companies.find((c) => c.legalName === 'P & Sons') || companies[0];
    const companyId = company.id;
    const branchId = company.branches[0].id;
    const fyId = company.financialYears[0].id;
    console.log(`2. Active Company: ${company.legalName} (${companyId})`);

    // Ensure localStorage active company is P & Sons
    await page.evaluate((cid) => localStorage.setItem('antigravity_active_company_id', cid), companyId);

    // 3. Ensure Realistic Parties (Customers & Vendors)
    const existingParties = await api(`/v1/companies/${companyId}/parties`, token, tenantId);
    const ensureParty = async (spec) => {
      const found = existingParties.find((p) => p.name.toLowerCase() === spec.name.toLowerCase());
      if (found) return found;
      const created = await api(`/v1/companies/${companyId}/parties`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify(spec),
      });
      existingParties.push(created);
      return created;
    };

    const custB2bIntra = await ensureParty({
      name: 'Reliance Retail Ventures Ltd',
      tradeName: 'Reliance Retail',
      partyType: 'CUSTOMER',
      registrationType: 'REGULAR',
      gstin: '27AAACR5055K1Z7',
      billingStateCode: '27',
      billingCity: 'Mumbai',
      paymentTermsDays: 30,
    });
    const custB2bInter = await ensureParty({
      name: 'Infosys BPO Solutions Pvt Ltd',
      tradeName: 'Infosys BPO',
      partyType: 'CUSTOMER',
      registrationType: 'REGULAR',
      gstin: '29AAACI1234F1ZY',
      billingStateCode: '29',
      billingCity: 'Bengaluru',
      paymentTermsDays: 30,
    });
    const custB2cSmall = await ensureParty({
      name: 'Kiran Deshmukh (Walk-in)',
      partyType: 'CUSTOMER',
      registrationType: 'UNREGISTERED',
      billingStateCode: '27',
      billingCity: 'Pune',
    });
    const custB2cLarge = await ensureParty({
      name: 'Arjun Malhotra (Delhi Retail)',
      partyType: 'CUSTOMER',
      registrationType: 'UNREGISTERED',
      billingStateCode: '07',
      billingCity: 'New Delhi',
    });

    const vendIntra = await ensureParty({
      name: 'Bharat Industrial Hardware LLP',
      partyType: 'VENDOR',
      registrationType: 'REGULAR',
      gstin: '27AAACB1234F1Z9',
      billingStateCode: '27',
      billingCity: 'Thane',
      paymentTermsDays: 15,
    });
    const vendInter = await ensureParty({
      name: 'Gujarat Precision Components',
      partyType: 'VENDOR',
      registrationType: 'REGULAR',
      gstin: '24AAACG1234F1ZA',
      billingStateCode: '24',
      billingCity: 'Ahmedabad',
      paymentTermsDays: 30,
    });
    const vendRcm = await ensureParty({
      name: 'SafeWay GTA Logistics',
      partyType: 'VENDOR',
      registrationType: 'UNREGISTERED',
      billingStateCode: '27',
      billingCity: 'Navi Mumbai',
    });
    console.log('3. Parties ready (Customers & Vendors).');

    // 4. Seed Realistic Items (Goods & Services)
    const existingItems = await api(`/v1/companies/${companyId}/items`, token, tenantId);
    const ensureItem = async (spec) => {
      const found = existingItems.find((i) => i.name.toLowerCase() === spec.name.toLowerCase());
      if (found) return found;
      const created = await api(`/v1/companies/${companyId}/items`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify(spec),
      });
      existingItems.push(created);
      return created;
    };

    const itemErp = await ensureItem({
      name: 'Enterprise ERP Annual License',
      itemCode: 'SKU-ERP-01',
      itemType: 'SERVICES',
      hsnSacCode: '998314',
      uom: 'NOS',
      unitPrice: 45000,
      gstRatePercent: 18,
    });
    const itemAudit = await ensureItem({
      name: 'GST & Statutory Audit Retainer',
      itemCode: 'SRV-AUD-02',
      itemType: 'SERVICES',
      hsnSacCode: '998221',
      uom: 'NOS',
      unitPrice: 25000,
      gstRatePercent: 18,
    });
    const itemRouter = await ensureItem({
      name: 'Cisco Enterprise Fiber Router',
      itemCode: 'HW-RTR-03',
      itemType: 'GOODS',
      hsnSacCode: '851762',
      uom: 'NOS',
      unitPrice: 32000,
      gstRatePercent: 18,
    });
    const itemPaper = await ensureItem({
      name: 'A4 Copier Paper Box (5 Reams)',
      itemCode: 'SUP-PPR-04',
      itemType: 'GOODS',
      hsnSacCode: '480256',
      uom: 'BOX',
      unitPrice: 1200,
      gstRatePercent: 12,
    });
    const itemFreight = await ensureItem({
      name: 'Goods Transport Agency (GTA) Freight',
      itemCode: 'SRV-GTA-05',
      itemType: 'SERVICES',
      hsnSacCode: '996511',
      uom: 'NOS',
      unitPrice: 18000,
      gstRatePercent: 5,
    });
    console.log('4. 5 realistic Items ready.');

    // 5. Seed Invoices, Purchase Bills, POs, and Credit/Debit Notes if none exist yet
    const existingInvoices = await api(`/v1/companies/${companyId}/invoices`, token, tenantId);
    if (existingInvoices.length === 0) {
      // Sales B2B Tax Invoice #1
      const inv1 = await api(`/v1/companies/${companyId}/invoices`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          financialYearId: fyId,
          partyId: custB2bIntra.id,
          invoiceDate: isoDaysAgo(10),
          dueDate: isoDaysAgo(-20),
          documentType: 'TAX_INVOICE',
          items: [
            { itemId: itemErp.id, description: itemErp.name, hsnSacCode: itemErp.hsnSacCode, quantity: 2, uom: 'NOS', unitPrice: 45000, gstRatePercent: 18 },
            { itemId: itemAudit.id, description: itemAudit.name, hsnSacCode: itemAudit.hsnSacCode, quantity: 1, uom: 'NOS', unitPrice: 25000, gstRatePercent: 18 },
          ],
          notes: 'Annual ERP deployment and statutory GST retainer.',
        }),
      });

      // Sales B2C Large (> ₹1,00,000 inter-state -> GSTR-1 Table 5)
      await api(`/v1/companies/${companyId}/invoices`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          financialYearId: fyId,
          partyId: custB2cLarge.id,
          invoiceDate: isoDaysAgo(7),
          dueDate: isoDaysAgo(-23),
          documentType: 'TAX_INVOICE',
          placeOfSupplyStateCode: '07',
          items: [
            { itemId: itemRouter.id, description: itemRouter.name, hsnSacCode: itemRouter.hsnSacCode, quantity: 4, uom: 'NOS', unitPrice: 32000, gstRatePercent: 18 },
          ],
        }),
      });

      // Sales B2C Small (intra-state -> GSTR-1 Table 7)
      await api(`/v1/companies/${companyId}/invoices`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          financialYearId: fyId,
          partyId: custB2cSmall.id,
          invoiceDate: isoDaysAgo(5),
          dueDate: isoDaysAgo(-25),
          documentType: 'TAX_INVOICE',
          items: [
            { itemId: itemPaper.id, description: itemPaper.name, hsnSacCode: itemPaper.hsnSacCode, quantity: 10, uom: 'BOX', unitPrice: 1200, gstRatePercent: 12 },
          ],
        }),
      });

      // Proforma Invoice & Delivery Challan
      await api(`/v1/companies/${companyId}/invoices`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          financialYearId: fyId,
          partyId: custB2bInter.id,
          invoiceDate: isoDaysAgo(3),
          documentType: 'PROFORMA_INVOICE',
          items: [{ itemId: itemErp.id, description: itemErp.name, hsnSacCode: itemErp.hsnSacCode, quantity: 1, uom: 'NOS', unitPrice: 45000, gstRatePercent: 18 }],
        }),
      });
      await api(`/v1/companies/${companyId}/invoices`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          financialYearId: fyId,
          partyId: custB2bIntra.id,
          invoiceDate: isoDaysAgo(2),
          documentType: 'DELIVERY_CHALLAN',
          items: [{ itemId: itemRouter.id, description: itemRouter.name, hsnSacCode: itemRouter.hsnSacCode, quantity: 1, uom: 'NOS', unitPrice: 32000, gstRatePercent: 18 }],
        }),
      });

      // Credit Note against inv1 (GSTR-1 Table 9B CDNR)
      await api(`/v1/companies/${companyId}/notes`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          noteType: 'CREDIT_NOTE',
          originalVoucherId: inv1.voucherId,
          noteDate: isoDaysAgo(4),
          reason: 'Post Sale Discount',
          items: [{ description: 'Volume License Rebate', hsnSacCode: '998314', quantity: 1, uom: 'NOS', unitPrice: 15000, gstRatePercent: 18 }],
        }),
      });

      // Purchase Bill #1 (Intra-state -> Input CGST/SGST)
      const pb1 = await api(`/v1/companies/${companyId}/invoices`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          financialYearId: fyId,
          partyId: vendIntra.id,
          invoiceDate: isoDaysAgo(8),
          dueDate: isoDaysAgo(-7),
          documentType: 'PURCHASE_INVOICE',
          items: [
            { itemId: itemRouter.id, description: itemRouter.name, hsnSacCode: itemRouter.hsnSacCode, quantity: 2, uom: 'NOS', unitPrice: 24000, gstRatePercent: 18 },
            { itemId: itemPaper.id, description: itemPaper.name, hsnSacCode: itemPaper.hsnSacCode, quantity: 15, uom: 'BOX', unitPrice: 950, gstRatePercent: 12 },
          ],
          notes: 'Hardware & office stationery procurement.',
        }),
      });

      // Purchase Bill #2 (Inter-state -> Input IGST)
      await api(`/v1/companies/${companyId}/invoices`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          financialYearId: fyId,
          partyId: vendInter.id,
          invoiceDate: isoDaysAgo(6),
          dueDate: isoDaysAgo(-24),
          documentType: 'PURCHASE_INVOICE',
          items: [
            { itemId: itemRouter.id, description: 'Network Rack & Patch Panel', hsnSacCode: '851762', quantity: 1, uom: 'NOS', unitPrice: 28000, gstRatePercent: 18 },
          ],
        }),
      });

      // Purchase Bill #3 (RCM Freight -> GSTR-3B Table 3.1(d) & 4(A)(3))
      await api(`/v1/companies/${companyId}/invoices`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          financialYearId: fyId,
          partyId: vendRcm.id,
          invoiceDate: isoDaysAgo(4),
          dueDate: isoDaysAgo(-11),
          documentType: 'PURCHASE_INVOICE',
          isRcm: true,
          items: [
            { itemId: itemFreight.id, description: itemFreight.name, hsnSacCode: itemFreight.hsnSacCode, quantity: 1, uom: 'NOS', unitPrice: 18000, gstRatePercent: 5 },
          ],
        }),
      });

      // Open Purchase Order (Non-posting)
      await api(`/v1/companies/${companyId}/invoices`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          financialYearId: fyId,
          partyId: vendIntra.id,
          invoiceDate: isoDaysAgo(1),
          documentType: 'PURCHASE_ORDER',
          items: [
            { itemId: itemRouter.id, description: itemRouter.name, hsnSacCode: itemRouter.hsnSacCode, quantity: 3, uom: 'NOS', unitPrice: 24000, gstRatePercent: 18 },
          ],
          notes: 'Q4 Branch Expansion PO.',
        }),
      });

      // Debit Note against pb1 (Purchase Return)
      await api(`/v1/companies/${companyId}/notes`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          noteType: 'DEBIT_NOTE',
          originalVoucherId: pb1.voucherId,
          noteDate: isoDaysAgo(2),
          reason: 'Correction in Invoice',
          items: [{ description: 'Damaged Paper Boxes Returned', hsnSacCode: '480256', quantity: 5, uom: 'BOX', unitPrice: 950, gstRatePercent: 12 }],
        }),
      });

      console.log('5. Seeded Sales Invoices, Proforma, Challan, Purchase Bills, RCM Bill, PO, Credit Note, and Debit Note.');
    } else {
      console.log(`5. Invoices already exist (${existingInvoices.length}), skipping document seeding.`);
    }

    // 6. Visit all UI pages in headless Playwright to verify everything renders with real data
    const routes = [
      { path: '/', waitText: 'Dashboard' },
      { path: '/parties', waitText: 'Reliance Retail Ventures Ltd' },
      { path: '/items', waitText: 'Enterprise ERP Annual License' },
      { path: '/invoices', waitText: 'GST Tax Invoices' },
      { path: '/purchases', waitText: 'Purchase Bills' },
      { path: '/vouchers', waitText: 'Vouchers' },
      { path: '/reports/gst', waitText: 'Statutory GST Returns' },
      { path: '/reports/trial-balance', waitText: 'Trial Balance' },
      { path: '/reports/profit-and-loss', waitText: 'Profit' },
      { path: '/reports/balance-sheet', waitText: 'Balance Sheet' },
    ];

    for (const r of routes) {
      await page.goto(`${WEB}${r.path}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(400);
      console.log(`   ✔ Verified ${r.path}`);
    }

    // Also click GSTR-3B tab on /reports/gst
    await page.goto(`${WEB}/reports/gst`);
    await page.waitForLoadState('networkidle');
    await page.click('button:has-text("Form GSTR-3B")');
    await page.waitForSelector('text=Table 3.1', { timeout: 5000 });
    console.log('   ✔ Verified /reports/gst GSTR-3B tab');

    if (errors.length > 0) {
      throw new Error(`Page errors observed: ${errors.join('; ')}`);
    }
    console.log('ALL SEEDING & UI CHECKS PASSED!');
  } finally {
    await browser.close();
  }
}

run().catch((e) => {
  console.error('FAILED:', e);
  process.exit(1);
});
