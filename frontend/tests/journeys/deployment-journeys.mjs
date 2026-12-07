/**
 * Browser journey verification for the deployed InfraSphere AI frontend.
 *
 * Drives the real deployed site with a real browser so the checks cover what
 * an HTTP request cannot: that the React Router renders the route, that the
 * API calls the app makes from the browser succeed, and that a refresh on a
 * nested route keeps the user on the page.
 *
 * Run with:
 *   npm run verify:journeys
 *
 * Environment overrides:
 *   SITE      the deployed frontend origin
 *   EMAIL     the operator email to sign in with
 *   PASSWORD  the operator password
 */
import { chromium } from 'playwright';

const SITE = process.env.SITE || 'https://infrasphere-frontend.onrender.com';
const EMAIL = process.env.EMAIL || 'manager@infrasphere.bd';
const PASSWORD = process.env.PASSWORD || 'Demo1234!';
const CHROME =
  process.env.CHROME_PATH ||
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -- ' + detail : ''}`);
}

async function goto(page, path) {
  return page.goto(SITE + path, { waitUntil: 'domcontentloaded', timeout: 60000 });
}

/** Wait until the app shell has rendered something other than the bare root div. */
async function waitForApp(page, timeout = 30000) {
  await page.waitForFunction(
    () => {
      const root = document.getElementById('root');
      return root && root.children.length > 0;
    },
    { timeout }
  );
}

/** Wait for text that arrives from the API rather than from the app shell. */
async function waitForText(page, pattern, timeout = 30000) {
  await page
    .waitForFunction((p) => new RegExp(p, 'i').test(document.body.innerText), pattern, { timeout })
    .catch(() => {});
}

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--no-sandbox'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

const consoleErrors = [];
const failedRequests = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('requestfailed', (r) => {
  failedRequests.push(`${r.method()} ${r.url()} :: ${r.failure() && r.failure().errorText}`);
});

// --- 1. Login page renders ---------------------------------------------
{
  const res = await goto(page, '/login');
  record('GET /login returns 200', res.status() === 200, `status ${res.status()}`);
  await waitForApp(page);
  const hasEmail = await page.locator('#login-email').count();
  const hasPassword = await page.locator('#login-password').count();
  record(
    'Login form renders',
    hasEmail > 0 && hasPassword > 0,
    `email inputs=${hasEmail} password inputs=${hasPassword}`
  );
}

// --- 2. Sign in ---------------------------------------------------------
{
  const apiCalls = [];
  page.on('response', (r) => {
    if (r.url().includes('/api/v1/')) apiCalls.push(`${r.status()} ${r.url()}`);
  });

  await page.locator('#login-email').fill(EMAIL);
  await page.locator('#login-password').fill(PASSWORD);

  // The submit handler is attached by React, so wait for the button to be
  // enabled before clicking. The request itself can be slow while the
  // backend wakes up, so the click must not be retried once it is in
  // flight: the button shows "Signing in..." and is disabled at that point.
  const submit = page.locator('form button[type="submit"]').first();
  await submit.waitFor({ state: 'visible' });
  await page.waitForFunction(
    () => {
      const b = document.querySelector('form button[type="submit"]');
      return b && !b.disabled;
    },
    { timeout: 30000 }
  );
  await submit.click();

  let navigated = true;
  try {
    await page.waitForFunction(() => !window.location.pathname.startsWith('/login'), {
      // The backend is a free-tier service that sleeps when idle, so the
      // first request after a quiet period can take a while to answer.
      timeout: 90000,
    });
  } catch {
    navigated = false;
  }
  record('Login succeeds and leaves /login', navigated, `pathname=${new URL(page.url()).pathname}`);

  const loginCall = apiCalls.find((c) => c.includes('/auth/login'));
  record(
    'Login API call returned 200',
    !!loginCall && loginCall.startsWith('200'),
    loginCall || 'no login call seen'
  );

  const token = await page.evaluate(() => localStorage.getItem('infrasphere_token'));
  record('Access token stored', !!token, token ? `token length ${token.length}` : 'no token');

  const bodyText = await page.locator('body').innerText();
  record(
    'Login error not shown',
    !/network error|invalid email or password/i.test(bodyText),
    /network error/i.test(bodyText) ? 'body contains "network error"' : 'clean'
  );
}

// --- 3. Overview --------------------------------------------------------
{
  const res = await goto(page, '/');
  record('GET / returns 200', res.status() === 200, `status ${res.status()}`);
  await waitForApp(page);
  const text = await page.locator('body').innerText();
  record('Overview renders content', text.trim().length > 40, `${text.trim().length} chars of text`);
}

// --- 4. Incidents list --------------------------------------------------
{
  const res = await goto(page, '/incidents');
  record('GET /incidents returns 200', res.status() === 200, `status ${res.status()}`);
  await waitForApp(page);
  const text = await page.locator('body').innerText();
  record('Incidents page renders', /incident/i.test(text), `${text.trim().length} chars`);
}

// --- 5. Incident detail -------------------------------------------------
{
  const res = await goto(page, '/incidents/INC-1039');
  record('GET /incidents/INC-1039 returns 200', res.status() === 200, `status ${res.status()}`);
  await waitForApp(page);
  await waitForText(page, 'INC-1039');
  const text = await page.locator('body').innerText();
  record('Incident detail renders', /INC-1039/i.test(text), `mentions INC-1039: ${/INC-1039/i.test(text)}`);
}

// --- 6. Feature pages ----------------------------------------------------
const featurePages = [
  ['/secureai', 'SecureAI'],
  ['/knowledge', 'Knowledge'],
  ['/workforce', 'Workforce'],
  ['/agentops', 'AgentOps'],
  ['/approvals', 'Approvals'],
  ['/audit', 'Audit'],
];
for (const [path, label] of featurePages) {
  const res = await goto(page, path);
  await waitForApp(page);
  const text = await page.locator('body').innerText();
  const rendered = text.trim().length > 30;
  record(
    `${label} page renders (${path})`,
    res.status() === 200 && rendered,
    `status ${res.status()}, ${text.trim().length} chars`
  );
}

// --- 7. Refresh on a nested route ---------------------------------------
{
  await goto(page, '/incidents/INC-1039');
  await waitForApp(page);
  await waitForText(page, 'INC-1039');
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  const resPath = await page.evaluate(() => window.location.pathname);
  await waitForApp(page);
  await waitForText(page, 'INC-1039');
  const text = await page.locator('body').innerText();
  record(
    'Refresh on nested route keeps the route and renders',
    resPath === '/incidents/INC-1039' && /INC-1039/i.test(text),
    `path=${resPath} after refresh, incident shown: ${/INC-1039/i.test(text)}`
  );
}

// --- 8. Direct navigation to /login --------------------------------------
{
  const res = await goto(page, '/login');
  await waitForApp(page);
  const text = await page.locator('body').innerText();
  const onLogin = /sign in|log in|password/i.test(text);
  record(
    'Direct navigation to /login shows the login form',
    res.status() === 200 && onLogin,
    `status ${res.status()}, login form: ${onLogin}`
  );
}

// --- 9. No failed network requests --------------------------------------
{
  // A request aborted because the page navigated away is not a failure; the
  // browser cancels in-flight requests on navigation.
  const relevant = failedRequests.filter(
    (f) => !f.includes('favicon') && !f.includes('ERR_ABORTED')
  );
  record(
    'No failed network requests during the journeys',
    relevant.length === 0,
    relevant.length ? relevant.slice(0, 5).join(' | ') : 'none'
  );
}

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log('');
console.log(`=== ${results.length - failed.length}/${results.length} checks passed ===`);
if (failed.length) {
  console.log('FAILED:');
  failed.forEach((f) => console.log(`  - ${f.name}: ${f.detail || ''}`));
  process.exit(1);
}
