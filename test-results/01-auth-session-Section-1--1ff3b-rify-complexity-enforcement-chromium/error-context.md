# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: 01-auth-session.spec.ts >> Section 1: Authentication & Session Management >> T-003: Enter weak password (< 8 chars) and verify complexity enforcement
- Location: tests/e2e/01-auth-session.spec.ts:45:3

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByText(/Password must be at least 8 characters/i)
Expected: visible
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByText(/Password must be at least 8 characters/i) with timeout 5000ms
  - waiting for getByText(/Password must be at least 8 characters/i)

```

```yaml
- main:
  - img
  - heading "BillsNBooks" [level=1]
  - text: Professional
  - paragraph: Create your practitioner or owner account to manage firms, client entities, and books.
  - text: Select Your Profile Role
  - button "CA / Practitioner":
    - img
    - text: CA / Practitioner
  - button "Business Owner":
    - img
    - text: Business Owner
  - button "Firm Staff":
    - img
    - text: Firm Staff
  - text: First Name
  - img
  - textbox "First Name":
    - /placeholder: e.g. Rajesh
  - text: Last Name
  - textbox "Last Name":
    - /placeholder: e.g. Kothari
  - text: Email Address
  - img
  - textbox "Email Address":
    - /placeholder: rajesh@example.com
  - text: Account Password (8+ characters)
  - img
  - textbox "Account Password (8+ characters)":
    - /placeholder: ••••••••••••
  - button "Show password":
    - img
  - button "Create My Account":
    - text: Create My Account
    - img
  - text: Already have an account?
  - link "Sign In":
    - /url: /auth/login
- region "Notifications (F8)":
  - list
```

# Test source

```ts
  1   | import { test, expect } from '@playwright/test';
  2   | 
  3   | test.describe('Section 1: Authentication & Session Management', () => {
  4   |   const timestamp = Date.now();
  5   |   const testUser = {
  6   |     firstName: 'Priya',
  7   |     lastName: 'Sharma',
  8   |     email: `priya.qa.${timestamp}@antigravitybooks.test`,
  9   |     password: 'SecurePassword123!',
  10  |   };
  11  | 
  12  |   test('T-001: Submit empty sign-up form and verify inline field validations', async ({ page }) => {
  13  |     await page.goto('/auth/signup');
  14  |     await page.waitForLoadState('networkidle');
  15  | 
  16  |     const submitBtn = page.getByRole('button', { name: /Create My Account/i });
  17  |     await submitBtn.click();
  18  | 
  19  |     const firstNameInput = page.getByPlaceholder(/e\.g\. Rajesh/i);
  20  |     const isRequired = await firstNameInput.getAttribute('required');
  21  |     expect(isRequired).not.toBeNull();
  22  | 
  23  |     await page.screenshot({ path: 'test-results/screenshots/T-001.png', fullPage: true });
  24  |   });
  25  | 
  26  |   test('T-002: Enter invalid email format and verify error message', async ({ page }) => {
  27  |     await page.goto('/auth/signup');
  28  |     await page.waitForLoadState('networkidle');
  29  | 
  30  |     await page.getByPlaceholder(/e\.g\. Rajesh/i).pressSequentially('Priya', { delay: 30 });
  31  |     await page.getByPlaceholder(/e\.g\. Kothari/i).pressSequentially('Sharma', { delay: 30 });
  32  |     await page.getByPlaceholder(/rajesh@example\.com/i).pressSequentially('invalid-email-address', { delay: 30 });
  33  |     await page.locator('input[type="password"]').pressSequentially('SecurePassword123!', { delay: 30 });
  34  | 
  35  |     const submitBtn = page.getByRole('button', { name: /Create My Account/i });
  36  |     await submitBtn.click();
  37  | 
  38  |     const emailInput = page.getByPlaceholder(/rajesh@example\.com/i);
  39  |     const validity = await emailInput.evaluate((el: HTMLInputElement) => el.validity.valid);
  40  |     expect(validity).toBe(false);
  41  | 
  42  |     await page.screenshot({ path: 'test-results/screenshots/T-002.png', fullPage: true });
  43  |   });
  44  | 
  45  |   test('T-003: Enter weak password (< 8 chars) and verify complexity enforcement', async ({ page }) => {
  46  |     await page.goto('/auth/signup');
  47  |     await page.waitForLoadState('networkidle');
  48  | 
  49  |     await page.getByPlaceholder(/e\.g\. Rajesh/i).pressSequentially('Priya', { delay: 30 });
  50  |     await page.getByPlaceholder(/e\.g\. Kothari/i).pressSequentially('Sharma', { delay: 30 });
  51  |     await page.getByPlaceholder(/rajesh@example\.com/i).pressSequentially(`test.${Date.now()}@example.com`, { delay: 30 });
  52  |     await page.locator('input[type="password"]').pressSequentially('short', { delay: 30 });
  53  | 
  54  |     const submitBtn = page.getByRole('button', { name: /Create My Account/i });
  55  |     await submitBtn.click();
  56  | 
> 57  |     await expect(page.getByText(/Password must be at least 8 characters/i)).toBeVisible();
      |                                                                             ^ Error: expect(locator).toBeVisible() failed
  58  |     await page.screenshot({ path: 'test-results/screenshots/T-003.png', fullPage: true });
  59  |   });
  60  | 
  61  |   test('T-004: Register new account with valid credentials and verify organization creation', async ({ page }) => {
  62  |     await page.goto('/auth/signup');
  63  |     await page.waitForLoadState('networkidle');
  64  | 
  65  |     await page.getByText(/CA \/ Tax Practitioner/i).click();
  66  | 
  67  |     await page.getByPlaceholder(/e\.g\. Rajesh/i).pressSequentially(testUser.firstName, { delay: 30 });
  68  |     await page.getByPlaceholder(/e\.g\. Kothari/i).pressSequentially(testUser.lastName, { delay: 30 });
  69  |     await page.getByPlaceholder(/rajesh@example\.com/i).pressSequentially(testUser.email, { delay: 30 });
  70  |     await page.locator('input[type="password"]').pressSequentially(testUser.password, { delay: 30 });
  71  | 
  72  |     const submitBtn = page.getByRole('button', { name: /Create My Account/i });
  73  |     await submitBtn.click();
  74  | 
  75  |     await page.waitForURL(/.*settings\/companies.*/, { timeout: 15000 });
  76  |     await expect(page).toHaveURL(/.*settings\/companies.*/);
  77  | 
  78  |     const tenantId = await page.evaluate(() => localStorage.getItem('antigravity_tenant_id'));
  79  |     const token = await page.evaluate(() => localStorage.getItem('antigravity_access_token'));
  80  |     expect(tenantId).toBeTruthy();
  81  |     expect(token).toBeTruthy();
  82  | 
  83  |     await page.screenshot({ path: 'test-results/screenshots/T-004.png', fullPage: true });
  84  |   });
  85  | 
  86  |   test('T-005: Attempt duplicate email registration and verify HTTP 409 conflict error toast', async ({ page }) => {
  87  |     await page.goto('/auth/signup');
  88  |     await page.waitForLoadState('networkidle');
  89  | 
  90  |     await page.getByPlaceholder(/e\.g\. Rajesh/i).pressSequentially(testUser.firstName, { delay: 20 });
  91  |     await page.getByPlaceholder(/e\.g\. Kothari/i).pressSequentially(testUser.lastName, { delay: 20 });
  92  |     await page.getByPlaceholder(/rajesh@example\.com/i).pressSequentially(testUser.email, { delay: 20 });
  93  |     await page.locator('input[type="password"]').pressSequentially(testUser.password, { delay: 20 });
  94  | 
  95  |     const submitBtn = page.getByRole('button', { name: /Create My Account/i });
  96  |     await submitBtn.click();
  97  | 
  98  |     await expect(page.getByText(/already exists|failed|conflict|registered/i)).toBeVisible({ timeout: 10000 });
  99  |     await page.screenshot({ path: 'test-results/screenshots/T-005.png', fullPage: true });
  100 |   });
  101 | 
  102 |   test('T-006: Submit empty login form and verify required field indicators', async ({ page }) => {
  103 |     await page.goto('/auth/login');
  104 |     await page.waitForLoadState('networkidle');
  105 | 
  106 |     const submitBtn = page.getByRole('button', { name: /^Sign In$/i });
  107 |     await submitBtn.click();
  108 | 
  109 |     const emailInput = page.getByPlaceholder(/admin@firm\.com/i);
  110 |     const isRequired = await emailInput.getAttribute('required');
  111 |     expect(isRequired).not.toBeNull();
  112 | 
  113 |     await page.screenshot({ path: 'test-results/screenshots/T-006.png', fullPage: true });
  114 |   });
  115 | 
  116 |   test('T-007: Enter invalid credentials and verify unauthorized alert message', async ({ page }) => {
  117 |     await page.goto('/auth/login');
  118 |     await page.waitForLoadState('networkidle');
  119 | 
  120 |     await page.getByPlaceholder(/admin@firm\.com/i).pressSequentially(testUser.email, { delay: 20 });
  121 |     await page.locator('input[type="password"]').pressSequentially('WrongPassword123!', { delay: 20 });
  122 | 
  123 |     const submitBtn = page.getByRole('button', { name: /^Sign In$/i });
  124 |     await submitBtn.click();
  125 | 
  126 |     await expect(page.getByText(/Invalid credentials|account inactive|Unauthorized|Invalid email or password/i)).toBeVisible({ timeout: 10000 });
  127 |     await page.screenshot({ path: 'test-results/screenshots/T-007.png', fullPage: true });
  128 |   });
  129 | 
  130 |   test('T-008: Login with valid credentials and verify redirect to main dashboard', async ({ page }) => {
  131 |     await page.goto('/auth/login');
  132 |     await page.waitForLoadState('networkidle');
  133 | 
  134 |     await page.getByPlaceholder(/admin@firm\.com/i).pressSequentially(testUser.email, { delay: 20 });
  135 |     await page.locator('input[type="password"]').pressSequentially(testUser.password, { delay: 20 });
  136 | 
  137 |     const submitBtn = page.getByRole('button', { name: /^Sign In$/i });
  138 |     await submitBtn.click();
  139 | 
  140 |     await page.waitForURL(/.*settings\/companies.*/, { timeout: 15000 });
  141 |     await expect(page).toHaveURL(/.*settings\/companies.*/);
  142 | 
  143 |     await page.screenshot({ path: 'test-results/screenshots/T-008.png', fullPage: true });
  144 |   });
  145 | 
  146 |   test('T-009: Verify JWT token stored in localStorage and persists across page reload', async ({ page }) => {
  147 |     await page.goto('/auth/login');
  148 |     await page.getByPlaceholder(/admin@firm\.com/i).fill(testUser.email);
  149 |     await page.locator('input[type="password"]').fill(testUser.password);
  150 |     await page.getByRole('button', { name: /^Sign In$/i }).click();
  151 |     await page.waitForURL(/.*settings\/companies.*/, { timeout: 15000 });
  152 | 
  153 |     const tokenBefore = await page.evaluate(() => localStorage.getItem('antigravity_access_token'));
  154 |     expect(tokenBefore).toBeTruthy();
  155 | 
  156 |     await page.reload();
  157 |     await page.waitForLoadState('networkidle');
```