import { useRef, useState, type FormEvent } from 'react';
import useSwr from 'swr';
import { ArrowClockwiseIcon, CheckCircleIcon, CircleDashedIcon, XCircleIcon, ClockIcon, SpinnerGapIcon } from '@phosphor-icons/react';
import { PriceFeedStatus, PriceQuote, PriceSchedulerSettings, PricingStatus, Role } from '@/types/core';
import { BASE_URL, fetcher, sendMutateRequest } from '@/lib/http';
import useAuth from '@/hooks/useAuth';
import { formatCurrency } from '@/lib/utils';
import { Amount, Button, Card, DataTable, Disclosure, Field, Fieldset, Heading, InlineAlert, MetadataList, StatusBadge, Switch, TextInput, type Column } from '@doughbox/design-system';

const timestamp = (value?: Date | null) => value ? new Date(String(value)).toLocaleString() : 'Not yet';

const marketSources: Record<string, string> = {
  deutsche_boerse: 'Deutsche Börse',
  cboe: 'Cboe Europe',
  euronext: 'Euronext',
};

const sourceLabels: Record<string, string> = {
  ...marketSources,
  execution_fallback: 'Last imported execution',
  legacy_unknown: 'Existing stored price',
  manual: 'Manual override',
  missing: 'Missing',
  unavailable: 'Unavailable',
};

const exchangeNames: Record<string, string> = {
  'DETR-posttrade': 'Xetra',
  'DGAT-posttrade': 'Tradegate',
  'DFRA-posttrade': 'Frankfurt',
  'CBOE-posttrade': 'Cboe Europe',
  'EURONEXT-posttrade': 'Euronext',
};

const quoteColumns: Column<PriceQuote>[] = [
  { key: 'isin', label: 'ISIN', rowHeader: true, value: quote => quote.isin },
  { key: 'price', label: 'EUR price', numeric: true, value: quote =>
    quote.price == null ? 'Unavailable' : <Amount value={formatCurrency(parseFloat(quote.price))} /> },
  { key: 'source', label: 'Source', value: quote => <>
    {sourceLabels[quote.source] ?? quote.source}{quote.venue && ` · ${quote.venue}`}{quote.pinned && ' · Pinned'}
  </> },
  { key: 'asOf', label: 'Trade / valuation time', value: quote =>
    <>{timestamp(quote.as_of)}{quote.older_than_hour && ' · Older than 1h'}</> },
];

const importState = (feed: PriceFeedStatus) => {
  switch (feed.job_status) {
    case 'succeeded':
      return { label: 'Import succeeded', Icon: CheckCircleIcon, tone: 'success' } as const;
    case 'failed':
      return { label: 'Import failed', Icon: XCircleIcon, tone: 'danger' } as const;
    case 'running':
      return { label: 'Importing', Icon: SpinnerGapIcon, tone: 'running' } as const;
    case 'queued':
      return { label: feed.last_error && feed.attempts > 0 ? 'Retry scheduled' : 'Queued', Icon: ClockIcon, tone: 'warning' } as const;
    default:
      return { label: feed.job_status ?? 'Not run', Icon: CircleDashedIcon, tone: 'neutral' } as const;
  }
};

type PriceSchedulerDraft = Omit<PriceSchedulerSettings, 'interval_minutes' | 'worker_concurrency'> & {
  interval_minutes: string;
  worker_concurrency: string;
};

const SchedulerControls = ({ data, disabled, onSave }: {
  data: PricingStatus;
  disabled: boolean;
  onSave: (settings: PriceSchedulerSettings) => Promise<boolean>;
}) => {
  const [draft, setDraft] = useState<PriceSchedulerDraft | null>(null);
  const selected = data.feeds.filter(feed => feed.enabled);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) return;
    if (await onSave({ ...draft, interval_minutes: Number(draft.interval_minutes), worker_concurrency: Number(draft.worker_concurrency) })) setDraft(null);
  };

  if (!draft) return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
      <p className="text-sm text-muted-foreground">{selected.length} of {data.feeds.length} exchanges selected · worker limit {data.worker_concurrency} per process</p>
      <Button variant="outline" tone="secondary" size="sm" disabled={disabled} onClick={() => {
        setDraft({
          enabled: data.enabled,
          interval_minutes: String(data.interval_minutes),
          worker_concurrency: String(data.worker_concurrency),
          feeds: selected.map(feed => feed.feed),
        });
      }}>Manage scheduler</Button>
    </div>
  );

  return (
    <form onSubmit={save} aria-label="Price scheduler settings" className="space-y-4 rounded-lg border p-4">
      <Switch label="Automatic refresh" checked={draft.enabled} disabled={disabled}
        onChange={event => setDraft({ ...draft, enabled: event.currentTarget.checked })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Interval (minutes)" required>
          <TextInput type="number" min={1} max={1440} step={1} disabled={disabled}
            value={draft.interval_minutes} onChange={event => setDraft({ ...draft, interval_minutes: event.currentTarget.value })} />
        </Field>
        <Field label="Concurrent import workers" required>
          <TextInput type="number" min={1} max={4} step={1} disabled={disabled}
            value={draft.worker_concurrency} onChange={event => setDraft({ ...draft, worker_concurrency: event.currentTarget.value })} />
        </Field>
      </div>
      <Fieldset legend="Automatically refreshed exchanges" disabled={disabled}>
        <div className="grid gap-3 sm:grid-cols-2">
          {data.feeds.map(feed => <Switch key={feed.feed} label={exchangeNames[feed.feed] ?? feed.feed}
            checked={draft.feeds.includes(feed.feed)} onChange={event => {
              const checked = event.currentTarget.checked;
              setDraft(current => current && ({
                ...current,
                feeds: checked ? [...current.feeds, feed.feed] : current.feeds.filter(key => key !== feed.feed),
              }));
            }} />)}
        </div>
      </Fieldset>
      <p className="text-xs text-muted-foreground">
        Settings persist across restarts and apply without restarting the server.
        Enabling queues selected exchanges immediately. Pausing leaves queued and running imports unchanged.
        Worker limits apply per process within two seconds. Lowering the limit lets active imports finish before new work starts.
      </p>
      {draft.enabled && draft.feeds.length === 0 && <InlineAlert title="Select at least one exchange to enable automatic refresh" tone="warning" live="polite" />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={disabled || (draft.enabled && draft.feeds.length === 0)}>Save schedule</Button>
        <Button size="sm" variant="outline" tone="secondary" disabled={disabled} onClick={() => setDraft(null)}>Cancel</Button>
      </div>
    </form>
  );
};

const importActive = (feed: PriceFeedStatus) => feed.job_status === 'queued' || feed.job_status === 'running';

const ExchangeImportStatus = ({ feed, controls, expandError, disabled, onAction }: {
  feed: PriceFeedStatus;
  controls: boolean;
  expandError: boolean;
  disabled: boolean;
  onAction: (feed: string, action: 'refresh' | 'reset') => Promise<boolean>;
}) => {
  const name = exchangeNames[feed.feed] ?? feed.feed;
  const { label, Icon, tone } = importState(feed);
  const [confirmReset, setConfirmReset] = useState(false);

  return (
    <article aria-label={`${name} import status`} className="min-w-0 space-y-3 rounded-lg bg-background p-4">
      <header className="space-y-1">
        <Heading level={3}>{name}</Heading>
        <p className="break-all font-mono text-xs text-muted-foreground">{feed.feed}</p>
        <p className="text-xs text-muted-foreground">{feed.scheduled ? 'Automatically scheduled' : feed.enabled ? 'Selected · scheduler paused' : 'Manual refresh only'}</p>
      </header>
      <StatusBadge tone={tone} icon={<Icon className={feed.job_status === 'running' ? 'motion-safe:animate-spin' : undefined} />}>
        {label}
      </StatusBadge>
      <MetadataList rows={[
        { id: 'last', term: 'Last successful import', value: timestamp(feed.last_success_at) },
        ...(feed.job_status ? [{ id: 'job', term: `Latest job${feed.attempts > 0 ? ` · attempt ${feed.attempts}` : ''}`, value: `${feed.files_processed.toLocaleString()} batches` }] : []),
        ...(feed.scheduled ? [{ id: 'next', term: 'Next scheduled import', value: timestamp(feed.next_refresh_at) }] : []),
      ]} />
      {feed.last_error && <Disclosure open={expandError} label="Last recorded error">
        <p className="whitespace-pre-wrap break-words text-muted-foreground">{feed.last_error}</p>
      </Disclosure>}
      {controls && <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" tone="secondary" size="sm" disabled={disabled || importActive(feed)} aria-label={`Refresh ${name} now`}
          startIcon={<ArrowClockwiseIcon />} onClick={() => onAction(feed.feed, 'refresh')}>Refresh now</Button>
        <Button variant="outline" tone="destructive" size="sm" disabled={disabled || confirmReset}
          aria-label={`Reset ${name} import`} onClick={() => setConfirmReset(true)}>Reset import</Button>
      </div>}
      {controls && confirmReset && <div role="group" aria-label={`${name} reset confirmation`}>
        <InlineAlert title={`Replace the current ${name} run?`} tone="warning">
          <p>Completed checkpoints, stored prices, manual pins and job history are kept. A queued or running job will be retired.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" tone="destructive" disabled={disabled} aria-label={`Confirm reset for ${name}`} onClick={async () => {
              if (await onAction(feed.feed, 'reset')) setConfirmReset(false);
            }}>Confirm reset</Button>
            <Button size="sm" variant="outline" tone="secondary" disabled={disabled} onClick={() => setConfirmReset(false)}>Cancel reset</Button>
          </div>
        </InlineAlert>
      </div>}
    </article>
  );
};

export const PriceStatus = ({ controls = false }: { controls?: boolean }) => {
  const { auth, status } = useAuth();
  const isAdmin = status === 'ready' && auth?.stage === 'authenticated' && auth.user?.role === Role.Admin;
  const canManage = controls && isAdmin;
  const { data, error, mutate } = useSwr<PricingStatus>(`${BASE_URL}/prices`, fetcher, {
    refreshInterval: status => status?.feeds.some(importActive) ? 2_000 : 60_000,
  });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string } | null>(null);
  const submitting = useRef(false);

  const submit = async (url: string, method: 'POST' | 'PUT', message: string, settings?: PriceSchedulerSettings): Promise<boolean> => {
    if (!canManage || submitting.current) return false;
    submitting.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const response = await sendMutateRequest(url, settings, { method });
      const updated: PricingStatus = await response.json();
      await mutate(updated, { revalidate: false });
      setFeedback({ error: false, message });
      return true;
    } catch (failure) {
      const message = failure && typeof failure === 'object' && 'message' in failure && typeof failure.message === 'string'
        ? failure.message : 'Price controls could not be updated. Status updates automatically; try again after it reconnects.';
      setFeedback({ error: true, message });
      return false;
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  if (!data && !error) return null;

  const automatic = data?.quotes.filter(quote => marketSources[quote.source] != null && quote.price != null).length ?? 0;
  const missing = data?.quotes.filter(quote => quote.price == null).length ?? 0;
  const older = data?.quotes.filter(quote => quote.older_than_hour).length ?? 0;

  return (
    <Card className="space-y-4">
      <header className="space-y-2">
        <Heading>Instrument prices</Heading>
        {error ? <InlineAlert title="Price status unavailable" tone="warning" live="polite">
          {data ? 'Price status could not be refreshed. Last loaded results are shown; retrying automatically.' : 'Price refresh status could not be loaded. Retrying automatically.'}
        </InlineAlert> : <p className="text-muted-foreground">{data?.enabled
          ? `Automatic refresh every ${data.interval_minutes} minutes`
          : 'Automatic refresh is paused.'}</p>}
      </header>
      {data && <div className="space-y-3">
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <ArrowClockwiseIcon aria-hidden="true" />
          Status updates automatically · every minute, or every 2 seconds during imports
        </p>
        {canManage && <>
          <SchedulerControls data={data} disabled={busy || !!error} onSave={settings =>
            submit(`${BASE_URL}/prices/scheduler`, 'PUT', 'Scheduler settings saved.', settings)} />
          <Button variant="outline" tone="secondary" size="sm" disabled={busy || !!error || !data.feeds.some(feed => feed.enabled) || data.feeds.some(feed => feed.enabled && importActive(feed))}
            startIcon={<ArrowClockwiseIcon />}
            onClick={() => submit(`${BASE_URL}/prices/refresh`, 'POST', 'Refresh queued for selected exchanges. Existing work and retry backoff are preserved.')}>
            Refresh selected exchanges now
          </Button>
        </>}
        {!canManage && <p className="text-sm text-muted-foreground">Shared feed status is read-only here. Administrators manage instance refresh jobs in Users &amp; instance. Your instrument names and manual prices remain editable in Instruments.</p>}
        {busy && <p role="status" className="text-sm text-muted-foreground">Updating price controls…</p>}
        {feedback && <InlineAlert title={feedback.error ? 'Price controls not updated' : 'Price controls updated'}
          tone={feedback.error ? 'danger' : 'success'} live={feedback.error ? 'assertive' : 'polite'}>{feedback.message}</InlineAlert>}
        <p className="text-sm text-muted-foreground">
          {automatic} of {data.quotes.length} holdings use delayed market prices
          {older > 0 && ` · ${older} prices older than one hour`}
          {missing > 0 && ` · ${missing} missing prices`}
        </p>
        <div aria-label="Exchange imports" className="grid gap-3 sm:grid-cols-2">
          {data.feeds.map(feed => <ExchangeImportStatus key={feed.feed} feed={feed} controls={canManage} expandError={isAdmin} disabled={busy || !!error} onAction={(key, action) =>
            submit(`${BASE_URL}/prices/feeds/${encodeURIComponent(key)}/${action}`, 'POST',
              action === 'reset' ? `${exchangeNames[key] ?? key}: fresh attempt queued; completed checkpoints and prices are kept.` : `${exchangeNames[key] ?? key}: refresh queued.`)} />)}
        </div>
        <p className="text-xs text-muted-foreground">A successful import means the refresh completed; price coverage still varies by instrument.</p>
        <Disclosure label="Holding price sources and timestamps">
          <DataTable label="Holding price sources and timestamps" columns={quoteColumns}
            rows={data.quotes} rowKey={quote => quote.isin} />
        </Disclosure>
        <p className="text-xs text-muted-foreground">
          Market reports are delayed; a 30-minute refresh can leave prices approximately 45 minutes behind the market.
          Price age includes nights, weekends and market holidays. These are not live quotes or official closing prices.
        </p>
      </div>}
    </Card>
  );
};
