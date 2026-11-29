import { useId } from 'react';
import { Button } from './actions.js';
import { InlineAlert, Progress, StatusBadge } from './feedback.js';
import { Field, Select, Switch, TimeField } from './fields.js';
import { Heading } from './foundations.js';

export type OperationTime = { dateTime: string; label: string };
export type JobSnapshot = {
  lastRun: OperationTime | null;
  lastSuccess: OperationTime | null;
} & (
  | { state: 'idle' | 'succeeded' }
  | { state: 'running'; progress?: { value: number; max: number; label: string } }
  | { state: 'failed'; error: string }
);

const jobStates = {
  idle: { label: 'Not running', tone: 'neutral' }, running: { label: 'Calculating', tone: 'running' },
  succeeded: { label: 'Up to date', tone: 'success' }, failed: { label: 'Failed', tone: 'danger' },
} as const;

function Clock({ stamp, missing }: { stamp: OperationTime | null; missing: string }) {
  return stamp ? <time dateTime={stamp.dateTime}>{stamp.label}</time> : <>{missing}</>;
}

/** Host-owned request state may outlive the page issuing the command. */
export type OperationRequest = { state: 'idle' | 'pending' } | { state: 'rejected'; message: string };

export type JobStatusProps = {
  title: string;
  actionLabel: string;
  job: JobSnapshot;
  /** For example, a stale status read or a host permission restriction. */
  readOnlyReason?: string;
  request: OperationRequest;
  /** Dispatch a run request; publish pending synchronously and then the host response. */
  onRun: () => void;
};

export function JobStatus({ title, actionLabel, job, readOnlyReason, request, onRun }: JobStatusProps) {
  const id = useId();
  const running = job.state === 'running';
  const badge = jobStates[job.state];
  return <section className="ds-operations-panel" aria-labelledby={id}>
    <Heading id={id} level={3}>{title}</Heading>
    <div role="status" aria-atomic="true"><StatusBadge tone={badge.tone}>{badge.label}</StatusBadge></div>
    <dl className="ds-operations-facts">
      <div><dt>Last success</dt><dd><Clock stamp={job.lastSuccess} missing="No successful run recorded" /></dd></div>
      <div><dt>Last run started</dt><dd><Clock stamp={job.lastRun} missing="No run recorded" /></dd></div>
    </dl>
    {job.state === 'running'
      ? <><Progress label="Calculation progress" value={job.progress?.value} max={job.progress?.max} valueLabel={job.progress?.label} />
        <p className="ds-operations-note">Waiting for the worker to publish a result. Progress alone does not update the saved report.</p></>
      : job.state === 'failed'
        ? <InlineAlert title="Calculation failed" tone="danger" live="polite">{job.error} {job.lastSuccess ? 'The last successful report is retained.' : 'No successful report is available yet.'}</InlineAlert>
        : <p className="ds-operations-note">Opening a page reads saved results. It does not recalculate them.</p>}
    {readOnlyReason && <p className="ds-operations-note" id={`${id}-reason`}>{readOnlyReason}</p>}
    {request.state === 'rejected' && !running && <InlineAlert title="Could not confirm the run request" live="assertive" tone="danger">{request.message}</InlineAlert>}
    <Button variant="outline" busy={request.state === 'pending' || running} busyLabel={running ? 'Calculating…' : 'Requesting run…'}
      disabled={!!readOnlyReason} aria-describedby={readOnlyReason ? `${id}-reason` : undefined}
      onClick={() => { if (request.state !== 'pending' && !running && !readOnlyReason) onRun(); }}>{actionLabel}</Button>
  </section>;
}

const frequencies = [
  { value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' },
] as const;
export type ScheduleSettings = { enabled: boolean; frequency: typeof frequencies[number]['value']; timeUtc: string };
export type SchedulerProps = {
  title: string;
  ownerLabel: string;
  canManage: boolean;
  stale: boolean;
  persisted: ScheduleSettings;
  draft: ScheduleSettings;
  lastRun: OperationTime | null;
  /** Next occurrence reported for the persisted settings, never a client prediction. */
  nextRun: OperationTime | null;
  onDraftChange: (draft: ScheduleSettings) => void;
  request: OperationRequest;
  /** Dispatch a save; replace persisted settings only after the host accepts the write. */
  onSave: (draft: ScheduleSettings) => void;
};

export function Scheduler({ title, ownerLabel, canManage, stale, persisted, draft, lastRun, nextRun, request, onDraftChange, onSave }: SchedulerProps) {
  const id = useId();
  const dirty = draft.enabled !== persisted.enabled || draft.frequency !== persisted.frequency || draft.timeUtc !== persisted.timeUtc;
  const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(draft.timeUtc);
  const locked = stale || !canManage || request.state === 'pending';
  const frequencyLabel = frequencies.find(option => option.value === persisted.frequency)!.label;
  function change(next: ScheduleSettings) {
    if (locked) return;
    onDraftChange(next);
  }
  return <form className="ds-operations-panel" aria-labelledby={id} onSubmit={event => {
    event.preventDefault();
    if (!locked && dirty && validTime) onSave(draft);
  }}>
    <header><Heading id={id} level={3}>{title}</Heading><p className="ds-operations-note">Managed by {ownerLabel}</p></header>
    <dl className="ds-operations-facts">
      <div><dt>Saved schedule</dt><dd aria-live="polite">{persisted.enabled ? `${frequencyLabel} at ${persisted.timeUtc} UTC` : 'Paused'}</dd></div>
      <div><dt>Last run started</dt><dd><Clock stamp={lastRun} missing="No run recorded" /></dd></div>
      <div><dt>Next scheduled run</dt><dd>{persisted.enabled ? <Clock stamp={nextRun} missing="Not yet reported" /> : 'Not scheduled'}</dd></div>
    </dl>
    {stale && <InlineAlert title="Settings are stale" tone="warning" live="polite">These are the last known settings. Read current settings before editing.</InlineAlert>}
    {!canManage && <InlineAlert title="View only" tone="info">Only {ownerLabel} can change this schedule.</InlineAlert>}
    <Switch label="Run on a schedule" checked={draft.enabled} disabled={locked} onChange={event => change({ ...draft, enabled: event.currentTarget.checked })} />
    <div className="ds-operations-fields">
      <Field label="Frequency" required><Select value={draft.frequency} options={frequencies} disabled={locked} onValueChange={frequency => {
        if (frequency === 'daily' || frequency === 'weekly' || frequency === 'monthly') change({ ...draft, frequency });
      }} /></Field>
      <Field label="Time (UTC)" required error={validTime ? undefined : 'Enter a UTC time in hours and minutes.'}>
        <TimeField value={draft.timeUtc} step={60} disabled={locked} onChange={event => change({ ...draft, timeUtc: event.currentTarget.value })} />
      </Field>
    </div>
    <p className="ds-operations-note" role="status">{request.state === 'pending' ? 'Saving changes. The saved schedule remains in effect.' : dirty ? 'Unsaved changes. The saved schedule remains in effect.' : 'No unsaved changes.'}</p>
    {request.state === 'rejected' && dirty && <InlineAlert title="Schedule not saved" tone="danger" live="assertive">{request.message} Your changes are still here.</InlineAlert>}
    <div className="ds-operations-actions">
      <Button type="submit" variant="outline" busy={request.state === 'pending'} busyLabel="Saving schedule…" disabled={locked || !dirty || !validTime}>{request.state === 'rejected' && dirty ? 'Retry save' : 'Save schedule'}</Button>
      {dirty && <Button variant="plain" tone="secondary" disabled={locked} onClick={() => change(persisted)}>Discard changes</Button>}
    </div>
  </form>;
}
