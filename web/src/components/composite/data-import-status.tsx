import { useEffect, useRef, useState, type FormEvent } from 'react';
import useSwr, { useSWRConfig } from 'swr';
import { ArrowClockwiseIcon, CheckCircleIcon, CircleDashedIcon, XCircleIcon, SpinnerGapIcon } from '@phosphor-icons/react';
import { BASE_URL, fetcher, sendMutateRequest } from '@/lib/http';
import useAuth from '@/hooks/useAuth';
import { Role } from '@/types/core';
import { Button, Card, Disclosure, Field, Heading, InlineAlert, MetadataList, Select, Skeleton, StatusBadge, Switch } from '@doughbox/design-system';

interface DataImportStatus {
  source: string;
  available: boolean;
  unavailable_reason: string | null;
  status: string;
  started_at: string | null;
  finished_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  record_count: number;
  latest_record_date: string | null;
  schedule_enabled: boolean;
  schedule_frequency: ScheduleFrequency;
  next_refresh_at: string | null;
}

interface DataImportsResponse {
  sources: DataImportStatus[];
}

type ImportSource = 'polygon' | 'ecb';
type ScheduleFrequency = 'daily' | 'weekly' | 'monthly';
interface ScheduleSettings {
  enabled: boolean;
  frequency: ScheduleFrequency;
}

const frequencyOptions = [
  { value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' },
];

const importsUrl = `${BASE_URL}/data-imports`;
const sources: { source: ImportSource; name: string; description: string }[] = [
  { source: 'polygon', name: 'Polygon stock splits', description: 'Fetch stock-split reference data for imported securities.' },
  { source: 'ecb', name: 'ECB exchange rates', description: 'Fetch shared European Central Bank exchange rates for the instance.' },
];
const affectedEndpoints = [
  'instruments', 'prices', 'portfolio', 'positions', 'past_performance',
  'performance', 'performance_overview', 'timeline', 'taxation',
].map(endpoint => `${BASE_URL}/${endpoint}`);

const errorMessage = (error: unknown): string => {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return 'A network error occurred. Please try again.';
};

const timestamp = (value: string | null) => value ? new Date(value).toLocaleString() : 'Not yet';
const completionIdentity = (status: DataImportStatus) =>
  status.finished_at && (status.status === 'succeeded' || status.status === 'failed')
    ? `${status.started_at}/${status.finished_at}/${status.status}` : null;

const importState = (status: string) => {
  switch (status) {
    case 'running':
      return { label: 'Importing', Icon: SpinnerGapIcon, tone: 'running' } as const;
    case 'succeeded':
      return { label: 'Import succeeded', Icon: CheckCircleIcon, tone: 'success' } as const;
    case 'failed':
      return { label: 'Import failed', Icon: XCircleIcon, tone: 'danger' } as const;
    default:
      return { label: 'Not run', Icon: CircleDashedIcon, tone: 'neutral' } as const;
  }
};

const SchedulerControls = ({ source, name, status, stale, onSave }: {
  source: ImportSource;
  name: string;
  status: DataImportStatus | undefined;
  stale: boolean;
  onSave: (source: ImportSource, settings: ScheduleSettings) => Promise<void>;
}) => {
  const [draft, setDraft] = useState<ScheduleSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const submitting = useRef(false);
  const disabled = stale || !status || saving;

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || disabled || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setFailure(null);
    try {
      await onSave(source, draft);
      setDraft(null);
    } catch (error: unknown) {
      setFailure(errorMessage(error));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  if (!draft) return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">
        {status ? status.schedule_enabled ? `Automatically scheduled (${status.schedule_frequency})` : 'Manual refresh only' : 'Schedule unavailable'}
      </p>
      <Button variant="outline" tone="secondary" size="sm" disabled={disabled} onClick={() => {
        if (!status) return;
        setDraft({ enabled: status.schedule_enabled, frequency: status.schedule_frequency });
        setFailure(null);
      }}>Manage scheduler</Button>
    </div>
  );

  return (
    <form onSubmit={save} aria-label={`${name} scheduler settings`} className="mt-3 space-y-4 rounded-lg border p-3">
      <Switch label="Automatic refresh" checked={draft.enabled} disabled={disabled}
        onChange={event => setDraft({ ...draft, enabled: event.currentTarget.checked })} />
      <Field label="Frequency">
        <Select options={frequencyOptions} value={draft.frequency} disabled={disabled} onValueChange={frequency => {
          if (frequency === 'daily' || frequency === 'weekly' || frequency === 'monthly') setDraft({ ...draft, frequency });
        }} />
      </Field>
      <p className="text-xs text-muted-foreground">
        Settings persist across restarts. Enabling or changing an enabled schedule makes it due on the next scheduler check, within a minute.
        Monthly schedules use calendar months in UTC. Pausing does not cancel a running import.
      </p>
      {failure && <InlineAlert title="Could not save schedule" tone="danger" live="assertive">{failure}</InlineAlert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" busy={saving} busyLabel="Saving schedule…" disabled={disabled}>Save schedule</Button>
        <Button size="sm" variant="outline" tone="secondary" disabled={saving} onClick={() => {
          setDraft(null);
          setFailure(null);
        }}>Cancel</Button>
      </div>
    </form>
  );
};

const ImportSourceCard = ({ source, name, description, status, stale, onImport, onSaveSchedule }: {
  source: ImportSource;
  name: string;
  description: string;
  status: DataImportStatus | undefined;
  stale: boolean;
  onImport: (source: ImportSource) => Promise<void>;
  onSaveSchedule: (source: ImportSource, settings: ScheduleSettings) => Promise<void>;
}) => {
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ message: string; run: string } | null>(null);
  const run = status ? JSON.stringify([
    status.available, status.status, status.started_at, status.finished_at, status.last_error,
  ]) : '';
  const { label, Icon, tone } = importState(pending ? 'running' : status?.status ?? 'never_run');
  const running = status?.status === 'running';
  const active = running || status?.status === 'queued';

  const startImport = async () => {
    if (submitting.current || !status?.available || active || stale) return;
    submitting.current = true;
    setPending(true);
    setFailure(null);
    try {
      await onImport(source);
    } catch (error: unknown) {
      setFailure({ message: errorMessage(error), run });
    } finally {
      submitting.current = false;
      setPending(false);
    }
  };

  return (
    <article className="min-w-0 space-y-3 rounded-lg bg-background p-4" aria-labelledby={`${source}-import-title`}>
      <Heading level={3} id={`${source}-import-title`}>{name}</Heading>
      <p className="text-xs text-muted-foreground">{description}</p>
      {status && <div role="status" aria-label={`${name}: ${pending ? 'Starting import' : label}`}>
        <StatusBadge tone={tone} icon={<Icon className={running || pending ? 'motion-safe:animate-spin' : undefined} />}>
          {pending ? 'Starting import…' : label}
        </StatusBadge>
      </div>}
      {status && <>
          <MetadataList rows={[
            ...(status.schedule_enabled ? [{ id: 'next', term: 'Next scheduled import', value: status.next_refresh_at ? timestamp(status.next_refresh_at) : 'Awaiting scheduler' }] : []),
            { id: 'success', term: 'Last successful import', value: timestamp(status.last_success_at) },
            ...(status.started_at ? [{ id: 'start', term: 'Latest import started', value: timestamp(status.started_at) }] : []),
            ...(!running && !pending && status.finished_at ? [{ id: 'finish', term: 'Latest import finished', value: timestamp(status.finished_at) }] : []),
            { id: 'rows', term: `Stored ${source === 'polygon' ? 'stock-split' : 'exchange-rate'} rows`, value: status.record_count.toLocaleString() },
            { id: 'latest', term: 'Latest stored record', value: status.latest_record_date ?? 'No stored records' },
          ]} />
          {!status.available && <p role="note" className="mt-3 break-words text-xs text-muted-foreground">
            {status.unavailable_reason ?? 'This import is unavailable. Check the server configuration; status updates automatically.'}
            {' '}You can configure its schedule, but imports will not run until the provider is configured and available.
          </p>}
          {status.status === 'failed' && !pending && <Disclosure label="Last recorded error">
            <p className="break-words text-sm text-muted-foreground">{status.last_error ?? 'The latest import failed. Try Refresh now again.'}</p>
          </Disclosure>}
      </>}
      {!status && <InlineAlert title="Source status missing" tone="warning" live="assertive">
        Controls will become available when automatic status updates load it.
      </InlineAlert>}
      {failure?.run === run && <InlineAlert title="Could not start import" tone="danger" live="assertive">{failure.message}</InlineAlert>}
      <Button variant="outline" tone="secondary" size="sm" busy={pending} busyLabel="Starting import…"
        disabled={!status?.available || active || stale} aria-label={`Refresh ${name} now`}
        startIcon={<ArrowClockwiseIcon />} onClick={() => void startImport()}>
        Refresh now
      </Button>
      <SchedulerControls source={source} name={name} status={status} stale={stale} onSave={onSaveSchedule} />
    </article>
  );
};

const AdminDataImportStatusPanel = () => {
  const { mutate: mutateCache } = useSWRConfig();
  const { data, error, isLoading, mutate } = useSwr<DataImportsResponse>(importsUrl, fetcher, {
    refreshInterval: current => current?.sources.some(source => source.status === 'running') ? 2_000 : 60_000,
  });
  const completions = useRef<Map<string, string | null> | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    if (!completions.current) {
      completions.current = new Map(data.sources.map(source => [source.source, completionIdentity(source)]));
      return;
    }
    let finished = false;
    for (const source of data.sources) {
      const completion = completionIdentity(source);
      if (completion && completion !== completions.current.get(source.source)) finished = true;
      if (completion) completions.current.set(source.source, completion);
    }
    if (!finished) return;
    setRefreshError(null);
    void mutateCache(key => {
      // Historical holdings use a tuple key rather than an API URL.
      if (Array.isArray(key)) return key[0] === 'positions';
      if (typeof key !== 'string') return false;
      const path = key.split('?')[0];
      return affectedEndpoints.some(endpoint => path === endpoint || path.startsWith(`${endpoint}/`));
    }).catch((failure: unknown) => {
      setRefreshError(`The import finished, but related portfolio data could not be refreshed. Reload to see current calculations. ${errorMessage(failure)}`);
    });
  }, [data, mutateCache]);

  const startImport = async (source: ImportSource) => {
    try {
      const response = await sendMutateRequest(`${importsUrl}/${source}/refresh`, undefined, { method: 'POST' });
      const updated: DataImportsResponse = await response.json();
      // Concurrent source requests must not overwrite each other's newer status.
      await mutate(current => current ? {
        sources: current.sources.map(item => item.source === source
          ? updated.sources.find(candidate => candidate.source === source) ?? item : item),
      } : updated, { revalidate: false });
    } finally {
      // Also refresh availability after a rejected request (for example, a missing token).
      void mutate().catch(() => undefined);
    }
  };

  const saveSchedule = async (source: ImportSource, settings: ScheduleSettings) => {
    const response = await sendMutateRequest(`${importsUrl}/${source}/scheduler`, settings, { method: 'PUT' });
    const updated: DataImportsResponse = await response.json();
    await mutate(current => current ? {
      sources: current.sources.map(item => item.source === source
        ? updated.sources.find(candidate => candidate.source === source) ?? item : item),
    } : updated, { revalidate: false });
  };

  return (
    <Card aria-label="Reference data imports" className="space-y-3">
      <header className="space-y-2">
        <Heading>Reference data</Heading>
        <p className="text-muted-foreground">Schedule or manually refresh shared stock splits and exchange rates for the instance.</p>
      </header>
      <div className="space-y-3">
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <ArrowClockwiseIcon aria-hidden="true" />
          Status updates automatically · every minute, or every 2 seconds during imports
        </p>
        {error && <InlineAlert title="Import status unavailable" tone="warning" live="assertive">
          {data ? 'Import status could not be refreshed. Last loaded results are shown; refresh and schedule controls are paused while automatic updates reconnect. ' : 'Import status could not be loaded. Retrying automatically. '}{errorMessage(error)}
        </InlineAlert>}
        {refreshError && <InlineAlert title="Could not refresh related data" tone="danger" live="assertive">{refreshError}</InlineAlert>}
        {isLoading && !data && <div role="status" aria-label="Loading reference data import status" className="grid gap-3 sm:grid-cols-2">
          {sources.map(source => <div key={source.source} className="min-w-0 space-y-3 rounded-lg border bg-muted/20 p-3">
            <Skeleton className="h-5 w-2/3" /><Skeleton className="h-4 w-full" /><Skeleton className="h-8 w-1/2" />
          </div>)}
        </div>}
        {data && <div aria-label="Reference data sources" className="grid gap-3 sm:grid-cols-2">
          {sources.map(source => <ImportSourceCard key={source.source} {...source}
            status={data.sources.find(status => status.source === source.source)} stale={!!error} onImport={startImport} onSaveSchedule={saveSchedule} />)}
        </div>}
        <p className="text-xs text-muted-foreground">
          Status persists across restarts and tracks scheduled imports and imports started here or through the API, not CLI housekeeping or implicit exchange-rate fetches.
          Stored counts include all imports. Refreshing reference data does not change price-feed schedules.
        </p>
      </div>
    </Card>
  );
};

export const DataImportStatusPanel = () => {
  const { auth, status } = useAuth();
  return status === 'ready' && auth?.stage === 'authenticated' && auth.user?.role === Role.Admin ? <AdminDataImportStatusPanel /> : null;
};
