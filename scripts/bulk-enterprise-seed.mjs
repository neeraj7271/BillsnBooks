const API = 'http://localhost:4000';
const EMAIL = 'neeraj8829sini@gmail.com';
const PASS = '12345678';

const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function makeGstin(prefix14) {
  let f = 2, s = 0;
  for (let i = prefix14.length - 1; i >= 0; i--) {
    let d = f * chars.indexOf(prefix14[i]);
    f = f === 2 ? 1 : 2;
    s += Math.floor(d / 36) + (d % 36);
  }
  return prefix14 + chars[(36 - (s % 36)) % 36];
}

function isoDaysAgo(days) {
  const d = new Date('2026-12-02T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().split('T')[0];
}

function pick(arr, idx) {
  return arr[idx % arr.length];
}

async function api(path, token, tenantId, opts = {}) {
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(tenantId ? { 'x-tenant-id': tenantId } : {}),
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  if (!res.ok) throw new Error(`${opts.method || 'GET'} ${path} -> ${res.status}: ${JSON.stringify(json)}`);
  return json?.data !== undefined ? json.data : json;
}

async function runPool(tasks, concurrency = 2, label = 'tasks') {
  let done = 0;
  let failed = 0;
  const results = [];
  let idx = 0;
  async function worker() {
    while (idx < tasks.length) {
      const i = idx++;
      try {
        results[i] = await tasks[i]();
      } catch (e) {
        failed++;
        if (failed <= 5) console.error(`  [warn ${label} #${i}]:`, e.message.slice(0, 300));
      } finally {
        done++;
        if (done % 25 === 0 || done === tasks.length) {
          console.log(`  ${label}: ${done}/${tasks.length} (failed: ${failed})`);
        }
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return results.filter(Boolean);
}

async function run() {
  const login = await api('/v1/auth/login', null, null, {
    method: 'POST',
    body: JSON.stringify({ email: EMAIL, password: PASS }),
  });
  const token = login.tokens.accessToken;
  const tenantId = login.user.tenantId;

  const companies = await api('/v1/companies', token, tenantId);
  const company = companies.find((c) => c.legalName === 'P & Sons') || companies[0];
  const companyId = company.id;
  const branchId = company.branches[0].id;
  const fyId = company.financialYears[0].id;
  console.log(`Target Company: ${company.legalName} (${companyId})`);

  // 1. Seed 25+ Customers & 15+ Vendors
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

  const b2bCustomerSpecs = [
    ['Reliance Retail Ventures Ltd', '27', 'AAACR5055K', 'Mumbai'],
    ['Tata Consultancy Services Ltd', '27', 'AAACT2727Q', 'Mumbai'],
    ['Mahindra & Mahindra Ltd', '27', 'AAACM3025E', 'Pune'],
    ['Infosys Technologies Ltd', '29', 'AAACI4798L', 'Bengaluru'],
    ['Wipro Enterprise Solutions', '29', 'AAACW0387R', 'Bengaluru'],
    ['HCL Tech Systems Ltd', '07', 'AAACH1645P', 'New Delhi'],
    ['Bharti Airtel Enterprise', '07', 'AAACB2894G', 'New Delhi'],
    ['Adani Ports & Logistics', '24', 'AAACA9943B', 'Ahmedabad'],
    ['Zydus Lifesciences Ltd', '24', 'AAACZ1192K', 'Vadodara'],
    ['Ashok Leyland Commercial', '33', 'AAACA4651L', 'Chennai'],
    ['TVS Motor Components', '33', 'AAACT3381M', 'Chennai'],
    ['Hindustan Zinc Corp', '08', 'AAACH4211D', 'Jaipur'],
  ];

  const b2bCustomers = [];
  for (const [name, state, pan10, city] of b2bCustomerSpecs) {
    b2bCustomers.push(
      await ensureParty({
        name,
        partyType: 'CUSTOMER',
        registrationType: 'REGULAR',
        gstin: makeGstin(`${state}${pan10}1Z`),
        billingStateCode: state,
        billingCity: city,
        paymentTermsDays: 30,
      }),
    );
  }

  const sezCustomer = await ensureParty({
    name: 'Infosys SEZ Unit (Pune)',
    partyType: 'CUSTOMER',
    registrationType: 'SEZ_UNIT',
    gstin: makeGstin('27AAACI9988F1Z'),
    billingStateCode: '27',
    billingCity: 'Pune',
    paymentTermsDays: 30,
  });

  const overseasCustomer = await ensureParty({
    name: 'GlobalTech Singapore Pte Ltd',
    partyType: 'CUSTOMER',
    registrationType: 'OVERSEAS',
    billingStateCode: '27',
    billingCity: 'Singapore',
    paymentTermsDays: 30,
  });

  const b2cCustomers = [];
  for (const [name, state, city] of [
    ['Kiran Deshmukh (Pune Retail)', '27', 'Pune'],
    ['Sneha Kulkarni (Nagpur)', '27', 'Nagpur'],
    ['Arjun Malhotra (Delhi Retail)', '07', 'New Delhi'],
    ['Vikram Nair (Kochi Direct)', '32', 'Kochi'],
    ['Meera Joshi (Jaipur)', '08', 'Jaipur'],
  ]) {
    b2cCustomers.push(
      await ensureParty({
        name,
        partyType: 'CUSTOMER',
        registrationType: 'UNREGISTERED',
        billingStateCode: state,
        billingCity: city,
      }),
    );
  }

  const b2bVendorSpecs = [
    ['Bharat Industrial Hardware LLP', '27', 'AAACB1234F', 'Thane'],
    ['Godrej Office Systems', '27', 'AAACG2211F', 'Mumbai'],
    ['Gujarat Precision Components', '24', 'AAACG1234F', 'Ahmedabad'],
    ['Karnataka Electricals & Cables', '29', 'AAACK5521F', 'Bengaluru'],
    ['Delhi Metro Packaging Co', '07', 'AAACD7721F', 'New Delhi'],
    ['Chennai Polymer Works', '33', 'AAACC8821F', 'Chennai'],
    ['Pune Cloud Data Centers', '27', 'AAACP3321F', 'Pune'],
    ['Surat Textile Machinery', '24', 'AAACS4421F', 'Surat'],
  ];
  const b2bVendors = [];
  for (const [name, state, pan10, city] of b2bVendorSpecs) {
    b2bVendors.push(
      await ensureParty({
        name,
        partyType: 'VENDOR',
        registrationType: 'REGULAR',
        gstin: makeGstin(`${state}${pan10}1Z`),
        billingStateCode: state,
        billingCity: city,
        paymentTermsDays: 30,
      }),
    );
  }
  const rcmVendor = await ensureParty({
    name: 'SafeWay GTA Logistics',
    partyType: 'VENDOR',
    registrationType: 'UNREGISTERED',
    billingStateCode: '27',
    billingCity: 'Navi Mumbai',
  });
  console.log(`Masters: ${b2bCustomers.length + b2cCustomers.length + 2} Customers, ${b2bVendors.length + 1} Vendors ready.`);

  // 2. Seed 20 Items across all GST slabs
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

  const itemSpecs = [
    ['Enterprise ERP Annual License', 'SKU-ERP-01', 'SERVICES', '998314', 'NOS', 45000, 18],
    ['GST & Statutory Audit Retainer', 'SRV-AUD-02', 'SERVICES', '998221', 'NOS', 25000, 18],
    ['Cisco Enterprise Fiber Router', 'HW-RTR-03', 'GOODS', '851762', 'NOS', 32000, 18],
    ['Dell PowerEdge Rack Server', 'HW-SRV-04', 'GOODS', '847141', 'NOS', 125000, 18],
    ['A4 Copier Paper Box (5 Reams)', 'SUP-PPR-05', 'GOODS', '480256', 'BOX', 1200, 12],
    ['Goods Transport Agency (GTA) Freight', 'SRV-GTA-06', 'SERVICES', '996511', 'NOS', 18000, 5],
    ['Cloud Infrastructure Hosting (Monthly)', 'SRV-CLD-07', 'SERVICES', '998315', 'NOS', 15000, 18],
    ['LED Commercial Panel 40W', 'ELC-LED-08', 'GOODS', '940540', 'NOS', 2400, 18],
    ['Industrial UPS 10kVA', 'ELC-UPS-09', 'GOODS', '850440', 'NOS', 68000, 28],
    ['Ergonomic Workstation Chair', 'FUR-CHR-10', 'GOODS', '940130', 'NOS', 8500, 18],
    ['Accounting Training Workshop', 'SRV-TRN-11', 'SERVICES', '999293', 'NOS', 12000, 18],
    ['Cotton Packaging Twine (50kg)', 'PKG-TWN-12', 'GOODS', '560790', 'KGS', 4500, 5],
    ['Corrugated Shipping Cartons (100pc)', 'PKG-CTN-13', 'GOODS', '481910', 'BOX', 3600, 12],
    ['Laser Printer Toner Cartridge', 'SUP-TNR-14', 'GOODS', '844399', 'NOS', 4200, 18],
    ['Air Conditioner Split 2 Ton', 'APP-AC-15', 'GOODS', '841510', 'NOS', 52000, 28],
    ['Printed Books & Tax Manuals', 'PUB-BOK-16', 'GOODS', '490110', 'NOS', 850, 0],
  ];
  const allItems = [];
  for (const [name, itemCode, itemType, hsnSacCode, uom, unitPrice, gstRatePercent] of itemSpecs) {
    allItems.push(await ensureItem({ name, itemCode, itemType, hsnSacCode, uom, unitPrice, gstRatePercent }));
  }
  console.log(`Items: ${allItems.length} items ready.`);

  // 3. Generate ~600 Sales Invoices, ~250 Purchase Bills, ~60 Proforma/Challans, ~60 POs
  const salesTasks = [];
  const purchaseTasks = [];
  const nonPostingTasks = [];

  // Date distribution: 180 docs in Dec 1-2 2026 (daysAgo 0..1), rest across Apr-Nov 2026 (daysAgo 2..240)
  const dateFor = (i) => (i % 5 === 0 ? isoDaysAgo(i % 2) : isoDaysAgo(2 + ((i * 7) % 235)));

  // 550 Sales Tax Invoices
  for (let i = 0; i < 550; i++) {
    const dt = dateFor(i);
    const it1 = pick(allItems, i);
    const it2 = pick(allItems, i + 3);
    const qty1 = 1 + (i % 5);
    const isDraft = i % 37 === 0;
    let party = pick(b2bCustomers, i);
    let taxClassification = 'STANDARD_RATED';
    let pos = party.billingStateCode;
    let items = [
      { itemId: it1.id, description: it1.name, hsnSacCode: it1.hsnSacCode, quantity: qty1, uom: it1.uom, unitPrice: Number(it1.unitPrice), gstRatePercent: Number(it1.gstRatePercent) },
    ];
    if (i % 3 === 0) {
      items.push({ itemId: it2.id, description: it2.name, hsnSacCode: it2.hsnSacCode, quantity: 1, uom: it2.uom, unitPrice: Number(it2.unitPrice), gstRatePercent: Number(it2.gstRatePercent) });
    }

    if (i % 11 === 0) {
      // B2C Large (> ₹1,00,000 inter-state)
      party = b2cCustomers[2]; // Delhi
      pos = '07';
      items = [{ itemId: allItems[3].id, description: allItems[3].name, hsnSacCode: allItems[3].hsnSacCode, quantity: 2, uom: 'NOS', unitPrice: 125000, gstRatePercent: 18 }];
    } else if (i % 4 === 0) {
      // B2C Small
      party = pick(b2cCustomers, i);
      pos = party.billingStateCode;
    } else if (i % 29 === 0) {
      // Zero-rated SEZ / Overseas
      party = i % 58 === 0 ? overseasCustomer : sezCustomer;
      pos = party.billingStateCode;
    } else if (i % 31 === 0) {
      // Nil-rated / Exempt
      taxClassification = 'NIL_RATED';
      items = [{ itemId: allItems[15].id, description: allItems[15].name, hsnSacCode: allItems[15].hsnSacCode, quantity: 10, uom: 'NOS', unitPrice: 850, gstRatePercent: 0 }];
    }

    salesTasks.push(() =>
      api(`/v1/companies/${companyId}/invoices`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          financialYearId: fyId,
          partyId: party.id,
          invoiceDate: dt,
          dueDate: dt,
          documentType: 'TAX_INVOICE',
          taxClassification,
          placeOfSupplyStateCode: pos,
          isDraft,
          items,
        }),
      }),
    );
  }

  // 260 Purchase Bills
  for (let i = 0; i < 260; i++) {
    const dt = dateFor(i);
    const it = pick(allItems, i + 1);
    const isRcm = i % 15 === 0;
    const party = isRcm ? rcmVendor : pick(b2bVendors, i);
    const isDraft = i % 43 === 0;
    purchaseTasks.push(() =>
      api(`/v1/companies/${companyId}/invoices`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          financialYearId: fyId,
          partyId: party.id,
          invoiceDate: dt,
          dueDate: dt,
          documentType: 'PURCHASE_INVOICE',
          isRcm,
          isDraft,
          items: [
            {
              itemId: it.id,
              description: it.name,
              hsnSacCode: it.hsnSacCode,
              quantity: 1 + (i % 4),
              uom: it.uom,
              unitPrice: Math.round(Number(it.unitPrice) * 0.72),
              gstRatePercent: isRcm ? 5 : Number(it.gstRatePercent),
            },
          ],
        }),
      }),
    );
  }

  // 60 Proforma / Challans + 60 Purchase Orders
  for (let i = 0; i < 60; i++) {
    const dt = dateFor(i);
    const it = pick(allItems, i);
    nonPostingTasks.push(() =>
      api(`/v1/companies/${companyId}/invoices`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          financialYearId: fyId,
          partyId: pick(b2bCustomers, i).id,
          invoiceDate: dt,
          documentType: i % 2 === 0 ? 'PROFORMA_INVOICE' : 'DELIVERY_CHALLAN',
          items: [{ itemId: it.id, description: it.name, hsnSacCode: it.hsnSacCode, quantity: 1, uom: it.uom, unitPrice: Number(it.unitPrice), gstRatePercent: Number(it.gstRatePercent) }],
        }),
      }),
    );
    nonPostingTasks.push(() =>
      api(`/v1/companies/${companyId}/invoices`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          financialYearId: fyId,
          partyId: pick(b2bVendors, i).id,
          invoiceDate: dt,
          documentType: 'PURCHASE_ORDER',
          items: [{ itemId: it.id, description: it.name, hsnSacCode: it.hsnSacCode, quantity: 2, uom: it.uom, unitPrice: Math.round(Number(it.unitPrice) * 0.7), gstRatePercent: Number(it.gstRatePercent) }],
        }),
      }),
    );
  }

  console.log('Seeding 550 Sales Invoices...');
  const createdSales = await runPool(salesTasks, 1, 'Sales');
  console.log('Seeding 260 Purchase Bills...');
  const createdPurchases = await runPool(purchaseTasks, 1, 'Purchases');
  console.log('Seeding 120 Proforma/Challans/POs...');
  await runPool(nonPostingTasks, 1, 'Proforma/Challan/PO');

  // 4. Seed 50 Credit Notes & 40 Debit Notes against real posted invoices/bills
  const postedSales = createdSales.filter((s) => s?.status === 'ISSUED' && s?.voucherId && Number(s.subtotalAmount) > 500);
  const postedPurchases = createdPurchases.filter((p) => p?.status === 'ISSUED' && p?.voucherId && Number(p.subtotalAmount) > 500);

  const noteTasks = [];
  for (let i = 0; i < Math.min(50, postedSales.length); i++) {
    const s = postedSales[i * 3] || postedSales[i];
    if (!s) continue;
    const adjAmount = Math.max(100, Math.round(Number(s.subtotalAmount) * 0.15));
    const item = s.items?.[0];
    noteTasks.push(() =>
      api(`/v1/companies/${companyId}/notes`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          noteType: 'CREDIT_NOTE',
          originalVoucherId: s.voucherId,
          noteDate: s.invoiceDate,
          reason: i % 2 === 0 ? 'Sales Return' : 'Post Sale Discount',
          items: [{ description: item?.description || 'Return Adjustment', hsnSacCode: item?.hsnSacCode || '998314', quantity: 1, uom: item?.uom || 'NOS', unitPrice: adjAmount, gstRatePercent: Number(item?.gstRatePercent ?? 18) }],
        }),
      }),
    );
  }

  for (let i = 0; i < Math.min(40, postedPurchases.length); i++) {
    const p = postedPurchases[i * 3] || postedPurchases[i];
    if (!p) continue;
    const adjAmount = Math.max(100, Math.round(Number(p.subtotalAmount) * 0.15));
    const item = p.items?.[0];
    noteTasks.push(() =>
      api(`/v1/companies/${companyId}/notes`, token, tenantId, {
        method: 'POST',
        body: JSON.stringify({
          noteType: 'DEBIT_NOTE',
          originalVoucherId: p.voucherId,
          noteDate: p.invoiceDate,
          reason: 'Correction in Invoice',
          items: [{ description: item?.description || 'Purchase Return', hsnSacCode: item?.hsnSacCode || '851762', quantity: 1, uom: item?.uom || 'NOS', unitPrice: adjAmount, gstRatePercent: Number(item?.gstRatePercent ?? 18) }],
        }),
      }),
    );
  }
  console.log('Seeding Credit Notes & Debit Notes...');
  await runPool(noteTasks, 1, 'Notes');

  // 5. Seed Expense, Receipt & Payment vouchers across Apr-Dec 2026 for P&L, Expenses, Cash/Bank Audit, AR/AP settlement
  const ledgers = await api(`/v1/companies/${companyId}/ledgers`, token, tenantId);
  const findLedger = (re) => ledgers.find((l) => re.test(l.name));
  const bankLedger = findLedger(/bank|hdfc|icici|sbi/i);
  const cashLedger = findLedger(/^cash/i);
  const rentLedger = findLedger(/rent/i);
  const salaryLedger = findLedger(/salary|wages/i);
  const debtorLedger = findLedger(/sundry debtors/i);
  const creditorLedger = findLedger(/sundry creditors/i);

  const voucherTasks = [];
  if (bankLedger && rentLedger && salaryLedger) {
    for (let m = 0; m < 9; m++) {
      const dt = isoDaysAgo(m * 28 + 1);
      voucherTasks.push(() =>
        api(`/v1/companies/${companyId}/vouchers`, token, tenantId, {
          method: 'POST',
          body: JSON.stringify({
            branchId,
            financialYearId: fyId,
            voucherType: 'PAYMENT',
            voucherDate: dt,
            narration: `Monthly Office Rent & Utilities (${dt})`,
            entries: [
              { ledgerId: rentLedger.id, entryType: 'DEBIT', amount: '45000.0000' },
              { ledgerId: bankLedger.id, entryType: 'CREDIT', amount: '45000.0000' },
            ],
          }),
        }),
      );
      voucherTasks.push(() =>
        api(`/v1/companies/${companyId}/vouchers`, token, tenantId, {
          method: 'POST',
          body: JSON.stringify({
            branchId,
            financialYearId: fyId,
            voucherType: 'PAYMENT',
            voucherDate: dt,
            narration: `Staff Payroll Disbursement (${dt})`,
            entries: [
              { ledgerId: salaryLedger.id, entryType: 'DEBIT', amount: '185000.0000' },
              { ledgerId: bankLedger.id, entryType: 'CREDIT', amount: '185000.0000' },
            ],
          }),
        }),
      );
    }
  }

  if (bankLedger && cashLedger) {
    for (let i = 0; i < 6; i++) {
      const dt = isoDaysAgo(i * 15 + 1);
      voucherTasks.push(() =>
        api(`/v1/companies/${companyId}/vouchers`, token, tenantId, {
          method: 'POST',
          body: JSON.stringify({
            branchId,
            financialYearId: fyId,
            voucherType: 'CONTRA',
            voucherDate: dt,
            narration: `Cash withdrawal for petty office expenses`,
            entries: [
              { ledgerId: cashLedger.id, entryType: 'DEBIT', amount: '25000.0000' },
              { ledgerId: bankLedger.id, entryType: 'CREDIT', amount: '25000.0000' },
            ],
          }),
        }),
      );
    }
  }

  // Partial receipts from customers & payments to vendors
  if (bankLedger && debtorLedger) {
    for (let i = 0; i < 15; i++) {
      const dt = isoDaysAgo(i * 12);
      voucherTasks.push(() =>
        api(`/v1/companies/${companyId}/vouchers`, token, tenantId, {
          method: 'POST',
          body: JSON.stringify({
            branchId,
            financialYearId: fyId,
            voucherType: 'RECEIPT',
            voucherDate: dt,
            narration: `Customer NEFT Receipt Batch #${i + 1}`,
            entries: [
              { ledgerId: bankLedger.id, entryType: 'DEBIT', amount: '150000.0000' },
              { ledgerId: debtorLedger.id, entryType: 'CREDIT', amount: '150000.0000' },
            ],
          }),
        }),
      );
    }
  }
  if (bankLedger && creditorLedger) {
    for (let i = 0; i < 12; i++) {
      const dt = isoDaysAgo(i * 14);
      voucherTasks.push(() =>
        api(`/v1/companies/${companyId}/vouchers`, token, tenantId, {
          method: 'POST',
          body: JSON.stringify({
            branchId,
            financialYearId: fyId,
            voucherType: 'PAYMENT',
            voucherDate: dt,
            narration: `Vendor Settlement RTGS #${i + 1}`,
            entries: [
              { ledgerId: creditorLedger.id, entryType: 'DEBIT', amount: '95000.0000' },
              { ledgerId: bankLedger.id, entryType: 'CREDIT', amount: '95000.0000' },
            ],
          }),
        }),
      );
    }
  }

  console.log(`Seeding ${voucherTasks.length} Expense/Contra/Receipt/Payment Vouchers...`);
  await runPool(voucherTasks, 1, 'Vouchers');

  console.log('BULK ENTERPRISE SEED COMPLETE!');
}

run().catch((e) => {
  console.error('FAILED:', e);
  process.exit(1);
});
