import { useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import useSWR, { useSWRConfig } from 'swr';
import { BASE_URL, fetcher, getPrivateRequestEpoch, isCurrentPrivateRequestEpoch, sendMutateRequest, type HttpError } from '@/lib/http';
import { isImportedFinancialCacheKey } from '@/lib/import-cache';
import { canMatch, chooseReview, retainReviewDraft, reviewAccount, reviewKey, selectedCandidate, type ReviewDraft } from '@/lib/trading-review';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import type { T212ReviewCandidate, T212ReviewItem, T212ReviewPage, T212SyncAccount, T212SyncRun, T212SyncStatus } from '@/types/trading';

export const tradingSyncUrl = `${BASE_URL}/trading/sync`;
const setupHref = '~/dashboard/trading?section=setup#t212-history-sync';
const activeStatuses: Record<string, true> = { queued: true, running: true, waiting: true, needs_review: true };
const phaseLabels: Record<T212SyncRun['phase'], string> = {
  request_report: 'Requesting report',
  poll_report: 'Waiting for report',
  download_report: 'Downloading report',
  import_report: 'Importing report',
  history_orders: 'Reading order history',
  history_dividends: 'Reading dividend history',
  history_transactions: 'Reading cash history',
};

function message(error: unknown): string {
  return error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
    ? error.message : 'Trading 212 sync is unavailable. Retry when the connection recovers.';
}
function when(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString() : 'Not recorded';
}
export function tradingAccountLabel(account: Pick<T212SyncAccount, 'environment' | 'broker_account_id' | 'currency'>, missingCurrency = ''): string {
  const kind = account.environment === 'demo' ? 'Demo' : 'Live';
  const currency = account.currency || missingCurrency;
  return currency ? `${kind} · ${account.broker_account_id} · ${currency}` : `${kind} · ${account.broker_account_id}`;
}
function counts(run: { inserted_count: number; matched_count: number; review_count: number; skipped_count: number }): string {
  return `${run.inserted_count} inserted · ${run.matched_count} already imported · ${run.review_count} review · ${run.skipped_count} skipped`;
}

// SWR restarts the polling timer when the interval callback changes. Keep its
// identity stable even while the parent trading dashboard revalidates every 10s.
const syncPollInterval = (status?: T212SyncStatus) =>
  status?.runs.some(run => activeStatuses[run.status] && run.status !== 'needs_review') ? 2_000 : 60_000;

function useTradingSync() {
  const { mutate: mutateCache } = useSWRConfig();
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  const result = useSWR<T212SyncStatus, HttpError>(tradingSyncUrl, fetcher, {
    refreshInterval: syncPollInterval,
  });
  const seen = useRef<string | null>(null);
  const [financialRefreshError, setFinancialRefreshError] = useState<string | null>(null);
  const ledgerEffects = result.data?.ledger_effects;
  useEffect(() => {
    if (ledgerEffects === undefined || ledgerEffects === seen.current) return;
    const initial = seen.current === null;
    seen.current = ledgerEffects;
    if (initial && ledgerEffects === '0') return;
    let cancelled = false;
    const epoch = getPrivateRequestEpoch();
    setFinancialRefreshError(null);
    void mutateCache(isImportedFinancialCacheKey).catch((error: unknown) => {
      if (!cancelled && isCurrentPrivateRequestEpoch(epoch)) setFinancialRefreshError(`Portfolio data could not be refreshed. Reload to see current data. ${message(error)}`);
    });
    return () => { cancelled = true; };
  }, [ledgerEffects, mutateCache]);
  return { ...result, online, financialRefreshError };
}

export function Trading212SyncSummary() {
  const { data, error, online, financialRefreshError } = useTradingSync();
  const account = data?.accounts.find(item => item.id === data.current_account_id) ?? null;
  const review = data?.review_batches.reduce((total, batch) => total + batch.review_count, 0) ?? 0;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-medium">{account ? `Trading 212 ${account.environment === 'demo' ? 'demo' : 'live'} history` : 'Trading 212 history'}</p>
        <p className="text-xs text-muted-foreground">
          {!online ? 'Offline — sync status is not current.'
            : error ? 'Sync status could not be refreshed.'
            : !data ? 'Loading sync status…'
            : !account ? 'No verified Trading 212 account is connected.'
            : !data.available ? data.unavailable_reason || 'Trading 212 sync is unavailable.'
            : account.schedule_enabled ? `Daily sync ${account.next_run_at && new Date(account.next_run_at) <= new Date() ? 'due now' : `next ${when(account.next_run_at)}`}` : 'Daily sync paused'}
          {review > 0 ? ` · ${review} match${review === 1 ? '' : 'es'} to review` : ''}
          {financialRefreshError && <span role="alert"> · {financialRefreshError}</span>}
        </p>
      </div>
      <Button asChild variant="outline" size="sm"><Link href={setupHref}>Manage sync</Link></Button>
    </div>
  );
}

type ConnectionFence = { account_id: string; connection_generation: string };

function sameConnection(a: ConnectionFence | null, b: ConnectionFence | null) {
  return a !== null && b !== null && a.account_id === b.account_id && a.connection_generation === b.connection_generation;
}

export function Trading212SyncPanel() {
  const { mutate: mutateCache } = useSWRConfig();
  const { data, error, online, mutate, financialRefreshError } = useTradingSync();
  const mounted = useRef(false);
  const submitting = useRef(false);
  const [draft, setDraft] = useState<(ConnectionFence & { enabled: boolean }) | null>(null);
  const [saving, setSaving] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rescanTarget, setRescanTarget] = useState<ConnectionFence | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const account = data?.accounts.find(item => item.id === data.current_account_id) ?? null;
  const connection: ConnectionFence | null = account && data?.connection_generation
    ? { account_id: account.id, connection_generation: data.connection_generation } : null;
  const draftEnabled = draft && sameConnection(draft, connection) ? draft.enabled : null;
  const confirmRescan = sameConnection(rescanTarget, connection);
  const active = data?.runs.find(run => activeStatuses[run.status]) ?? null;
  const stale = !!error || !online;
  const brokerDisabled = !connection || stale || !data?.available || saving || acting !== null;
  const current = (epoch: number) => mounted.current && isCurrentPrivateRequestEpoch(epoch);

  const saveSchedule = async () => {
    if (!draft || draftEnabled === null || brokerDisabled || submitting.current) return;
    submitting.current = true;
    const epoch = getPrivateRequestEpoch();
    setSaving(true);
    setFailure(null);
    try {
      await sendMutateRequest(tradingSyncUrl + '/scheduler', draft, { method: 'PUT' });
      if (!current(epoch)) return;
      await mutate();
      if (!current(epoch)) return;
      setDraft(null);
      setNotice(draftEnabled ? 'Daily sync enabled. The first run is due now and continues if you leave this page.' : 'Future scheduled runs are paused. A run already started will finish.');
    } catch (error: unknown) {
      if (current(epoch) && !(error instanceof Error && error.name === 'AbortError')) {
        setFailure(message(error));
        if ((error as HttpError).error === 'TradingSyncConnectionChanged') await mutate();
      }
    } finally {
      submitting.current = false;
      if (current(epoch)) setSaving(false);
    }
  };
  const requestRun = async (fullHistory: boolean) => {
    const target = fullHistory ? rescanTarget : connection;
    if (!target || !sameConnection(target, connection) || brokerDisabled || submitting.current) return;
    submitting.current = true;
    const epoch = getPrivateRequestEpoch();
    setActing(fullHistory ? 'rescan' : 'sync');
    setFailure(null);
    setRescanTarget(null);
    try {
      await sendMutateRequest(tradingSyncUrl + '/runs', { ...target, full_history: fullHistory });
      if (!current(epoch)) return;
      setNotice(fullHistory ? 'Full-history rescan queued. Existing ledger rows and provenance are retained.' : 'Sync queued. It continues after you close this tab.');
      await mutate();
    } catch (error: unknown) {
      if (current(epoch) && !(error instanceof Error && error.name === 'AbortError')) {
        setFailure(message(error));
        if ((error as HttpError).error === 'TradingSyncConnectionChanged') await mutate();
      }
    } finally {
      submitting.current = false;
      if (current(epoch)) setActing(null);
    }
  };

  return (
    <Card id="t212-history-sync">
      <CardHeader>
        <CardTitle>Live history sync</CardTitle>
        <CardDescription>Imports the connected demo or live account. Demo activity is practice history and is excluded from portfolio totals and taxes. Daily sync runs every 24 hours; you can also sync now or upload a CSV.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!data && !error && <p role="status" className="text-sm text-muted-foreground">Loading live sync status…</p>}
        {!online && <p role="alert" className="text-sm text-red-700 dark:text-red-300">Offline. Broker and review controls are disabled until the connection returns.</p>}
        {error && <p role="alert" className="break-words text-sm text-red-700 dark:text-red-300">Sync status could not be refreshed. Broker controls are disabled until it reconnects. {data ? 'Last loaded status is shown. ' : ''}{message(error)}</p>}
        {data && !data.available && <p className="text-sm text-muted-foreground">{data.unavailable_reason}</p>}
        {account && <div className="space-y-1 text-sm">
          <p>{account.environment === 'demo' ? 'Demo' : 'Live'} account <span className="break-all font-medium">{account.broker_account_id}</span>{account.currency ? ` · ${account.currency}` : ''}</p>
          <p className="text-xs text-muted-foreground">Covered through {when(account.synced_through)} · Last success {when(account.last_success_at)} · {account.backfill_complete ? 'Initial history complete' : `Backfill cursor ${when(account.backfill_cursor)}`}</p>
        </div>}
        {data && draftEnabled === null ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
          <div>
            <p className="text-sm font-medium">Daily (every 24 hours)</p>
            <p className="text-xs text-muted-foreground">{account?.schedule_enabled ? `Next run ${when(account.next_run_at)}` : 'Paused. Enabling starts the first run immediately.'}</p>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={brokerDisabled} onClick={() => { if (connection && account) setDraft({ ...connection, enabled: account.schedule_enabled }); setFailure(null); }}>Manage scheduler</Button>
        </div> : data && <form className="space-y-3 rounded-lg border p-3" onSubmit={event => { event.preventDefault(); void saveSchedule(); }}>
          <div className="flex items-center gap-3">
            <Switch id="t212-daily-sync" checked={draftEnabled ?? false} disabled={brokerDisabled} onCheckedChange={enabled => setDraft(current => current && { ...current, enabled })} />
            <Label htmlFor="t212-daily-sync">Daily (every 24 hours)</Label>
          </div>
          <p className="text-xs text-muted-foreground">Pausing stops future scheduled claims, not a run already started. Saving the same setting keeps its deadline. Downtime creates one catch-up run, not one per missed day.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={brokerDisabled}>{saving ? 'Saving…' : 'Save schedule'}</Button>
            <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => { setDraft(null); setFailure(null); }}>Cancel</Button>
          </div>
        </form>}
        {active && <div role="status" className="space-y-1 rounded-lg border p-3 text-sm">
          <p className="font-medium">{active.status === 'waiting' ? 'Waiting' : active.status === 'needs_review' ? 'Review required' : 'Sync in progress'} · {phaseLabels[active.phase]}</p>
          <p className="text-xs text-muted-foreground">{counts(active)}{active.error_message ? ` · ${active.error_message}` : ''}</p>
          {active.status === 'waiting' && <p className="text-xs text-muted-foreground">Next attempt {when(active.next_attempt_at)}. This does not block trading execution.</p>}
        </div>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={brokerDisabled} onClick={() => void requestRun(false)}>{acting === 'sync' ? 'Queuing…' : 'Sync now'}</Button>
          {confirmRescan
            ? <Button type="button" variant="outline" disabled={brokerDisabled} onClick={() => void requestRun(true)}>{acting === 'rescan' ? 'Queuing…' : 'Confirm rescan'}</Button>
            : <Button type="button" variant="outline" disabled={brokerDisabled} onClick={() => setRescanTarget(connection)}>Rescan all history</Button>}
          <Button type="button" variant="outline" onClick={() => document.getElementById('t212-review-matches')?.scrollIntoView()}>Review matches</Button>
        </div>
        {confirmRescan && <p className="text-xs text-muted-foreground">Rescan reads history again from the beginning without deleting ledger data or resetting provenance. It does not run while another sync is active.</p>}
        {failure && <p role="alert" className="break-words text-sm text-red-700 dark:text-red-300">{failure}</p>}
        {financialRefreshError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{financialRefreshError}</p>}
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {data && data.runs.length > 0 && <ul aria-label="Latest Trading 212 sync runs" className="max-h-72 space-y-2 overflow-y-auto">
          {data.runs.slice(0, 20).map(run => <li key={run.id} className="rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{run.trigger === 'full_history' ? 'Rescan all history' : run.trigger === 'scheduled' ? 'Daily sync' : 'Sync now'}</span>
              <Badge variant="outline">{run.status}</Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{when(run.created_at)} · {counts(run)}</p>
            {run.error_message && <p className="mt-1 break-words text-xs text-red-700 dark:text-red-300">{run.error_message}</p>}
          </li>)}
        </ul>}
        <ReviewMatches accounts={data?.accounts ?? []} batches={data?.review_batches} ledgerEffects={data?.ledger_effects} stale={stale} onApplied={async () => {
          const epoch = getPrivateRequestEpoch();
          await mutate();
          if (current(epoch)) await mutateCache(isImportedFinancialCacheKey);
        }} />
      </CardContent>
    </Card>
  );
}



function ReviewMatches({ accounts, batches, ledgerEffects, stale, onApplied }: {
  accounts: T212SyncAccount[];
  batches: T212SyncStatus['review_batches'] | undefined;
  ledgerEffects?: string;
  stale: boolean;
  onApplied: () => Promise<void>;
}) {
  const [items, setItems] = useState<T212ReviewItem[]>([]);
  const [nextCursors, setNextCursors] = useState<Record<string, number>>({});
  const [draft, setDraft] = useState<ReviewDraft>({ accounts: {}, decisions: {} });
  const [failure, setFailure] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const mounted = useRef(false);
  const submittingRef = useRef(false);
  const listContext = useRef({ batches, accounts });
  listContext.current = { batches, accounts };
  const batchKey = JSON.stringify([batches?.map(b => [b.id, b.review_count, b.account_id]), accounts.map(a => [a.id, a.environment])]);
  const shownThrough = useRef(new Map<string, number>());
  const listGeneration = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    let cancelled = false;
    ++listGeneration.current;
    const epoch = getPrivateRequestEpoch();
    const { batches: currentBatches = [], accounts: currentAccounts } = listContext.current;
    setLoading(true);
    setFailure(null);
    void (async () => {
      const loaded: T212ReviewItem[] = [];
      const cursors: Record<string, number> = {};
      for (const batch of currentBatches) {
        // Refresh pages the owner has already opened, not just the first page;
        // an unrelated import must not erase a decision on a later page.
        let cursor: number | null = 0;
        const through = shownThrough.current.get(batch.id) ?? 0;
        do {
          const page: T212ReviewPage = await fetcher(`${tradingSyncUrl}/reviews?batch_id=${encodeURIComponent(batch.id)}&cursor=${cursor}&limit=50`);
          if (cancelled || !isCurrentPrivateRequestEpoch(epoch)) return;
          loaded.push(...page.items);
          cursor = page.next_cursor;
        } while (cursor !== null && cursor < through);
        if (cursor !== null) cursors[batch.id] = cursor;
      }
      if (cancelled || !mounted.current || !isCurrentPrivateRequestEpoch(epoch)) return;
      setItems(loaded);
      setNextCursors(cursors);
      setDraft(current => retainReviewDraft(current, loaded, currentAccounts));
      for (const id of shownThrough.current.keys()) {
        if (!currentBatches.some(batch => batch.id === id)) shownThrough.current.delete(id);
      }
      setUnavailable(false);
    })().catch((error: unknown) => {
      if (!cancelled && mounted.current && isCurrentPrivateRequestEpoch(epoch) && !(error instanceof Error && error.name === 'AbortError')) {
        setFailure(message(error));
        setUnavailable(true);
      }
    }).finally(() => {
      if (!cancelled && mounted.current && isCurrentPrivateRequestEpoch(epoch)) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [batchKey, ledgerEffects, refreshVersion]);

  const loadMore = async (batchId: string, cursor: number) => {
    if (loading || submittingRef.current) return;
    const epoch = getPrivateRequestEpoch();
    const generation = listGeneration.current;
    const currentList = () => mounted.current && generation === listGeneration.current && isCurrentPrivateRequestEpoch(epoch);
    setLoading(true);
    try {
      const page: T212ReviewPage = await fetcher(`${tradingSyncUrl}/reviews?batch_id=${encodeURIComponent(batchId)}&cursor=${cursor}&limit=50`);
      if (!currentList()) return;
      shownThrough.current.set(batchId, page.items.at(-1)?.row_number ?? cursor);
      setItems(current => [...current, ...page.items.filter(item => !current.some(existing => existing.batch_id === item.batch_id && existing.row_number === item.row_number))]);
      setNextCursors(current => {
        const next = { ...current };
        if (page.next_cursor === null) delete next[batchId];
        else next[batchId] = page.next_cursor;
        return next;
      });
    } catch (error: unknown) {
      if (currentList() && !(error instanceof Error && error.name === 'AbortError')) {
        setFailure(message(error));
        setUnavailable(true);
      }
    } finally {
      if (currentList()) setLoading(false);
    }
  };
  const decisions = Object.values(draft.decisions);
  const selectedCount = decisions.length;
  const acknowledgmentMissing = items.some(item => {
    const choice = draft.decisions[reviewKey(item)];
    if (!choice || choice.action !== 'match_existing') return false;
    const candidate = selectedCandidate(item, draft);
    return !candidate || (candidate.values_differ && !choice.accept_recorded_values);
  });
  const disabled = stale || loading || unavailable || submitting;
  const submit = async () => {
    if (disabled || submittingRef.current || acknowledgmentMissing || selectedCount === 0 || selectedCount > 200) return;
    const epoch = getPrivateRequestEpoch();
    submittingRef.current = true;
    setSubmitting(true);
    setFailure(null);
    try {
      await sendMutateRequest(`${tradingSyncUrl}/reviews`, { decisions });
      if (!mounted.current || !isCurrentPrivateRequestEpoch(epoch)) return;
      setDraft(current => ({ ...current, decisions: {} }));
      await onApplied();
      if (mounted.current && isCurrentPrivateRequestEpoch(epoch)) setRefreshVersion(version => version + 1);
    } catch (error: unknown) {
      if (mounted.current && isCurrentPrivateRequestEpoch(epoch) && !(error instanceof Error && error.name === 'AbortError')) {
        setFailure(message(error));
        if ((error as HttpError).error === 'TradingSyncReviewChanged') setUnavailable(true);
      }
    } finally {
      submittingRef.current = false;
      if (mounted.current && isCurrentPrivateRequestEpoch(epoch)) setSubmitting(false);
    }
  };
  const exact = items.filter(item => {
    const [candidate] = item.candidates;
    return item.candidates.length === 1 && !draft.decisions[reviewKey(item)] && !candidate.values_differ
      && (candidate.import_source === null || candidate.import_source === 'legacy') && canMatch(item, candidate, draft, accounts);
  });
  return (
    <section id="t212-review-matches" aria-label="Trading 212 match review" className="space-y-3">
      <h3 className="text-sm font-medium">Review matches</h3>
      <p className="text-xs text-muted-foreground">Ambiguous historical rows stay unresolved until you explicitly choose. Linking keeps recorded amounts unchanged. Select up to 200 decisions for one confirmation; unselected rows remain unresolved.</p>
      {batches?.map(batch => <p key={batch.id} className="text-xs text-muted-foreground">
        Batch {batch.id} · {counts(batch)}
        {Object.keys(batch.skipped_actions).length > 0 && ` · Skipped actions: ${Object.entries(batch.skipped_actions).map(([action, count]) => `${action} (${count})`).join(', ')}`}
      </p>)}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={disabled || exact.length === 0} onClick={() => {
          setDraft(current => {
            let next = current;
            for (const item of exact) {
              if (Object.keys(next.decisions).length >= 200) break;
              if (canMatch(item, item.candidates[0], next, accounts)) next = chooseReview(item, next, item.candidates[0]);
            }
            return next;
          });
        }}>Select suggested exact legacy matches</Button>
        <Button type="button" size="sm" variant="outline" disabled={loading || submitting} onClick={() => setRefreshVersion(version => version + 1)}>Refresh review</Button>
      </div>
      {loading && <p role="status" className="text-sm text-muted-foreground">Loading match evidence…</p>}
      {!loading && (batches?.length ?? 0) === 0 && <p className="text-sm text-muted-foreground">No pending matches.</p>}
      {items.map(item => {
        const key = reviewKey(item);
        const choice = draft.decisions[key];
        const candidate = selectedCandidate(item, draft);
        const account = accounts.find(account => account.id === item.account_id);
        return <article key={key} className="space-y-3 rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">{item.raw_action} · {item.kind}</p>
            <Badge variant="outline">{item.source === 'trading212_api' ? 'API report' : 'CSV import'}</Badge>
          </div>
          <p className="text-xs text-muted-foreground">{item.reason}{item.raw_id ? ` · Broker ID ${item.raw_id}` : ' · No broker ID'}</p>
          {item.account_locked || item.account_id ? <p className="text-xs text-muted-foreground">Statement account: {account ? tradingAccountLabel(account) : item.account_id ?? 'Unassigned'}</p>
            : <div className="max-w-sm space-y-2">
              <Label htmlFor={`t212-review-account-${key}`}>Account for this statement batch</Label>
              <Select value={reviewAccount(item, draft) ?? 'unassigned'} disabled={disabled} onValueChange={value => setDraft(current => retainReviewDraft({
                ...current, accounts: { ...current.accounts, [item.batch_id]: value === 'unassigned' ? '' : value },
              }, items, accounts))}>
                <SelectTrigger id={`t212-review-account-${key}`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="unassigned">Unassigned — keep unknown ownership</SelectItem>
                  {accounts.filter(account => item.allowed_account_ids.includes(account.id)).map(account => <SelectItem key={account.id} value={account.id}>{tradingAccountLabel(account)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>}
          <div className="grid gap-3 md:grid-cols-2">
            <ValueList title="Incoming native values" values={item.native} />
            {!candidate ? <p className="text-xs text-muted-foreground">Select a candidate to see recorded evidence.</p>
              : candidate.native_source === 'ledger_reconstruction'
                ? <ValueList title="Reconstructed from ledger — no original observation" values={candidate.native} />
                : <div className="space-y-2">{candidate.native.map((observation, index) =>
                  <ValueList key={index} title={`Original broker observation ${index + 1}${observation.raw_id ? ` · ${observation.raw_id}` : ''}${observation.kept_recorded_values ? ' — correction linked without changing recorded amounts' : ''}`} values={observation.native} />
                )}</div>}
          </div>
          {item.candidates.length > 0 && <div className="space-y-2">
            {item.candidates.filter(entry => canMatch(item, entry, draft, accounts)).map(entry => {
              const recorded = accounts.find(account => account.id === entry.account_id);
              return <label key={`${entry.ledger_id}:${entry.evidence_version}`} className="flex items-start gap-2 text-sm">
              <input type="radio" name={`candidate-${key}`} className="mt-1" disabled={disabled} checked={candidate === entry} onChange={() => setDraft(current => chooseReview(item, current, entry))} />
              <span>Same transaction — keep recorded amounts. <CandidateLabel candidate={entry} /> · {entry.account_id ? `Recorded account ${recorded ? tradingAccountLabel(recorded) : entry.account_id}` : 'Recorded account unknown'}</span>
            </label>;
            })}
          </div>}
          {candidate && <details className="text-xs">
            <summary className="cursor-pointer">Compare saved accounting values</summary>
            <div className="mt-2 grid gap-3 md:grid-cols-2">
              <ValueList title="Incoming accounting" values={(item.normalized.event as { value?: Record<string, unknown> } | undefined)?.value ?? {}} />
              <ValueList title="Recorded accounting" values={(candidate.recorded.value as Record<string, unknown> | undefined) ?? {}} />
            </div>
          </details>}
          {candidate?.values_differ && <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" disabled={disabled} checked={choice?.action === 'match_existing' && choice.accept_recorded_values} onChange={event => {
              const checked = event.currentTarget.checked;
              setDraft(current => chooseReview(item, current, candidate, checked));
            }} />
            <span>Keep the recorded amounts. Linking does not overwrite fees, withholding, or other recorded values.</span>
          </label>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={disabled} variant={choice?.action === 'import_new' ? 'default' : 'outline'} onClick={() => setDraft(current => chooseReview(item, current))}>Separate transaction</Button>
            <Button type="button" size="sm" disabled={disabled} variant="outline" onClick={() => setDraft(current => {
              const decisions = { ...current.decisions };
              delete decisions[key];
              return { ...current, decisions };
            })}>Leave unresolved</Button>
          </div>
        </article>;
      })}
      {Object.entries(nextCursors).map(([batchId, cursor]) => <Button key={batchId} type="button" variant="outline" disabled={disabled} onClick={() => void loadMore(batchId, cursor)}>Load more matches · {batchId}</Button>)}
      {failure && <p role="alert" className="break-words text-sm text-red-700 dark:text-red-300">{failure}</p>}
      {acknowledgmentMissing && <p role="status" className="text-xs text-muted-foreground">A selected match has different recorded values. Check its acknowledgment before submitting, or leave it unresolved.</p>}
      {selectedCount > 200 && <p role="alert" className="text-sm">Select at most 200 decisions per confirmation.</p>}
      <Button type="button" disabled={disabled || selectedCount === 0 || selectedCount > 200 || acknowledgmentMissing} onClick={() => void submit()}>{submitting ? 'Saving decisions…' : `Submit ${selectedCount || ''} explicit decisions`}</Button>
    </section>
  );
}

function ValueList({ title, values }: { title: string; values: Record<string, unknown> }) {
  const entries = Object.entries(values).filter(([key]) => key !== 'version');
  return <div className="space-y-1 text-xs">
    <p className="font-medium">{title}</p>
    {entries.length === 0 ? <p className="text-muted-foreground">No values</p> : <dl>
      {entries.map(([key, value]) => <div key={key} className="flex justify-between gap-3"><dt className="text-muted-foreground">{key}</dt><dd className="break-all text-right">{value === null || value === undefined ? '—' : typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : JSON.stringify(value)}</dd></div>)}
    </dl>}
  </div>;
}
function CandidateLabel({ candidate }: { candidate: T212ReviewCandidate }) {
  const attribution = candidate.import_source === 'trading212_api' ? 'Auto-imported' : candidate.import_source === 'statement_csv' ? 'CSV import' : candidate.import_source === 'legacy' ? 'Pre-feature or unknown import time' : 'Unknown provenance';
  return <span>{candidate.kind} {candidate.ledger_id} · {attribution}{candidate.values_differ ? ' · recorded values differ' : ' · exact recorded values'}</span>;
}
