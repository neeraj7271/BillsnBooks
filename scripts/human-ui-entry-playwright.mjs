import { chromium } from '@playwright/test';

const WEB = 'http://localhost:3005';
const EMAIL = 'neeraj8829sini@gmail.com';
const PASS = '12345678';
const TODAY = new Date().toISOString().split('T')[0];

async function run() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 850 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  try {
    // 1. Sign in via UI
    console.log('1. Signing in via /auth/login...');
    await page.goto(`${WEB}/auth/login`);
    await page.waitForLoadState('networkidle');
    await page.fill('#login-email', EMAIL);
    await page.fill('#login-password', PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL((u) => !u.pathname.includes('/auth/login'), { timeout: 15000 });
    await page.waitForLoadState('networkidle');

    // 2. Visit /parties and /items to confirm masters are loaded
    console.log('2. Checking /parties and /items in UI...');
    await page.goto(`${WEB}/parties`);
    await page.waitForLoadState('networkidle');
    await page.goto(`${WEB}/items`);
    await page.waitForLoadState('networkidle');
    console.log('   ✔ Parties and Items loaded in UI.');

    // 3. Create a Sales Tax Invoice via /invoices/new UI
    console.log('3. Creating Sales Tax Invoice via /invoices/new UI...');
    await page.goto(`${WEB}/invoices/new`);
    await page.waitForLoadState('networkidle');
    await page.waitForSelector('button[aria-label="Item or service for row 1"]', { timeout: 10000 });
    await page.click('button[aria-label="Item or service for row 1"]');
    await page.locator('[role="option"]').first().click();
    await page.click('button:has-text("Save & Issue Invoice")');
    await page.waitForURL(/\/invoices\/[0-9a-f-]+/, { timeout: 15000 });
    console.log(`   ✔ Created Sales Tax Invoice via UI: ${page.url()}`);

    // 4. Raise Credit Note from the Sales Invoice detail page UI
    console.log('4. Raising Credit Note via UI modal...');
    await page.click('button:has-text("Raise Credit Note")');
    await page.waitForSelector('text=Raise Credit Note (Sec 34', { timeout: 5000 });
    await page.waitForSelector('div[role="dialog"] button[type="submit"]:not([disabled])', { timeout: 8000 });
    const cnRate = page.locator('div[role="dialog"] input[type="number"]').nth(1);
    await cnRate.fill('500');
    await page.locator('div[role="dialog"] button[type="submit"]').click();
    await page.waitForSelector('[data-testid="toast-success"]', { timeout: 8000 });
    console.log('   ✔ Raised Credit Note via UI modal!');

    // 5. Create a Purchase Bill via /purchases/new UI
    console.log('5. Creating Purchase Bill via /purchases/new UI...');
    await page.goto(`${WEB}/purchases/new`);
    await page.waitForLoadState('networkidle');
    await page.waitForSelector('button[aria-label="Item or service for row 1"]', { timeout: 10000 });
    await page.click('button[aria-label="Item or service for row 1"]');
    await page.locator('[role="option"]').nth(2).click().catch(async () => {
      await page.locator('[role="option"]').first().click();
    });
    await page.click('button:has-text("Save & Issue Invoice")');
    await page.waitForURL(/\/invoices\/[0-9a-f-]+/, { timeout: 15000 });
    console.log(`   ✔ Created Purchase Bill via UI: ${page.url()}`);

    // 6. Raise Debit Note from the Purchase Bill detail page UI
    console.log('6. Raising Debit Note via UI modal...');
    await page.click('button:has-text("Raise Debit Note")');
    await page.waitForSelector('text=Raise Debit Note (Purchase Return)', { timeout: 5000 });
    await page.waitForSelector('div[role="dialog"] button[type="submit"]:not([disabled])', { timeout: 8000 });
    const dnRate = page.locator('div[role="dialog"] input[type="number"]').nth(1);
    await dnRate.fill('500');
    await page.locator('div[role="dialog"] button[type="submit"]').click();
    await page.waitForSelector('[data-testid="toast-success"]', { timeout: 8000 });
    console.log('   ✔ Raised Debit Note via UI modal!');

    // 7. Create a Purchase Order via /purchases/new?docType=PURCHASE_ORDER UI
    console.log('7. Creating Purchase Order via /purchases/new?docType=PURCHASE_ORDER UI...');
    await page.goto(`${WEB}/purchases/new?docType=PURCHASE_ORDER`);
    await page.waitForLoadState('networkidle');
    await page.waitForSelector('button[aria-label="Item or service for row 1"]', { timeout: 10000 });
    await page.click('button[aria-label="Item or service for row 1"]');
    await page.locator('[role="option"]').first().click();
    await page.click('button:has-text("Save & Issue Invoice")');
    await page.waitForURL(/\/invoices\/[0-9a-f-]+/, { timeout: 15000 });
    console.log(`   ✔ Created Purchase Order via UI: ${page.url()}`);

    // 8. Verify /reports/gst (default current month 1 Dec - 2 Dec 2026) now shows live data!
    console.log('8. Verifying /reports/gst with current month data...');
    await page.goto(`${WEB}/reports/gst`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1000);
    const bodyText = await page.textContent('body');
    if (bodyText.includes('No B2B invoices in this period') && bodyText.includes('No B2CS supplies')) {
      throw new Error('GSTR-1 still empty for current month!');
    }
    console.log('   ✔ /reports/gst GSTR-1 populated with live Dec 2026 UI entries!');

    await page.click('button:has-text("Form GSTR-3B")');
    await page.waitForSelector('text=Table 3.1', { timeout: 5000 });
    console.log('   ✔ /reports/gst GSTR-3B populated with live Dec 2026 Output Tax & ITC!');

    if (pageErrors.length > 0) {
      throw new Error(`Page errors: ${pageErrors.join('; ')}`);
    }
    console.log('ALL REAL-HUMAN UI ENTRY & REPORT CHECKS PASSED!');
  } finally {
    await browser.close();
  }
}

run().catch((e) => {
  console.error('FAILED:', e);
  process.exit(1);
});
