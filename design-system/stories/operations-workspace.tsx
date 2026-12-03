import { createContext, useContext, useReducer, useState } from 'react';
import type { Dispatch, ReactNode } from 'react';
import { Button } from '../src/actions.js';
import { Heading } from '../src/foundations.js';
import { JobStatus, Scheduler } from '../src/operations.js';
import type { JobSnapshot, OperationRequest, OperationTime, ScheduleSettings } from '../src/operations.js';

const initialTime = Date.UTC(2026, 10, 18, 10, 40);
const dateLabel = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
function stamp(ms: number): OperationTime {
  const dateTime = new Date(ms).toISOString();
  return { dateTime, label: `${dateLabel.format(ms)} · ${dateTime.slice(11, 16)} UTC` };
}
const initialJob: JobSnapshot = { state: 'idle', lastSuccess: stamp(Date.UTC(2026, 10, 15, 6)), lastRun: stamp(Date.UTC(2026, 10, 15, 5, 57)) };
const initialSchedule: ScheduleSettings = { enabled: true, frequency: 'daily', timeUtc: '06:00' };

// This local host uses Mondays for weekly runs and the first day for monthly
// runs. The presenter receives the next occurrence, not these fixture rules.
function nextOccurrence(settings: ScheduleSettings, after: number) {
  if (!settings.enabled) return null;
  const candidate = new Date(after);
  const [h, m] = settings.timeUtc.split(':').map(Number);
  candidate.setUTCHours(h, m, 0, 0);
  if (settings.frequency === 'monthly') {
    candidate.setUTCDate(1);
    if (+candidate <= after) candidate.setUTCMonth(candidate.getUTCMonth() + 1);
  } else {
    if (settings.frequency === 'weekly') candidate.setUTCDate(candidate.getUTCDate() + (8 - candidate.getUTCDay()) % 7);
    if (+candidate <= after) candidate.setUTCDate(candidate.getUTCDate() + (settings.frequency === 'weekly' ? 7 : 1));
  }
  return stamp(+candidate);
}

type SaveRequest = { state: 'idle' } | { state: 'pending'; settings: ScheduleSettings } | { state: 'rejected'; message: string };
type ExampleHost = {
  clock: number; job: JobSnapshot; closingPrice: string | null; runRequest: OperationRequest;
  saved: ScheduleSettings; next: OperationTime | null; saveRequest: SaveRequest; owner: boolean; stale: boolean;
};
type HostEvent =
  | { type: 'request-run' | 'records-processed' | 'publish' | 'restore-price' | 'change-member' | 'change-freshness' | 'clear-save-error' }
  | { type: 'answer-run' | 'answer-save'; accept: boolean }
  | { type: 'request-save'; settings: ScheduleSettings };

const initialHost: ExampleHost = {
  clock: initialTime, job: initialJob, closingPrice: null, runRequest: { state: 'idle' },
  saved: initialSchedule, next: nextOccurrence(initialSchedule, initialTime), saveRequest: { state: 'idle' }, owner: true, stale: false,
};

function receive(host: ExampleHost, event: HostEvent): ExampleHost {
  const { job, runRequest, saveRequest, owner, stale } = host;
  switch (event.type) {
    case 'request-run':
      return !owner || job.state === 'running' || runRequest.state === 'pending' ? host : { ...host, runRequest: { state: 'pending' } };
    case 'answer-run': {
      if (runRequest.state !== 'pending') return host;
      if (!event.accept || !owner) return { ...host, runRequest: { state: 'rejected', message: 'The example host declined the request. No new run was started.' } };
      const clock = host.clock + 60000;
      return { ...host, clock, runRequest: { state: 'idle' }, job: { state: 'running', lastRun: stamp(clock), lastSuccess: job.lastSuccess,
        progress: { value: 0, max: 4, label: '0 of 4 records' } } };
    }
    case 'records-processed':
      return job.state !== 'running' ? host : { ...host, job: { ...job, progress: { value: 4, max: 4, label: '4 of 4 records' } } };
    case 'publish': {
      if (job.state !== 'running' || job.progress?.value !== 4) return host;
      const clock = host.clock + 60000;
      return { ...host, clock, job: host.closingPrice === null
        ? { state: 'failed', lastRun: job.lastRun, lastSuccess: job.lastSuccess, error: 'The closing price for the sample holding is missing. Restore the price before restarting.' }
        : { state: 'succeeded', lastRun: job.lastRun, lastSuccess: stamp(clock) } };
    }
    case 'restore-price':
      return { ...host, closingPrice: '€126.1500' };
    case 'request-save':
      return !owner || stale || saveRequest.state === 'pending' ? host : { ...host, saveRequest: { state: 'pending', settings: event.settings } };
    case 'answer-save':
      if (saveRequest.state !== 'pending') return host;
      if (!event.accept || !owner || stale) return { ...host, saveRequest: { state: 'rejected', message: 'The example host rejected the write; the saved schedule did not change.' } };
      return { ...host, saved: saveRequest.settings, next: nextOccurrence(saveRequest.settings, host.clock), saveRequest: { state: 'idle' } };
    case 'clear-save-error':
      return saveRequest.state === 'rejected' ? { ...host, saveRequest: { state: 'idle' } } : host;
    case 'change-member':
      return { ...host, owner: !owner };
    case 'change-freshness':
      return { ...host, stale: !stale };
  }
}

const HostContext = createContext<readonly [ExampleHost, Dispatch<HostEvent>] | null>(null);
export function OperationsWorkspaceProvider({ children }: { children: ReactNode }) {
  const host = useReducer(receive, initialHost);
  return <HostContext.Provider value={host}>{children}</HostContext.Provider>;
}

type ExampleView = { view: 'job' | 'schedule' | 'both' };
function WorkspaceView({ view }: ExampleView) {
  const host = useContext(HostContext);
  if (!host) throw new Error('WorkspaceView requires an operations host.');
  const [{ job, runRequest, closingPrice, saved, next, saveRequest, stale, owner }, dispatch] = host;
  const [draft, setDraft] = useState(saveRequest.state === 'pending' ? saveRequest.settings : saved);
  const showJob = view !== 'schedule', showSchedule = view !== 'job';

  return <div className="story-stack">
    <header><Heading>{view === 'both' ? 'Background jobs' : showJob ? 'Calculation lifecycle' : 'Scheduled calculations'}</Heading>
      <p className="story-caption">Portfolio performance · Local example, 18 November 2026. Requests and worker replies stay in this workspace.</p>
    </header>
    <div className="ds-operations-columns">
      {showJob && <JobStatus title="Saved performance" actionLabel="Refresh performance" job={job} request={runRequest} onRun={() => dispatch({ type: 'request-run' })}
        readOnlyReason={!owner ? 'Only the portfolio owner can start a calculation.' : undefined} />}
      {showSchedule && <Scheduler title="Performance schedule" ownerLabel="the portfolio owner" canManage={owner} stale={stale}
        persisted={saved} draft={draft} lastRun={job.lastRun} nextRun={next} request={saveRequest} onSave={settings => dispatch({ type: 'request-save', settings })}
        onDraftChange={value => { setDraft(value); if (saveRequest.state === 'rejected') dispatch({ type: 'clear-save-error' }); }} />}
    </div>
    <section className="ds-operations-demo" aria-label="Local host controls">
      <Heading level={3}>Local host controls</Heading>
      <p className="ds-operations-note">{showJob ? 'Send a worker reply explicitly; opening this workspace does not start a calculation. ' : ''}
        {showSchedule ? 'This host schedules weekly runs on Monday and monthly runs on the first day, in UTC.' : ''}</p>
      {showJob && <div className="ds-operations-actions">
        {runRequest.state === 'pending' ? <><Button variant="outline" tone="secondary" onClick={() => dispatch({ type: 'answer-run', accept: true })}>Accept run request</Button>
          <Button variant="outline" tone="secondary" onClick={() => dispatch({ type: 'answer-run', accept: false })}>Reject run request</Button></>
        : job.state === 'running' ? <>
          <Button variant="outline" tone="secondary" disabled={job.progress?.value === 4}
            onClick={() => dispatch({ type: 'records-processed' })}>Report records processed</Button>
          <Button variant="outline" tone="secondary" disabled={job.progress?.value !== 4} onClick={() => dispatch({ type: 'publish' })}>Publish worker result</Button></>
        : job.state === 'failed' && closingPrice === null ? <Button variant="outline" tone="secondary" onClick={() => dispatch({ type: 'restore-price' })}>Restore example closing price</Button>
        : <p className="ds-operations-note">{closingPrice === null ? 'No worker reply pending.' : `Restored closing price: ${closingPrice}`}</p>}
      </div>}
      {showSchedule && <div className="ds-operations-actions">
        {saveRequest.state === 'pending' && <><Button variant="outline" tone="secondary" onClick={() => dispatch({ type: 'answer-save', accept: true })}>Accept schedule write</Button>
          <Button variant="outline" tone="secondary" onClick={() => dispatch({ type: 'answer-save', accept: false })}>Reject schedule write</Button></>}
        <Button variant="outline" tone="secondary" disabled={saveRequest.state === 'pending'} onClick={() => dispatch({ type: 'change-freshness' })}>{stale ? 'Read current settings' : 'Use stale settings response'}</Button>
        <Button variant="outline" tone="secondary" disabled={saveRequest.state === 'pending' || runRequest.state === 'pending'} onClick={() => dispatch({ type: 'change-member' })}>{owner ? 'View as another member' : 'Return to owner view'}</Button>
      </div>}
    </section>
  </div>;
}

export function OperationsExample({ view }: ExampleView) {
  const host = useContext(HostContext);
  return host ? <WorkspaceView view={view} /> : <OperationsWorkspaceProvider><WorkspaceView view={view} /></OperationsWorkspaceProvider>;
}

export function OperationsWorkspace() { return <OperationsExample view="both" />; }
