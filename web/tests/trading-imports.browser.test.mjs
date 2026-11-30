import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

let server, browser, baseUrl = process.env.WEB_TEST_BASE_URL;
before(async () => {
  if (!baseUrl) {
    server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { host: '127.0.0.1', port: 0 } });
    await server.listen();
    baseUrl = server.resolvedUrls.local[0];
  }
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
});
after(async () => { await browser?.close(); await server?.close(); });

const date = '2026-11-01T12:00:00Z';
const account = { id: 'live', broker_account_id: '123', environment: 'live', currency: 'EUR', schedule_enabled: false, backfill_complete: true };
const practice = { ...account, id: 'practice', environment: 'demo', broker_account_id: '456' };
const batch = { id: 'b1', status: 'needs_review', source: 'statement_csv', account_id: null, inserted_count: 0, matched_count: 0, review_count: 1, skipped_count: 0, skipped_actions: {} };
const asset = { id: 'linked', name: 'Linked cash', asset_class: 'CashAccount', unit_label: 'EUR', currency: 'EUR', tax_treatment: 'Included' };

async function open(t, path, handle) {
  const page = await browser.newPage({ serviceWorkers: 'block', locale: 'en-US' });
  t.after(() => page.close());
  const status = { available: true, current_account_id: 'live', connection_generation: 'g1', ledger_effects: '0', accounts: [account, practice], review_batches: [], runs: [] };
  await page.clock.install({ time: new Date(date) });
  await page.route('**/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const result = await handle(url, request, status);
    if (result) return route.fulfill(result);
    if (request.method() === 'GET') {
      if (url.pathname === '/api/auth/state') return route.fulfill({ json: { stage: 'authenticated', csrf_token: 'test', user: { id: 'owner', username: 'Owner', role: 'member', auth_version: 1 }, expires_at: '2026-11-02T12:00:00Z', setup_required: false } });
      if (url.pathname === '/api/trading') return route.fulfill({ json: { configured: false, connection_generation: 'g1', proposals: [], setup_error: null } });
      if (url.pathname === '/api/trading/sync') return route.fulfill({ json: status });
    }
    return route.fulfill({ status: 404, json: { error: 'NotFound', message: 'Outside test scope.' } });
  });
  await page.goto(new URL(path, baseUrl).href);
  return { page, status };
}

test('upload keeps a rejected draft and resets to Unassigned only when the multipart batch is accepted', async t => {
  const uploads = [];
  const job = { id: '1', filename: 'first.csv', status: 'queued', size_bytes: 5, queued_at: date };
  const { page } = await open(t, '/dashboard/overview', (url, request) => {
    if (url.pathname !== '/api/statement-imports') return;
    if (request.method() === 'GET') return { json: { jobs: uploads.length >= 2 ? [job] : [] } };
    uploads.push(request.postDataBuffer().toString());
    return uploads.length === 1 ? { status: 422, json: { error: 'InvalidInput', message: 'Could not queue batch.' } } : { status: 202, json: { jobs: [job] } };
  });
  await page.getByRole('tab', { name: 'Timeline' }).click();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const select = page.getByRole('combobox', { name: 'Trading 212 account for these statements' });
  await select.click();
  await page.getByRole('option', { name: /Live · 123/ }).click();
  const input = page.locator('#statement-import-files');
  await input.setInputFiles({ name: 'first.csv', mimeType: 'text/csv', buffer: Buffer.from('first') });
  const queue = page.getByRole('button', { name: 'Upload and queue' });
  await queue.click();
  await page.getByText(/Upload could not be confirmed/).waitFor();
  assert.match(await select.innerText(), /Live · 123/);
  await queue.click();
  await page.getByText('1 file added to the import queue.').waitFor();
  assert.match(await select.innerText(), /Unassigned/);
  await input.setInputFiles({ name: 'next.csv', mimeType: 'text/csv', buffer: Buffer.from('next') });
  await Promise.all([page.waitForResponse(r => r.url().endsWith('/statement-imports') && r.request().method() === 'POST'), queue.click()]);
  assert.match(uploads[1], /name="trading212_account_id"\r\n\r\nlive/);
  assert.doesNotMatch(uploads[2], /trading212_account_id/);
});

test('scheduler and rescan are bound to the displayed account and generation', async t => {
  const posts = [];
  const { page, status } = await open(t, '/dashboard/trading?section=setup', (url, req) => {
    if (req.method() !== 'GET') { posts.push([url.pathname, req.postDataJSON()]); return { json: {} }; }
  });
  await page.getByRole('button', { name: 'Manage scheduler' }).click();
  await page.getByRole('switch', { name: 'Daily (every 24 hours)' }).click();
  await page.getByRole('button', { name: 'Save schedule' }).click();
  await page.getByText(/Daily sync enabled/).waitFor();
  await page.getByRole('button', { name: 'Manage scheduler' }).click();
  await page.getByRole('button', { name: 'Rescan all history' }).click();
  // Run the polling timers in order; fastForward coalesces recursive timeouts.
  // Both the schedule edit and rescan confirmation are open during revalidation.
  status.current_account_id = 'practice'; status.connection_generation = 'g2';
  await page.clock.runFor(61_000);
  await page.getByText('Demo account', { exact: false }).filter({ hasText: '456' }).first().waitFor();
  assert.equal(await page.getByRole('button', { name: 'Save schedule' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Confirm rescan' }).count(), 0);
  await page.getByRole('button', { name: 'Rescan all history' }).click();
  await page.getByRole('button', { name: 'Confirm rescan' }).click();
  await page.getByText(/Full-history rescan queued/).waitFor();
  assert.deepEqual(posts, [
    ['/api/trading/sync/scheduler', { account_id: 'live', connection_generation: 'g1', enabled: true }],
    ['/api/trading/sync/runs', { account_id: 'practice', connection_generation: 'g2', full_history: true }],
  ]);
});

test('unchanged batch choices survive a poll; changed recorded evidence requires a new acknowledgment', async t => {
  const candidate = { kind: 'interest', ledger_id: 'cash', evidence_version: 'old', practice: false, account_id: null, values_differ: true, native_source: 'observation', native: [{ raw_id: 'original-id', native: { fee_currency: 'GBP' } }], recorded: { value: {} } };
  const item = { batch_id: 'b1', row_number: 2, version: 2, account_locked: false, account_id: null, allowed_account_ids: ['live'], kind: 'interest', raw_action: 'Cash interest', native: {}, normalized: {}, candidates: [candidate] };
  let added = false, committed;
  const { page, status } = await open(t, '/dashboard/trading?section=setup', (url, req, status) => {
    if (url.pathname === '/api/trading/sync') status.review_batches = added ? [batch, { ...batch, id: 'b2' }] : [batch];
    if (url.pathname !== '/api/trading/sync/reviews') return;
    if (req.method() === 'POST') { committed = req.postDataJSON(); return { json: {} }; }
    const id = url.searchParams.get('batch_id');
    if (id === 'b1' && !Number(url.searchParams.get('cursor'))) {
      return { json: { items: [{ ...item, row_number: 1, raw_action: 'Earlier payment', candidates: [] }], next_cursor: 1 } };
    }
    return { json: { items: id === 'b1' ? [item] : [{ ...item, batch_id: id, raw_action: 'Extra statement', candidates: [] }], next_cursor: null } };
  });
  await page.getByRole('button', { name: /Load more matches/ }).click();
  const first = page.getByRole('article').filter({ hasText: 'Cash interest' });
  const select = first.getByRole('combobox');
  await select.click(); await page.getByRole('option', { name: /Live · 123/ }).click();
  await first.getByRole('radio').check();
  await first.getByText(/Original broker observation 1 · original-id/).waitFor();
  await first.getByText('GBP').waitFor();
  await first.getByRole('checkbox').check();
  added = true;
  await page.clock.runFor(61_000);
  await page.getByText('Extra statement · interest').waitFor();
  assert.match(await select.innerText(), /Live · 123/);
  assert.equal(await first.getByRole('checkbox').isChecked(), true);
  candidate.evidence_version = 'new'; candidate.native_source = 'ledger_reconstruction'; candidate.native = { fee_currency: 'EUR' };
  status.ledger_effects = '1';
  await page.clock.runFor(61_000);
  await first.getByRole('checkbox').waitFor({ state: 'detached' });
  await first.getByRole('radio').check();
  await first.getByText(/Reconstructed from ledger/).waitFor();
  const submit = page.getByRole('button', { name: 'Submit 1 explicit decisions' });
  assert.equal(await submit.isDisabled(), true);
  await first.getByRole('checkbox').check();
  await Promise.all([page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/reviews')), submit.click()]);
  assert.deepEqual(committed.decisions, [{ batch_id: 'b1', row_number: 2, version: 2, account_id: 'live', action: 'match_existing', kind: 'interest', ledger_id: 'cash', evidence_version: 'new', accept_recorded_values: true }]);
});

test('remote manual review updates an open timeline and an open linked asset without a new job completion or sync run', async t => {
  const job = { id: 'old', filename: 'review.csv', status: 'succeeded', size_bytes: 100, queued_at: date, finished_at: date, t212_batch_id: 'b1', inserted_count: 0, matched_count: 0, review_count: 1, skipped_count: 0 };
  let tax = null;
  const { page, status } = await open(t, '/dashboard/overview', url => {
    switch (url.pathname) {
      case '/api/statement-imports': return { json: { jobs: [job] } };
      case '/api/assets': return { json: [asset] };
      case '/api/assets/holdings': case '/api/interest': return { json: [] };
      case '/api/assets/linked': return { json: { asset, activity: { asset_class: 'CashAccount', activity: { transactions: [], balance_snapshots: [], interest: [{ id: 'i', date, amount: '5', amount_eur: '5', currency: 'EUR', broker: 'Trading212', withholding_tax: tax, withholding_tax_currency: 'EUR', origin: 'Imported' }] } } } };
      case '/api/timeline': return { json: job.inserted_count ? [{ event_id: 'i', event_type: 'CashInterest', date, units: '5', total: '5', currency: 'EUR', total_currency: 'EUR', name: 'Separate reviewed payment' }] : [] };
    }
  });
  await page.getByRole('tab', { name: 'Timeline' }).click();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByText('review.csv').waitFor();
  job.inserted_count = 1; job.review_count = 0;
  await page.clock.runFor(61_000);
  await page.getByText('Separate reviewed payment').waitFor();
  await page.getByRole('tab', { name: 'Holdings', exact: true }).click();
  await page.getByRole('tab', { name: 'Manual', exact: true }).click();
  await page.getByRole('button', { name: 'History for Linked cash' }).click();
  const history = page.getByRole('dialog');
  await history.getByText(/WHT unreported/).waitFor();
  // A different completed/CLI batch is outside both the run list and the newest 100 upload jobs.
  // Only an owner-wide change to the durable inserted/matched counts is visible on this poll.
  tax = '1.75'; status.ledger_effects = '2';
  await page.clock.runFor(61_000);
  await history.getByText(/WHT .*1\.75/).waitFor();
});
