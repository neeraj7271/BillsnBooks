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

    // 1. Check Login Page
    console.log('📍 Navigating to http://localhost:3005/auth/login');
    await page.goto('http://localhost:3005/auth/login');
    await page.waitForLoadState('networkidle');

    // Verify Title / Branding
    const heading = await page.textContent('h1');
    console.log(`Heading text: "${heading}"`);
    if (!heading?.includes('BillsNBooks')) {
      throw new Error(`Expected heading to include "BillsNBooks", got: "${heading}"`);
    }

    // Check Password Eye Toggle on Login Page
    const pwInput = page.locator('#login-password');
    await pwInput.fill('SecretPassword123');
    let inputType = await pwInput.getAttribute('type');
    console.log(`Initial password type: ${inputType}`);
    if (inputType !== 'password') {
      throw new Error(`Expected input type "password", got "${inputType}"`);
    }

    const eyeButton = page.locator('button[aria-label="Show password"]');
    console.log('Clicking eye toggle button...');
    await eyeButton.click();
    await page.waitForTimeout(500);

    inputType = await pwInput.getAttribute('type');
    console.log(`Password type after click: ${inputType}`);
    if (inputType !== 'text') {
      throw new Error(`Expected input type "text" after click, got "${inputType}"`);
    }

    const eyeOffButton = page.locator('button[aria-label="Hide password"]');
    console.log('Clicking eye toggle button again to hide...');
    await eyeOffButton.click();
    await page.waitForTimeout(500);

    inputType = await pwInput.getAttribute('type');
    console.log(`Password type after 2nd click: ${inputType}`);
    if (inputType !== 'password') {
      throw new Error(`Expected input type "password" after 2nd click, got "${inputType}"`);
    }

    // Take screenshot of Login page with eye button working
    await page.screenshot({ path: '/tmp/login-eye-verified.png' });
    console.log('📸 Login page verified & screenshot saved to /tmp/login-eye-verified.png');

    // 2. Check Signup Page
    console.log('📍 Navigating to http://localhost:3005/auth/signup');
    await page.goto('http://localhost:3005/auth/signup');
    await page.waitForLoadState('networkidle');

    const signupHeading = await page.textContent('h1');
    console.log(`Signup Heading: "${signupHeading}"`);
    if (!signupHeading?.includes('BillsNBooks')) {
      throw new Error(`Expected signup heading to include "BillsNBooks", got: "${signupHeading}"`);
    }

    // Check Eye Toggle on Signup Page
    const signupPwInput = page.locator('#signup-pw');
    await signupPwInput.fill('MySecurePassword999!');
    inputType = await signupPwInput.getAttribute('type');
    if (inputType !== 'password') throw new Error(`Expected "password", got "${inputType}"`);

    const signupEyeBtn = page.locator('button[aria-label="Show password"]');
    await signupEyeBtn.click();
    await page.waitForTimeout(500);
    inputType = await signupPwInput.getAttribute('type');
    console.log(`Signup password type after click: ${inputType}`);
    if (inputType !== 'text') throw new Error(`Expected "text", got "${inputType}"`);

    await page.locator('button[aria-label="Hide password"]').click();
    await page.waitForTimeout(500);
    inputType = await signupPwInput.getAttribute('type');
    if (inputType !== 'password') throw new Error(`Expected "password", got "${inputType}"`);

    // 3. Test BUG-2: Test Signup with "Business Owner" profile role
    console.log('🧪 Testing BUG-2: Signup with "Business Owner" profile role...');
    // Click "Business Owner"
    const businessBtn = page.locator('button:has-text("Business Owner")');
    await businessBtn.click();
    await page.waitForTimeout(300);

    const testEmail = `business_${Date.now()}@example.com`;
    await page.locator('#signup-fn').fill('Vikram');
    await page.locator('#signup-ln').fill('Mehta');
    await page.locator('#signup-email').fill(testEmail);
    await signupPwInput.fill('SecurePass123!');

    await page.screenshot({ path: '/tmp/signup-form-filled.png' });

    console.log('Submitting signup form...');
    const submitBtn = page.locator('button[type="submit"]:has-text("Create My Account")');
    await submitBtn.click();

    // Wait for redirect to /settings/companies or dashboard
    await page.waitForURL(/.*(settings\/companies|dashboard|banking).*/, { timeout: 15000 });
    console.log(`Current URL after signup: ${page.url()}`);

    // Take screenshot of authenticated session
    await page.screenshot({ path: '/tmp/after-signup.png' });
    console.log('📸 Session screenshot saved to /tmp/after-signup.png');

    // 4. Test BUG-2 verification with "Firm Staff" profile role via API/UI
    console.log('🧪 Testing BUG-2: Signup with "Firm Staff" role...');
    await page.goto('http://localhost:3005/auth/signup');
    await page.waitForLoadState('networkidle');

    const staffBtn = page.locator('button:has-text("Firm Staff")');
    await staffBtn.click();
    await page.waitForTimeout(300);

    const staffEmail = `staff_${Date.now()}@example.com`;
    await page.locator('#signup-fn').fill('Priya');
    await page.locator('#signup-ln').fill('Sharma');
    await page.locator('#signup-email').fill(staffEmail);
    await page.locator('#signup-pw').fill('SecurePass123!');

    await page.locator('button[type="submit"]:has-text("Create My Account")').click();
    await page.waitForURL(/.*(settings\/companies|dashboard|banking).*/, { timeout: 15000 });
    console.log(`Current URL after staff signup: ${page.url()}`);

    console.log('✅ ALL TESTS PASSED: Eye toggle working, branding is BillsNBooks, profile roles functional!');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
