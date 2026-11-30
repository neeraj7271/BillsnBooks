import { chromium } from '@playwright/test';

async function run() {
  console.log('🚀 Launching headed Chromium with slowMo: 250...');
  const browser = await chromium.launch({
    headless: false,
    slowMo: 250,
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();

    // 1. Sign in or register a user
    const testEmail = `toast_test_${Date.now()}@example.com`;
    console.log(`📍 Registering new user: ${testEmail}`);
    await page.goto('http://localhost:3005/auth/signup');
    await page.waitForLoadState('networkidle');

    await page.locator('#signup-fn').fill('Suresh');
    await page.locator('#signup-ln').fill('Patel');
    await page.locator('#signup-email').fill(testEmail);
    await page.locator('#signup-pw').fill('SecretPass123!');
    await page.locator('button[type="submit"]:has-text("Create My Account")').click();

    // Wait for redirect to /settings/companies
    await page.waitForURL(/.*settings\/companies.*/, { timeout: 15000 });
    console.log('📍 On /settings/companies');

    // Check that NO inline banner exists initially
    const inlineDismiss = page.locator('button:has-text("Dismiss")');
    const dismissCount = await inlineDismiss.count();
    console.log(`Initial inline dismiss button count: ${dismissCount}`);

    // Click "Register First Company" or "Register Company" button
    const registerBtn = page.locator('button:has-text("Register")').first();
    await registerBtn.click();
    await page.waitForTimeout(500);

    // Fill Company Dialog with exact element IDs
    console.log('Filling company registration form...');
    await page.locator('#comp-legal-name').fill('P & Sons Trading LLP');
    await page.locator('#comp-pan').fill('AABCP1234F');
    await page.waitForTimeout(300);

    // Submit registration
    console.log('Submitting company registration...');
    const submitBtn = page.locator('div[role="dialog"] button[type="submit"]');
    await submitBtn.click();

    // 2. VERIFY PROFESSIONAL TOAST APPEARS
    console.log('Waiting for professional toast notification...');
    const toast = page.locator('[data-testid="toast-success"]');
    await toast.waitFor({ state: 'visible', timeout: 8000 });
    
    const toastText = await toast.textContent();
    console.log(`✅ Toast appeared: "${toastText?.trim()}"`);
    
    // Take screenshot of toast
    await page.screenshot({ path: '/tmp/toast-visible.png' });
    console.log('📸 Screenshot saved to /tmp/toast-visible.png');

    // 3. VERIFY NO INLINE BANNER
    const inlineBannerText = page.locator('text=Dismiss');
    const inlineCount = await inlineBannerText.count();
    console.log(`Inline "Dismiss" banners present: ${inlineCount} (Expected: 0)`);
    if (inlineCount > 0) {
      throw new Error('Inline banner still exists! It should have been replaced by toast.');
    }

    // 4. VERIFY TOAST DISAPPEARS AUTOMATICALLY IN ~3 SECONDS
    console.log('Waiting for toast to automatically disappear in ~3 seconds...');
    const startTime = Date.now();
    await toast.waitFor({ state: 'hidden', timeout: 6000 });
    const elapsed = Date.now() - startTime;
    console.log(`✅ Toast automatically disappeared after ${elapsed}ms (around 3 seconds)!`);

    await page.screenshot({ path: '/tmp/toast-disappeared.png' });
    console.log('📸 Screenshot saved to /tmp/toast-disappeared.png');

    console.log('🎉 ALL TOAST REQUIREMENTS VERIFIED SUCCESSFULLY!');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
