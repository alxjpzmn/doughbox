import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from './actions.js';
import { InlineAlert, StatusBadge } from './feedback.js';
import { Checkbox, Fieldset, Radio } from './fields.js';
import { Amount, Heading } from './foundations.js';

/** Formatted source values. Unknown data should be labelled, not replaced by zero. */
export type AmbiguityEvidence = Readonly<{
  reference: string; source: string; account: string; instrument: string; date: string;
  gross: string; fee: string; withholding: string;
}>;
export type AmbiguityItem = Readonly<{
  batchId: string; rowNumber: number; version: string; accountId: string | null;
  kind: string; reason: string; incoming: AmbiguityEvidence; recorded: AmbiguityEvidence;
}>;
export type AmbiguityDecision = Pick<AmbiguityItem, 'batchId' | 'rowNumber' | 'version' | 'accountId' | 'kind'> & {
  incomingReference: string; comparedLedgerId: string;
} & ({ action: 'match_existing'; acceptRecordedValues: true } | { action: 'import_new'; confirmSeparate: true });
export type AmbiguityReviewProps = {
  item: AmbiguityItem;
  /** Atomically check the row/version and target before writing. On conflict, publish current evidence; reject failed writes. */
  onApply: (decision: AmbiguityDecision) => Promise<'applied' | 'conflict'>;
};

const facts = [ ['account', 'Account'], ['instrument', 'Instrument'], ['date', 'Event date'],
  ['gross', 'Gross amount'], ['fee', 'Fee'], ['withholding', 'Withholding'] ] as const;
function sameRecord(a: AmbiguityEvidence, b: AmbiguityEvidence) {
  return a === b || (a.reference === b.reference && a.source === b.source && facts.every(([key]) => a[key] === b[key]));
}
function sameReview(a: AmbiguityItem, b: AmbiguityItem) {
  return a === b || (a.batchId === b.batchId && a.rowNumber === b.rowNumber && a.version === b.version &&
    a.kind === b.kind && a.reason === b.reason && a.accountId === b.accountId &&
    sameRecord(a.incoming, b.incoming) && sameRecord(a.recorded, b.recorded));
}

function Evidence({ title, record, other }: { title: string; record: AmbiguityEvidence; other: AmbiguityEvidence }) {
  const heading = useId();
  return <section className="ds-ambiguity-evidence" aria-labelledby={heading}>
    <header><p className="ds-ambiguity-kicker">{title}</p><Heading level={3} id={heading} aria-label={`${title}: ${record.reference}`}>{record.reference}</Heading>
      <p className="ds-ambiguity-source">{record.source}</p></header>
    <dl>{facts.map(([key, label]) => <div key={key} data-different={record[key] !== other[key] || undefined}>
      <dt>{label}{record[key] !== other[key] && <span className="ds-ambiguity-difference">Differs</span>}</dt>
      <dd>{key === 'fee' || key === 'withholding' || key === 'gross' ? <Amount value={record[key]} /> : record[key]}</dd>
    </div>)}</dl>
  </section>;
}

type Phase = 'idle' | 'cancelled' | 'pending' | 'failed' | 'conflict' | 'applied';

/** Reviews one possible pair. Merely opening it (or inspecting a replacement) never selects a match. */
export function AmbiguityReview({ item, onApply }: AmbiguityReviewProps) {
  const id = useId();
  const header = useRef<HTMLElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  const currentButton = useRef<HTMLButtonElement>(null);
  const locked = useRef(false);
  const [reviewed, setReviewed] = useState(item);
  const [choice, setChoice] = useState<AmbiguityDecision['action'] | null>(null);
  const [ack, setAck] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const changed = !sameReview(item, reviewed);
  const stale = changed || phase === 'conflict';
  const pending = phase === 'pending';
  const done = phase === 'applied';
  const disabled = pending || done || stale;
  const target = `${reviewed.incoming.reference} and ${reviewed.recorded.reference}`;
  const same = choice === 'match_existing';
  useLayoutEffect(() => {
    if (phase === 'failed' && !stale) submit.current?.focus();
    else if (phase === 'cancelled' && !stale) first.current?.focus();
    else if (phase === 'applied' || phase === 'conflict' || (changed && !pending)) (currentButton.current ?? header.current)?.focus();
  }, [phase, stale, changed, pending]);

  function choose(value: AmbiguityDecision['action']) {
    if (disabled) return;
    setChoice(value); setAck(false); setPhase('idle');
  }
  async function apply() {
    if (locked.current || disabled || !choice || !ack) return;
    locked.current = true; setPhase('pending');
    const {batchId, rowNumber, version, accountId, kind} = reviewed;
    const identity = { batchId, rowNumber, version, accountId, kind, incomingReference: reviewed.incoming.reference,
      comparedLedgerId: reviewed.recorded.reference };
    try {
      const result = await onApply(choice === 'match_existing' ? { ...identity, action: choice, acceptRecordedValues: true }
        : { ...identity, action: choice, confirmSeparate: true });
      setPhase(result === 'applied' ? 'applied' : 'conflict');
    } catch { setPhase('failed'); }
    finally { locked.current = false; }
  }
  return <section className="ds-ambiguity" aria-labelledby={id}>
    <header ref={header} tabIndex={-1} className="ds-ambiguity-header"><div className="ds-ambiguity-meta"><p className="ds-ambiguity-kicker">Match review</p>
      <StatusBadge size="compact" tone={done ? 'success' : 'warning'}>{done ? 'Resolved' : 'Needs decision'}</StatusBadge></div>
      <Heading id={id}>Review an ambiguous match</Heading>
      <p className="ds-ambiguity-reason">{reviewed.reason}</p>
      <p className="ds-ambiguity-source">{reviewed.kind} · Batch {reviewed.batchId} · Row {reviewed.rowNumber} · Version {reviewed.version}</p>
    </header>
    <div className="ds-ambiguity-pair">
      <Evidence title="Incoming record" record={reviewed.incoming} other={reviewed.recorded} />
      <Evidence title="Recorded candidate" record={reviewed.recorded} other={reviewed.incoming} />
    </div>
    {done && <InlineAlert title="Decision applied" tone="success" live="polite">{same
      ? `${reviewed.incoming.reference} linked to ${reviewed.recorded.reference}. Recorded accounting was retained.`
      : `${reviewed.incoming.reference} imported separately from ${reviewed.recorded.reference}.`}</InlineAlert>}
    {!pending && stale && <InlineAlert title="Evidence changed" tone="warning" live="polite">
      The comparison for {target} is no longer current. {changed ? 'Review the current evidence before making another decision.' : 'Waiting for the host to load current evidence.'}
    </InlineAlert>}
    {!pending && changed && <div><Button ref={currentButton} variant="outline" onClick={() => {
      setReviewed(item); setChoice(null); setAck(false); setPhase('idle'); header.current?.focus();
    }}>Review current evidence</Button></div>}
    {!done && <>
      <Fieldset className="ds-ambiguity-options" legend="How should this row be recorded?" disabled={disabled}>
        <Radio ref={first} name={`${id}-decision`} label="Same transaction" description={`Link to ${reviewed.recorded.reference}. Do not create another entry.`}
          checked={same} onChange={() => choose('match_existing')} />
        <Radio name={`${id}-decision`} label="Separate record" description={`Import ${reviewed.incoming.reference} as a new entry. Leave the candidate untouched.`}
          checked={choice === 'import_new'} onChange={() => choose('import_new')} />
      </Fieldset>
      <div className="ds-ambiguity-confirm"><p>Linking retains recorded accounting values. It never overwrites fees or withholding. Unselected rows remain unresolved.</p>
        <Checkbox label={choice === 'import_new' ? 'Create a separate ledger entry' : 'Keep recorded amounts'}
          disabled={disabled || !choice} checked={ack} onChange={event => setAck(event.target.checked)} /></div>
      {phase === 'failed' && !stale && <InlineAlert title="Decision could not be applied" tone="danger" live="assertive">
        Your choice for {target} is still here. Retry this decision or cancel to leave the row unresolved.
      </InlineAlert>}
      {pending && <p className="ds-ambiguity-source" role="status">Applying your decision for {target}…</p>}
      {phase === 'cancelled' && !stale && <p className="ds-ambiguity-source" role="status">Decision cancelled. {reviewed.incoming.reference} remains unresolved.</p>}
      <div className="ds-ambiguity-actions"><Button ref={submit} busy={pending} busyLabel="Applying decision…" disabled={disabled || !choice || !ack} onClick={apply}>
        {phase === 'failed' ? 'Retry decision' : 'Submit explicit decision'}</Button>
        <Button variant="plain" tone="secondary" disabled={disabled || !choice} onClick={() => {
          setChoice(null); setAck(false); setPhase('cancelled');
        }}>Cancel decision</Button></div>
    </>}
  </section>;
}
