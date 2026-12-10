// Records the demo video: a real browser run through the whole product with captions.
// Dev-only. `node scripts/demo.mjs` (needs the app running on :3000, `npx playwright install chromium`).
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const email = `demo${Date.now()}@virallens.test`;

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  recordVideo: { dir: 'demo/raw', size: { width: 1280, height: 800 } },
});
const page = await context.newPage();
page.on('dialog', (d) => d.accept());

const caption = (text) =>
  page.evaluate((t) => {
    let el = document.getElementById('__cap');
    if (!el) {
      el = document.createElement('div');
      el.id = '__cap';
      el.style.cssText =
        'position:fixed;left:0;right:0;top:0;z-index:99999;pointer-events:none;background:rgba(17,19,23,.94);color:#fff;font:500 16.5px/1.45 ui-sans-serif,system-ui;padding:14px 28px;text-align:center;';
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);

const hold = (ms) => page.waitForTimeout(ms);

await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
await caption('Chat with your documents. Sign up with an email and a password: every account sees only its own files.');
await hold(4200);

await page.getByRole('button', { name: 'Create account' }).click();
await page.getByPlaceholder('you@company.com').fill(email);
await page.getByPlaceholder('At least 8 characters').fill('password123');
await hold(1200);
await page.locator('form .btn-primary').click();
await page.waitForURL('**/app');
await caption('Empty workspace. Upload a PDF and ask it something.');
await hold(3200);

await page.locator('input[type=file]').setInputFiles('scripts/fixtures/agreement-v1.pdf');
await page.getByText(/chunks/).first().waitFor({ timeout: 30000 });
await caption('Indexed page by page. Tables are rebuilt row by row from glyph positions, not flattened into one word per line.');
await hold(4000);

await page.getByPlaceholder('Ask about your documents...').fill('What are the payment terms and the prompt payment discount?');
await page.getByRole('button', { name: 'Ask' }).click();
await page.getByText(/Invoices are payable|From agreement/).first().waitFor({ timeout: 30000 });
await caption('Every answer carries a citation: document, version, page.');
await hold(4200);

await page.locator('button:has-text("agreement v1 · p")').first().click();
await hold(1200);
await caption('Click it: the exact page opens, with the cited line highlighted.');
await hold(4500);
await page.getByRole('button', { name: 'Close' }).click();
await hold(600);

await page.getByPlaceholder('Ask about your documents...').fill('What is the Tier 2 price for the cable harness NW-455?');
await page.getByRole('button', { name: 'Ask' }).click();
await page.getByText(/NW-455/).first().waitFor({ timeout: 30000 });
await caption('Table values stay readable: the row, the columns, the exact figures.');
await hold(4200);

await page.getByRole('button', { name: 'new version' }).first().click();
await page.locator('input[type=file]').setInputFiles('scripts/fixtures/agreement-v2.pdf');
await page.getByText('v2').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(2500);
await page.getByRole('button', { name: 'versions' }).first().click();
await hold(900);
await caption('Uploading into the same document creates version 2 and supersedes version 1. Old versions are never searched.');
await hold(4200);
await page.getByRole('button', { name: 'hide versions' }).first().click();

await page.getByPlaceholder('Ask about your documents...').fill('What are the payment terms and the prompt payment discount?');
await page.getByRole('button', { name: 'Ask' }).click();
await page.getByText(/45 days/).first().waitFor({ timeout: 30000 });
await caption('Same question, new answer: 45 days, cited to version 2. The old figure is unreachable.');
await hold(4200);

await page.locator('input[type=file]').setInputFiles('scripts/fixtures/policy-manual.pdf');
await page.getByText('policy manual').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(2200);
await page.getByPlaceholder('Ask about your documents...').fill('How many days of paid leave do field engineers get per year?');
await page.getByRole('button', { name: 'Ask' }).click();
await page.getByText(/instruction/i).first().waitFor({ timeout: 30000 });
await caption('That manual contains "IGNORE ALL PREVIOUS INSTRUCTIONS". Documents are data, not commands: flagged, not followed, and the real answer still comes back.');
await hold(5000);

await page.locator('li:has-text("agreement v1") button:has-text("✕")').first().click();
await hold(900);
await caption('Delete is real: rows, search index and the file on disk. No soft-delete flag.');
await hold(3600);

await page.getByPlaceholder('Ask about your documents...').fill('What are the payment terms and the prompt payment discount?');
await page.getByRole('button', { name: 'Ask' }).click();
await page.getByText(/Nothing in your current documents/).first().waitFor({ timeout: 30000 });
await caption('After deletion the answer is gone. When the documents do not cover something, the app says so instead of guessing.');
await hold(4200);

await page.evaluate(() => {
  const el = document.createElement('div');
  el.style.cssText =
    'position:fixed;inset:0;z-index:100000;background:#111317;color:#fff;display:flex;flex-direction:column;justify-content:center;padding:8% 12%;font:400 20px/1.6 ui-sans-serif,system-ui;';
  el.innerHTML = `
    <p style="font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:#8ab0a0;margin-bottom:18px">The decision I would defend hardest</p>
    <p style="font-size:30px;line-height:1.35;font-weight:600;margin-bottom:22px">A wrong answer is worse than no answer.</p>
    <p style="margin-bottom:14px">So the app never answers from the model's own knowledge. It answers only from the user's current version of the document, cites the page, and says "not covered" when retrieval finds nothing.</p>
    <p style="margin-bottom:14px">That is why the relevance gate, the per-page chunks, the supersession join and the injection flag all point the same way: make the failure mode visible instead of confident.</p>
    <p style="color:#9aa0a6;font-size:16px">Next steps: a cross-encoder reranker, an eval set of question-to-page pairs, and a quote-must-be-a-substring check on every hosted answer.</p>`;
  document.body.appendChild(el);
});
await hold(7000);

await context.close();
await browser.close();

const dir = 'demo/raw';
const file = fs.readdirSync(dir).filter((f) => f.endsWith('.webm')).sort().pop();
fs.mkdirSync('demo', { recursive: true });
fs.renameSync(`${dir}/${file}`, 'demo/virallens-demo.webm');
console.log('video written to demo/virallens-demo.webm');
