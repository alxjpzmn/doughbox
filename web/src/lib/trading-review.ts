import type { T212ReviewCandidate, T212ReviewDecision, T212ReviewItem, T212SyncAccount } from '@/types/trading';

export interface ReviewDraft {
  accounts: Record<string, string>;
  decisions: Record<string, T212ReviewDecision>;
}

export const reviewKey = (row: Pick<T212ReviewItem, 'batch_id' | 'row_number'>) => `${row.batch_id}:${row.row_number}`;

export function selectedCandidate(row: T212ReviewItem, draft: ReviewDraft) {
  const choice = draft.decisions[reviewKey(row)];
  return choice?.action === 'match_existing' ? row.candidates.find(entry => entry.kind === choice.kind
    && entry.ledger_id === choice.ledger_id && entry.evidence_version === choice.evidence_version) : undefined;
}

export function reviewAccount(row: T212ReviewItem, draft: ReviewDraft): string | null {
  if (row.account_locked || row.account_id !== null) return row.account_id;
  const chosen = draft.accounts[row.batch_id];
  return row.allowed_account_ids.includes(chosen) ? chosen : null;
}

export function canMatch(row: T212ReviewItem, candidate: T212ReviewCandidate, draft: ReviewDraft, accounts: T212SyncAccount[]): boolean {
  const account = reviewAccount(row, draft);
  if (candidate.account_id !== null && candidate.account_id !== account) return false;
  if (candidate.practice !== (accounts.find(a => a.id === account)?.environment === 'demo')) return false;
  // The same occurrence cannot be used twice in one statement, or assigned to two owners.
  return !Object.values(draft.decisions).some(choice => choice.action === 'match_existing'
    && choice.kind === candidate.kind && choice.ledger_id === candidate.ledger_id
    && candidate.practice === (accounts.find(a => a.id === choice.account_id)?.environment === 'demo')
    && (choice.batch_id === row.batch_id ? choice.row_number !== row.row_number : choice.account_id !== account));
}

export function chooseReview(row: T212ReviewItem, draft: ReviewDraft, candidate?: T212ReviewCandidate, accept = false): ReviewDraft {
  const location = { batch_id: row.batch_id, row_number: row.row_number, version: row.version, account_id: reviewAccount(row, draft) };
  const decision: T212ReviewDecision = candidate
    ? { ...location, action: 'match_existing', kind: candidate.kind, ledger_id: candidate.ledger_id, evidence_version: candidate.evidence_version, accept_recorded_values: accept }
    : { ...location, action: 'import_new' };
  return { ...draft, decisions: { ...draft.decisions, [reviewKey(row)]: decision } };
}

/** A refreshed list is not a new form. Keep only decisions still bound to the same row, ownership and candidate evidence. */
export function retainReviewDraft(draft: ReviewDraft, rows: T212ReviewItem[], accounts: T212SyncAccount[]): ReviewDraft {
  const next: ReviewDraft = { accounts: {}, decisions: {} };
  for (const row of rows) {
    const chosen = draft.accounts[row.batch_id];
    if (!row.account_locked && row.account_id === null && row.allowed_account_ids.includes(chosen)) next.accounts[row.batch_id] = chosen;
    const key = reviewKey(row);
    const choice = draft.decisions[key];
    if (!choice || choice.version !== row.version || choice.account_id !== reviewAccount(row, next)) continue;
    if (choice.action === 'match_existing') {
      const candidate = selectedCandidate(row, draft);
      if (!candidate || !canMatch(row, candidate, next, accounts)) continue;
    }
    next.decisions[key] = choice;
  }
  return next;
}
