import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

let browser, server, baseUrl = process.env.WEB_TEST_BASE_URL;
before(async () => {
  if (!baseUrl) {
    server = await createServer({
      root: fileURLToPath(new URL('..', import.meta.url)),
      cacheDir: 'node_modules/.vite-auth-session',
      server: { host: '127.0.0.1', port: 0, hmr: false },
    });
    await server.listen();
    baseUrl = server.resolvedUrls.local[0];
  }
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
});
after(async () => { await browser?.close(); await server?.close(); });

const start = Date.UTC(2026, 0, 1);
const minute = 60_000, day = 24 * 60 * minute;
const verifyPath = '/api/auth/mfa/verify';
const login = '/login?next=/dashboard/security';
const dashboard = page => page.getByRole('heading', { name: 'Your browser sessions' });
const unverified = page => page.getByRole('heading', { name: 'Your session could not be verified' });
const session = (stage, lifetime) => ({
  stage, csrf_token: stage, expires_at: new Date(start + lifetime).toISOString(),
  user: { id: 'alice', username: 'Alice', role: 'member', auth_version: 1 }, setup_required: false,
});
const expired = route => route.fulfill({
  status: 409, json: { status: 409, error: 'AuthenticationStateChanged', message: 'Session expired.' },
});

async function open(t, path, readState, mutate = route => route.abort()) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  t.after(() => page.close());
  await page.clock.install({ time: new Date(start) });
  const mutations = [];
  await page.route('**/api/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== 'GET') {
      mutations.push(path);
      return mutate(route);
    }
    if (path === '/api/auth/state') return readState(route);
    if (path === '/api/auth/sessions') return route.fulfill({ json: { sessions: [] } });
    if (path === '/api/auth/api-tokens') return route.fulfill({ json: { tokens: [] } });
    return route.abort();
  });
  await page.goto(new URL(path, baseUrl).href);
  return { page, mutations };
}

async function submitFactor(page, remember = false) {
  const checkbox = page.getByRole('checkbox', { name: 'Keep me signed in on this device' });
  assert.equal(await checkbox.isChecked(), false);
  if (remember) await checkbox.check();
  await page.getByLabel('Six-digit authenticator code').fill('012345');
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
}

async function reconnect(page) {
  await page.context().setOffline(true);
  // Wait for delivery, not just the network toggle, before releasing a held response.
  const event = await page.evaluateHandle(() => ({
    delivered: new Promise(done => window.addEventListener('online', () => done(), { once: true })),
  }));
  await page.context().setOffline(false);
  await event.evaluate(({ delivered }) => delivered);
  await event.dispose();
}

test('a mounted remembered session expires at day 30 even if the device clock moves backward', async t => {
  let state = session('mfa_required', 5 * minute), pastDeadline = false, checksAfterLogin = 0;
  const { page, mutations } = await open(t, login, route => {
    if (state.stage === 'authenticated') checksAfterLogin++;
    return pastDeadline ? expired(route) : route.fulfill({ json: state });
  }, route => {
    state = session('authenticated', route.request().postDataJSON().remember_device ? 30 * day : 30 * minute);
    return route.fulfill({ json: state });
  });
  await submitFactor(page, true);
  await dashboard(page).waitFor();
  // Both browser timeouts and Playwright's clock advances are limited to signed 32-bit milliseconds.
  await page.clock.fastForward(20 * day);
  await page.clock.fastForward(9 * day);
  assert.equal(checksAfterLogin, 0, 'timer chunks must not touch the session early');
  assert.equal(await dashboard(page).isVisible(), true);
  await page.clock.setSystemTime(new Date(start + 29 * day - 60 * minute));
  pastDeadline = true;
  await page.clock.fastForward(day);
  await unverified(page).waitFor();
  assert.equal(await dashboard(page).count(), 0);
  assert.equal(checksAfterLogin, 1);
  assert.deepEqual(mutations, [verifyPath]);
});

test('ordinary MFA works on a strict older API that rejects unknown fields', async t => {
  let state = session('mfa_required', 5 * minute);
  const { page, mutations } = await open(t, login, route => route.fulfill({ json: state }), route => {
    const input = route.request().postDataJSON();
    if (Object.keys(input).some(key => key !== 'code' && key !== 'code_type')) {
      return route.fulfill({ status: 422, json: { status: 422, error: 'InvalidRequest', message: 'Unknown field.' } });
    }
    state = session('authenticated', 30 * minute);
    return route.fulfill({ json: state });
  });
  await submitFactor(page);
  await dashboard(page).waitFor();
  assert.deepEqual(mutations, [verifyPath]);
});

test('reconnect restores an existing session after an unavailable state read', async t => {
  let unavailable = false;
  const { page, mutations } = await open(t, '/dashboard/security', route => unavailable
    ? route.abort('internetdisconnected') : route.fulfill({ json: session('authenticated', 30 * day) }));
  await dashboard(page).waitFor();
  unavailable = true;
  await page.reload();
  await unverified(page).waitFor();
  assert.equal(await dashboard(page).count(), 0);
  unavailable = false;
  await reconnect(page);
  await dashboard(page).waitFor();
  assert.deepEqual(mutations, []);
});

test('reconnect during a committed MFA request with a lost response rechecks once without replay', async t => {
  const release = Promise.withResolvers();
  let committed = false, released = false;
  const rechecks = [];
  const { page, mutations } = await open(t, login, route => {
    if (committed) rechecks.push(released ? 'after' : 'during');
    return route.fulfill({ json: committed ? session('authenticated', 30 * minute) : session('mfa_required', 5 * minute) });
  }, async route => {
    committed = true;
    await release.promise;
    await route.abort('connectionreset');
  });
  await Promise.all([page.waitForRequest(r => r.url().endsWith(verifyPath)), submitFactor(page)]);
  await reconnect(page);
  released = true;
  release.resolve();
  await dashboard(page).waitFor();
  assert.deepEqual(rechecks, ['after']);
  assert.deepEqual(mutations, [verifyPath]);
});

test('expiry during authenticator setup rechecks after the non-auth-state response', async t => {
  const release = Promise.withResolvers();
  let started = false, released = false;
  const rechecks = [];
  const { page, mutations } = await open(t, '/enroll', route => {
    if (!started) return route.fulfill({ json: session('enrollment_required', 10 * minute) });
    rechecks.push(released ? 'after' : 'during');
    return expired(route);
  }, async route => {
    started = true;
    await release.promise;
    await route.fulfill({ json: {
      enrollment_id: 'enrollment', secret_base32: 'JBSWY3DPEHPK3PXP', otpauth_uri: 'otpauth://totp/Doughbox:Alice?secret=JBSWY3DPEHPK3PXP',
      qr_png_base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jO2cAAAAASUVORK5CYII=',
      expires_at: new Date(start + 10 * minute).toISOString(),
    } });
  });
  const path = '/api/auth/totp/start';
  await Promise.all([
    page.waitForRequest(r => r.url().endsWith(path)),
    page.getByRole('button', { name: 'Start authenticator setup' }).click(),
  ]);
  await page.clock.fastForward(10 * minute);
  released = true;
  release.resolve();
  await unverified(page).waitFor();
  assert.equal(await page.getByLabel('Manual setup key').count(), 0);
  assert.deepEqual(rechecks, ['after']);
  assert.deepEqual(mutations, [path]);
});
