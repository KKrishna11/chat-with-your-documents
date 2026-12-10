// Visual check + screenshots of the real UI. Dev-only helper, not part of the app.
import { chromium } from 'playwright';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const OUT = process.env.OUT_DIR || '/downloads';
const email = `demo${Date.now()}@virallens.test`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: 'Create account' }).click();
await page.getByPlaceholder('you@company.com').fill(email);
await page.getByPlaceholder('At least 8 characters').fill('password123');
await page.locator('form .btn-primary').click();
await page.waitForURL('**/app', { timeout: 20000 });
await page.waitForTimeout(800);
await page.screenshot({ path: path.join(OUT, 'vl-1-empty.png') });

// upload v1
await page.locator('input[type=file]').setInputFiles('scripts/fixtures/agreement-v1.pdf');
await page.getByText(/chunks/).first().waitFor({ timeout: 30000 });
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(OUT, 'vl-2-uploaded.png') });

// ask
await page.getByPlaceholder('Ask about your documents...').fill('What are the payment terms and the prompt payment discount?');
await page.getByRole('button', { name: 'Ask' }).click();
await page.getByText(/From agreement v1|Invoices are payable/).first().waitFor({ timeout: 30000 });
await page.waitForTimeout(600);
await page.screenshot({ path: path.join(OUT, 'vl-3-answer.png') });

// open a citation
await page.locator('button:has-text("agreement v1 · p")').first().click();
await page.waitForTimeout(1200);
await page.screenshot({ path: path.join(OUT, 'vl-4-citation.png') });
await page.getByRole('button', { name: 'Close' }).click();

// new version
await page.getByRole('button', { name: 'new version' }).first().click();
await page.locator('input[type=file]').setInputFiles('scripts/fixtures/agreement-v2.pdf');
await page.getByText('v2').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(2500);
await page.getByPlaceholder('Ask about your documents...').fill('What are the payment terms and the prompt payment discount?');
await page.getByRole('button', { name: 'Ask' }).click();
await page.getByText(/45 days/).first().waitFor({ timeout: 30000 });
await page.waitForTimeout(600);
await page.screenshot({ path: path.join(OUT, 'vl-5-v2-answer.png') });

console.log('shots done for', email);
await browser.close();
