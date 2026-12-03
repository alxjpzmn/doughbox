import { useEffect, useRef, useState } from 'react';
import useSwr, { useSWRConfig } from 'swr';
import { Button, Card, Field, Heading, InlineAlert, JobStatus, MetadataList, RelativeDate, Select, Skeleton, Switch, type JobSnapshot } from '@doughbox/design-system';
import { BASE_URL, fetcher, sendMutateRequest } from '@/lib/http';
import { formatDistanceToNowStrict } from 'date-fns';

interface CalculationStatus {
  source: string;
  status: 'never_run' | 'running' | 'succeeded' | 'failed';
  started_at: string | null;
  finished_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  from_date: string | null;
  until_date: string | null;
  schedule_enabled: boolean;
  schedule_frequency: ScheduleFrequency;
  next_refresh_at: string | null;
}

type CalculationSource = 'performance' | 'taxation';
type ScheduleFrequency = 'daily' | 'weekly' | 'monthly';
interface ScheduleSettings {
  enabled: boolean;
  frequency: ScheduleFrequency;
}
const scheduleFrequencies: Record<ScheduleFrequency, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
};
const frequencyOptions = Object.entries(scheduleFrequencies).map(([value, label]) => ({ value, label }));

const timestamp = (value: string | null) => {
  if (!value) return 'Never';
  const date = new Date(value);
  const exact = date.toLocaleString();
  const difference = date.getTime() - Date.now();
  const relative = Math.abs(difference) < 60_000
    ? difference > 0 ? 'In under a minute' : 'Just now'
    : formatDistanceToNowStrict(date, { addSuffix: true });
  return <RelativeDate dateTime={value} absoluteLabel={exact}>{relative}</RelativeDate>;
};
const completionIdentity = (status: CalculationStatus) =>
  status.finished_at && (status.status === 'succeeded' || status.status === 'failed')
    ? `${status.source}/${status.started_at}/${status.finished_at}/${status.status}` : null;

const operationTime = (dateTime: string | null) => dateTime ? { dateTime, label: new Date(dateTime).toLocaleString() } : null;

function calculationJob(status: CalculationStatus, actionLabel: string): JobSnapshot {
  const times = { lastRun: operationTime(status.started_at), lastSuccess: operationTime(status.last_success_at) };
  if (status.status === 'failed') return { ...times, state: 'failed', error: status.last_error ?? `Try ${actionLabel} again.` };
  return { ...times, state: status.status === 'never_run' ? 'idle' : status.status };
}

const CalculationScheduler = ({ source, status, stale, onSave }: {
  source: CalculationSource;
  status: CalculationStatus | undefined;
  stale: boolean;
  onSave: (settings: ScheduleSettings) => Promise<void>;
}) => {
  const [draft, setDraft] = useState<ScheduleSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const submitting = useRef(false);
  const disabled = stale || !status || saving;
  const name = source === 'performance' ? 'Performance' : 'Taxation';
  const save = async () => {
    if (!draft || disabled || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setFailure(null);
    try {
      await onSave(draft);
      setDraft(null);
    } catch (error: unknown) {
      setFailure(error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
        ? error.message : 'Check your connection and try again.');
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  if (!draft) return (
    <div aria-label={`${name} schedule`} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-medium">{status
          ? status.schedule_enabled
            ? `${scheduleFrequencies[status.schedule_frequency]}${source === 'taxation' ? ' · All history' : ''}`
            : 'Schedule off'
          : 'Schedule unavailable'}</p>
        {status?.schedule_enabled && status.next_refresh_at && <p className="text-xs text-muted-foreground">
          Next run: {new Date(status.next_refresh_at).getTime() <= Date.now()
            ? <time dateTime={status.next_refresh_at} title={new Date(status.next_refresh_at).toLocaleString()}>Due now</time>
            : timestamp(status.next_refresh_at)}
        </p>}
      </div>
      <Button variant="outline" tone="secondary" size="sm" disabled={disabled} onClick={() => {
        if (!status) return;
        setDraft({ enabled: status.schedule_enabled, frequency: status.schedule_frequency });
        setFailure(null);
      }}>Manage scheduler</Button>
    </div>
  );

  return (
    <form aria-label={`${name} scheduler settings`} className="space-y-4 rounded-lg border p-3"
      onSubmit={event => { event.preventDefault(); void save(); }}>
      <Switch label="Automatic refresh" checked={draft.enabled} disabled={disabled}
        onChange={event => setDraft({ ...draft, enabled: event.currentTarget.checked })} />
      <div className="max-w-56">
        <Field label="Frequency">
          <Select options={frequencyOptions} value={draft.frequency} disabled={disabled} onValueChange={frequency => {
            if (frequency === 'daily' || frequency === 'weekly' || frequency === 'monthly') setDraft({ ...draft, frequency });
          }} />
        </Field>
      </div>
      {source === 'taxation' && <p className="text-xs text-muted-foreground">Scheduled runs refresh all history. Selected date ranges remain manual.</p>}
      <p className="text-xs text-muted-foreground">Enabling or changing a schedule makes it due within a minute. Monthly uses calendar months in UTC. Pausing does not cancel a running calculation.</p>
      {failure && <InlineAlert title="Could not save schedule" tone="danger" live="assertive">{failure}</InlineAlert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" busy={saving} busyLabel="Saving schedule…" disabled={disabled}>Save schedule</Button>
        <Button variant="outline" tone="secondary" size="sm" disabled={saving} onClick={() => {
          setDraft(null);
          setFailure(null);
        }}>Cancel</Button>
      </div>
    </form>
  );
};

export const CalculationRefresh = ({ source, fromDate, untilDate }: {
  source: CalculationSource;
  fromDate?: string;
  untilDate?: string;
}) => {
  const { mutate: mutateCache } = useSWRConfig();
  const statusUrl = `${BASE_URL}/${source}/status`;
  const { data: status, error, isLoading, mutate } = useSwr<CalculationStatus>(statusUrl, fetcher, {
    refreshInterval: current => current?.status === 'running' ? 2_000 : 60_000,
  });
  const submitting = useRef(false);
  const completion = useRef<string | null>(null);
  const [pending, setPending] = useState(false);
  const [, refreshRelativeDates] = useState(0);
  const [failure, setFailure] = useState<{ message: string; run: string } | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const run = status ? JSON.stringify([status.status, status.started_at, status.finished_at, status.last_error]) : '';
  const running = status?.status === 'running';
  const buttonLabel = source === 'performance' ? 'Refresh performance' : 'Recalculate taxation';
  const rangeDiffers = source === 'taxation' && status && status.status !== 'never_run'
    && ((status.from_date ?? undefined) !== fromDate || (status.until_date ?? undefined) !== untilDate);
  const matchingFailure = failure?.run === run ? failure.message : null;
  const readOnlyReason = error ? 'Calculation status could not be refreshed. Last loaded status is shown; controls are paused while automatic updates reconnect.' : undefined;

  useEffect(() => {
    const timer = window.setInterval(() => refreshRelativeDates(value => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!status) return;
    const identity = completionIdentity(status);
    if (!identity || completion.current === identity) return;
    // Observe the first completed status too: work may finish while this page is
    // unmounted, or the POST may already return a completed, very short job.
    completion.current = identity;
    setRefreshError(null);
    const endpoints = (source === 'performance'
      ? ['performance_overview', 'performance', 'past_performance', 'portfolio', 'positions']
      : ['taxation']).map(endpoint => `${BASE_URL}/${endpoint}`);
    void mutateCache(key => {
      if (Array.isArray(key)) return source === 'performance' && key[0] === 'positions';
      if (typeof key !== 'string') return false;
      const path = key.split('?')[0];
      if (path === statusUrl || path === `${BASE_URL}/${source}/refresh`) return false;
      return endpoints.some(endpoint => path === endpoint || path.startsWith(`${endpoint}/`));
    }).catch(() => {
      setRefreshError('The calculation finished, but saved results could not be reloaded. Reload this page to see the latest saved data.');
    });
  }, [status, source, statusUrl, mutateCache]);

  const startCalculation = async () => {
    if (submitting.current || !status || running || error) return;
    submitting.current = true;
    setPending(true);
    setFailure(null);
    const params = new URLSearchParams();
    if (source === 'taxation') {
      if (fromDate) params.set('from_date', fromDate);
      if (untilDate) params.set('until_date', untilDate);
    }
    const query = params.toString();
    try {
      const response = await sendMutateRequest(`${BASE_URL}/${source}/refresh${query ? `?${query}` : ''}`, undefined, { method: 'POST' });
      const updated: CalculationStatus = await response.json();
      await mutate(updated, { revalidate: false });
    } catch {
      setFailure({ message: 'Could not start the calculation. Check your connection and sign-in, then try again. If a job was accepted, its recorded status will appear automatically.', run });
    } finally {
      submitting.current = false;
      setPending(false);
      void mutate().catch(() => undefined);
    }
  };

  const saveSchedule = async (settings: ScheduleSettings) => {
    const response = await sendMutateRequest(`${BASE_URL}/${source}/scheduler`, settings, { method: 'PUT' });
    await mutate(await response.json() as CalculationStatus, { revalidate: false });
    void mutate().catch(() => undefined);
  };

  return (
    <Card className="mb-6 space-y-4" aria-label={`${source === 'performance' ? 'Performance' : 'Taxation'} calculation`}>
      <header className="space-y-2">
        <Heading level={2}>{source === 'performance' ? 'Saved performance' : 'Saved taxation'}</Heading>
        <p className="text-muted-foreground">
          {source === 'performance'
            ? 'Update saved returns and portfolio history, including recorded income.'
            : 'Save a fresh tax report for the selected date range.'}
          {' '}Run manually or enable a schedule; navigation only reads saved results.
        </p>
      </header>
      {isLoading && !status && <div role="status" aria-label="Loading calculation status"><Skeleton className="h-6 w-48" /></div>}
      {error && !status && <InlineAlert title="Calculation status unavailable" tone="warning" live="assertive">
        Controls will become available when automatic status updates reconnect.
      </InlineAlert>}
      {status && <JobStatus title="Calculation status" actionLabel={buttonLabel} job={calculationJob(status, buttonLabel)}
        readOnlyReason={readOnlyReason}
        request={pending ? { state: 'pending' } : matchingFailure ? { state: 'rejected', message: matchingFailure } : { state: 'idle' }}
        onRun={() => void startCalculation()} />}
      {status && (source === 'taxation' || (status.finished_at && !running && !pending && status.status !== 'succeeded')) && <MetadataList rows={[
        ...(status.finished_at && !running && !pending && status.status !== 'succeeded'
          ? [{ id: 'finished', term: 'Last run finished', value: timestamp(status.finished_at) }] : []),
        ...(source === 'taxation' ? [{ id: 'range', term: 'Selected range (inclusive UTC)', value:
          !fromDate && !untilDate ? 'All history' : `${fromDate ?? 'Beginning'} → ${untilDate ?? 'Latest'}` }] : []),
        ...(rangeDiffers ? [{ id: 'last-range', term: running ? 'Running range' : 'Last run range', value:
          !status.from_date && !status.until_date ? 'All history' : `${status.from_date ?? 'Beginning'} → ${status.until_date ?? 'Latest'}` }] : []),
      ]} />}
      {refreshError && <InlineAlert title="Could not refresh results" tone="danger" live="assertive">{refreshError}</InlineAlert>}
      {rangeDiffers && running && <p className="text-xs text-muted-foreground">A different range is running. Recalculate this selection after it finishes.</p>}
      <CalculationScheduler source={source} status={status} stale={!!error} onSave={saveSchedule} />
    </Card>
  );
};
