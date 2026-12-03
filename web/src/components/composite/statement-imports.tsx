import { useEffect, useRef, useState, type FormEvent } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { useLocation } from 'wouter';
import { UploadSimpleIcon } from '@phosphor-icons/react';
import { BASE_URL, fetcher, getPrivateRequestEpoch, isCurrentPrivateRequestEpoch, type HttpError } from '@/lib/http';
import { isImportedFinancialCacheKey } from '@/lib/import-cache';
import { tradingAccountLabel, tradingSyncUrl } from '@/components/composite/trading212-sync';
import type { T212SyncStatus } from '@/types/trading';
import {
  Button, Card, Disclosure, EmptyState, Field, Heading, ImportQueueRow,
  InlineAlert, ScrollArea, Select, StatusBadge,
} from '@doughbox/design-system';

interface StatementImportJob {
  id: string;
  filename: string;
  size_bytes: number;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  queued_at: string;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
  t212_batch_id: string | null;
  inserted_count: number | null;
  matched_count: number | null;
  review_count: number | null;
  skipped_count: number | null;
}

interface StatementImportsResponse {
  jobs: StatementImportJob[];
}

const importsUrl = `${BASE_URL}/statement-imports`;
const maxFileBytes = 25 * 1024 * 1024;
const maxBatchBytes = 100 * 1024 * 1024;
const queuePollInterval = (current?: StatementImportsResponse) =>
  current?.jobs.some(job => job.status === 'queued' || job.status === 'running') ? 2_000 : 60_000;

const errorMessage = (error: unknown) => error && typeof error === 'object' && 'message' in error
  && typeof error.message === 'string' ? error.message : 'A network error occurred. Please try again.';

export const StatementImportsPanel = () => {
  const [, navigate] = useLocation();
  const { mutate: mutateCache } = useSWRConfig();
  const { data, error, isLoading, mutate } = useSWR<StatementImportsResponse, HttpError>(importsUrl, fetcher, {
    refreshInterval: queuePollInterval,
  });
  const sync = useSWR<T212SyncStatus>(tradingSyncUrl, fetcher);
  const input = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const priorEffects = useRef<Map<string, string> | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [accountId, setAccountId] = useState('');
  const [uploading, setUploading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  useEffect(() => {
    if (!data) return;
    const effects = new Map<string, string>();
    for (const job of data.jobs) {
      // Failed jobs can have partial writes. An already-finished T212 job can gain
      // further insertions or matches (including withholding) through remote review.
      if (job.finished_at || job.inserted_count || job.matched_count) {
        effects.set(job.id, JSON.stringify([job.finished_at, job.t212_batch_id, job.inserted_count, job.matched_count]));
      }
    }
    const previous = priorEffects.current;
    priorEffects.current = effects;
    if (!previous || !Array.from(effects).some(([id, effect]) => previous.get(id) !== effect)) return;
    const epoch = getPrivateRequestEpoch();
    setRefreshError(null);
    void mutateCache(isImportedFinancialCacheKey).catch((error: unknown) => {
      if (!mounted.current || !isCurrentPrivateRequestEpoch(epoch)) return;
      setRefreshError(`Import status is current, but portfolio data could not be refreshed. Reload to see current data. ${errorMessage(error)}`);
    });
  }, [data, mutateCache]);

  const upload = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current || !files.length || !data || error) return;
    setFailure(null);
    setNotice(null);
    if (files.length > 100) {
      setFailure('Choose at most 100 files per upload.');
      return;
    }
    const invalid = files.find(file => !/\.(pdf|csv)$/i.test(file.name) || !file.size || file.size > maxFileBytes);
    if (invalid) {
      setFailure(`${invalid.name}: choose a non-empty PDF or CSV file up to 25 MiB.`);
      return;
    }
    // Leave space for multipart headers within the server's request-body limit.
    if (files.reduce((total, file) => total + file.size, 0) > maxBatchBytes - 1024 * 1024) {
      setFailure('This upload is too large. Keep the combined file size below 99 MiB or split it into smaller batches.');
      return;
    }
    submitting.current = true;
    const epoch = getPrivateRequestEpoch();
    setUploading(true);
    try {
      const body = new FormData();
      for (const file of files) body.append('files', file);
      if (accountId) body.append('trading212_account_id', accountId);
      const accepted: StatementImportsResponse = await fetcher(importsUrl, { method: 'POST', body, cache: 'no-store' });
      if (!mounted.current || !isCurrentPrivateRequestEpoch(epoch)) return;
      setFiles([]);
      setAccountId('');
      if (input.current) input.current.value = '';
      setNotice(`${accepted.jobs.length} ${accepted.jobs.length === 1 ? 'file' : 'files'} added to the import queue.`);
      // Do not overwrite a more recent poll with the queued state from the upload response.
      await mutate(current => ({ jobs: [
        ...accepted.jobs.filter(job => !current?.jobs.some(existing => existing.id === job.id)),
        ...current?.jobs ?? [],
      ] }), { revalidate: false });
    } catch (error: unknown) {
      if (!mounted.current || !isCurrentPrivateRequestEpoch(epoch) || (error instanceof Error && error.name === 'AbortError')) return;
      setFailure(`Upload could not be confirmed: ${errorMessage(error)} Check the queue before submitting again.`);
    } finally {
      submitting.current = false;
      if (mounted.current && isCurrentPrivateRequestEpoch(epoch)) {
        setUploading(false);
        void mutate().catch(() => undefined);
      }
    }
  };

  const queued = data?.jobs.filter(job => job.status === 'queued').length ?? 0;
  const running = data?.jobs.filter(job => job.status === 'running').length ?? 0;

  return (
    <div className="mb-6">
      <Button type="button" variant="outline" startIcon={<UploadSimpleIcon size={18} />}
        aria-expanded={expanded} aria-controls="statement-import-section" onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Hide imports' : 'Import'}
      </Button>
      <Card id="statement-import-section" hidden={!expanded} className="mt-4 space-y-4" aria-label="Brokerage statement imports">
      <header className="space-y-2">
        <Heading>Import statements</Heading>
        <p className="ds-muted text-sm">Upload PDF or CSV brokerage statements. Imports run one file at a time, even after you leave this tab.</p>
      </header>
      <div className="space-y-4">
        <form onSubmit={upload} className="space-y-3" aria-label="Upload brokerage statements">
          <div className="space-y-2">
            <Field id="statement-import-files" label="Statement files"
              hint="Up to 100 files, 25 MiB per file, 99 MiB combined per upload. Supported brokers are detected automatically.">
              <div role="group" aria-label="Drop statement files" aria-disabled={uploading}
                className={`rounded-[var(--ds-radius-md)] border-2 border-dashed p-6 text-center transition-colors ${
                  dragging ? 'border-[color:var(--ds-text-action)] bg-[var(--ds-action-tint-primary-hover)]' : 'border-[color:var(--ds-border)] bg-[var(--ds-background-secondary)]'
                } ${uploading ? 'opacity-50' : ''}`}
                onDragEnter={event => {
                  event.preventDefault();
                  if (uploading || !event.dataTransfer.types.includes('Files')) return;
                  dragDepth.current += 1;
                  setDragging(true);
                }}
                onDragOver={event => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = uploading ? 'none' : 'copy';
                }}
                onDragLeave={event => {
                  event.preventDefault();
                  dragDepth.current = Math.max(0, dragDepth.current - 1);
                  if (dragDepth.current === 0) setDragging(false);
                }}
                onDrop={event => {
                  event.preventDefault();
                  dragDepth.current = 0;
                  setDragging(false);
                  if (uploading || event.dataTransfer.files.length === 0) return;
                  setFiles(Array.from(event.dataTransfer.files));
                  if (input.current) input.current.value = '';
                  setFailure(null);
                  setNotice(null);
                }}>
                <UploadSimpleIcon aria-hidden="true" size={28} className="ds-muted mx-auto mb-2" />
                <p className="mb-3 text-sm">{dragging ? 'Drop files here' : 'Drag and drop PDF or CSV files here'}</p>
                <Button type="button" variant="outline" disabled={uploading} aria-describedby="statement-import-files-hint"
                  onClick={() => input.current?.click()}>
                  Choose files
                </Button>
                <input ref={input} id="statement-import-files" type="file" multiple accept=".pdf,.csv" disabled={uploading}
                  className="hidden" tabIndex={-1} aria-describedby="statement-import-files-hint" onChange={event => {
                    setFiles(Array.from(event.target.files ?? []));
                    setFailure(null);
                    setNotice(null);
                  }} />
              </div>
            </Field>
            <Field id="statement-import-account" label="Trading 212 account for these statements"
              hint="Applies only to detected Trading 212 CSVs and must match the account that produced the statements. Other brokers ignore it.">
              <Select value={accountId || 'unassigned'} disabled={uploading} onValueChange={value => setAccountId(value === 'unassigned' ? '' : value)}
                options={[
                  { value: 'unassigned', label: 'Unassigned — review overlapping matches' },
                  ...(sync.data?.accounts ?? []).map(account => ({ value: account.id, label: tradingAccountLabel(account, 'currency unavailable') })),
                ]} />
            </Field>
          </div>
          {files.length > 0 && <ul aria-label="Selected statement files" className="ds-muted max-h-32 overflow-y-auto text-xs">
            {files.map((file, index) => <li className="break-all" key={index}>{file.name} · {(file.size / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KiB</li>)}
          </ul>}
          <Button type="submit" disabled={uploading || !files.length || !data || !!error}
            busy={uploading} busyLabel="Uploading…" startIcon={<UploadSimpleIcon size={18} />}>Upload and queue</Button>
          {uploading && <p role="status" className="ds-muted text-xs">Keep this page open until the upload is confirmed. Imports then continue on the server.</p>}
          {failure && <InlineAlert title="Upload requires attention" tone="danger" live="assertive">{failure}</InlineAlert>}
          {notice && <InlineAlert title={notice} tone="success" live="polite" />}
        </form>
        {error && <InlineAlert title={data ? 'Import status could not be refreshed' : 'Import status could not be loaded'} tone="danger" live="assertive">
          {data ? 'Last loaded results are shown; uploads are paused until status reconnects. ' : 'Retrying automatically. '}{errorMessage(error)}
        </InlineAlert>}
        {refreshError && <InlineAlert title="Portfolio refresh failed" tone="danger" live="assertive">{refreshError}</InlineAlert>}
        {isLoading && !data && <p role="status" className="ds-muted text-sm">Loading import queue…</p>}
        {data && <>
          <div role="status" className="flex flex-wrap gap-2">
            <StatusBadge tone={running ? 'running' : 'neutral'}>{running} importing</StatusBadge>
            <StatusBadge>{queued} queued</StatusBadge>
          </div>
          <p className="ds-muted text-xs">Status updates automatically · every 2 seconds during imports, every minute while idle. Showing all active files and the latest 100 results.</p>
          {data.jobs.length === 0 ? <EmptyState title="No statement imports yet." /> :
            <ScrollArea label="Statement import history" className="max-h-96 overflow-y-auto">
              <ul aria-label="Statement import queue" className="space-y-2">
                {data.jobs.map(job => <ImportQueueRow key={job.id}
                  item={{
                    id: job.id,
                    filename: job.filename,
                    state: job.status,
                    detail: `Queued ${new Date(job.queued_at).toLocaleString()}${job.finished_at ? ` · Finished ${new Date(job.finished_at).toLocaleString()}` : job.started_at ? ` · Started ${new Date(job.started_at).toLocaleString()}` : ''}`,
                    counts: job.t212_batch_id ? {
                      inserted: job.inserted_count ?? 0,
                      matched: job.matched_count ?? 0,
                      review: job.review_count ?? 0,
                      skipped: job.skipped_count ?? 0,
                    } : job.review_count ? { review: job.review_count } : undefined,
                    error: job.error ?? undefined,
                  }}
                  onReview={() => navigate('~/dashboard/trading?section=setup#t212-history-sync')} />)}
              </ul>
            </ScrollArea>}
        </>}
        <Disclosure label="Import notes and partial failures">
          <p>You can add another batch while the queue runs. Queue and results persist across restarts. A failed or interrupted file may have imported some records; review its error before re-uploading. Existing broker importers deduplicate already imported transactions. Files needing interactive confirmation require the CLI. Housekeeping, performance and tax calculations remain separate CLI actions.</p>
        </Disclosure>
      </div>
      </Card>
    </div>
  );
};
