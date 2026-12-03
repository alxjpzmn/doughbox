import assert from 'node:assert/strict';
import test from 'node:test';
import { canMatch, chooseReview, retainReviewDraft, reviewKey } from '../src/lib/trading-review.ts';

const accounts = [{ id: 'live', environment: 'live' }, { id: 'demo', environment: 'demo' }];
const candidate = { kind: 'interest', ledger_id: 'i', practice: false, account_id: null, evidence_version: 'old', values_differ: true };
const row = { batch_id: 'a', row_number: 64, account_id: null, allowed_account_ids: ['demo', 'live'], account_locked: false, version: 3, candidates: [candidate] };
const other = { ...row, batch_id: 'b', row_number: 9 };

// The owner has loaded a second page of A, assigned its account, and acknowledged a specific version.
const draft = chooseReview(row, { accounts: { a: 'live' }, decisions: {} }, candidate, true);

test('new batches do not erase an unchanged account choice or an acknowledged row', () => {
  const kept = retainReviewDraft(draft, [other, row], accounts);
  assert.deepEqual(kept, draft);
  assert.deepEqual(kept.decisions[reviewKey(row)], {
    batch_id: 'a', row_number: 64, version: 3, account_id: 'live', action: 'match_existing',
    kind: 'interest', ledger_id: 'i', evidence_version: 'old', accept_recorded_values: true,
  });
});

test('a changed row, changed evidence, or a removed candidate cannot inherit the acknowledgment', () => {
  const two = chooseReview(other, draft);
  for (const changed of [
    { ...row, version: row.version + 1 }, { ...row, candidates: [{ ...candidate, evidence_version: 'enriched' }] },
    { ...row, candidates: [] }, { ...row, account_locked: true }, { ...row, allowed_account_ids: ['demo'] },
  ]) {
    const next = retainReviewDraft(two, [changed, other], accounts);
    assert.deepEqual(Object.values(next.decisions), [two.decisions[reviewKey(other)]]);
  }
  assert.deepEqual(retainReviewDraft(two, [other], accounts).accounts, {});
});

test('only eligible ownership, environment, and unclaimed occurrences can be selected', () => {
  const empty = { accounts: {}, decisions: {} };
  assert.equal(canMatch(row, { ...candidate, account_id: 'live' }, empty, accounts), false);
  const demo = { ...candidate, practice: true, account_id: 'demo' };
  assert.equal(canMatch(row, demo, draft, accounts), false);
  assert.equal(canMatch(row, demo, { ...empty, accounts: { a: 'demo' } }, accounts), true);
  assert.equal(canMatch({ ...row, row_number: 65 }, candidate, draft, accounts), false);
  assert.equal(canMatch(row, candidate, draft, accounts), true);
});
