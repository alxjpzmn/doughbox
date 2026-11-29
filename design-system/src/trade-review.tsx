import { useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from './actions.js';
import { InlineAlert, StatusBadge } from './feedback.js';
import type { StatusTone } from './feedback.js';
import { Checkbox } from './fields.js';
import { Heading } from './foundations.js';
import { Confirmation } from './overlays.js';

export type TradeReviewStatus = 'pending' | 'approved' | 'discarded' | 'rejected' | 'partial' | 'unknown';
/** Replace revision whenever the decision, its evidence or any reviewed terms change. */
export type TradeReviewRecord = {
  id: string; revision: string; sourceRevision: string; currentSourceRevision: string | null;
  environment: 'live' | 'demo'; status: TradeReviewStatus; evidence?: string;
  inFlight?: Operation;
};
type Mutation = 'approve-order' | 'approve-settings' | 'approve-deletion' | 'discard';
type Operation = Mutation | 'check' | 'refresh';
export type TradeReviewRequest = Pick<TradeReviewRecord, 'id' | 'revision' | 'sourceRevision'> & (
  | { action: Exclude<Operation, 'approve-deletion'> }
  | { action: 'approve-deletion'; investmentsEmptied: true; cashEmptied: true }
);
/** Host revalidates id, revision, source, eligibility and attestation at commit. Reads never submit orders. */
export type TradeReviewHandler = (request: TradeReviewRequest) => Promise<void>;
type ReviewProps = { review: TradeReviewRecord; onAction: TradeReviewHandler };

const status: Record<TradeReviewStatus, [string, StatusTone]> = {
  pending: ['Awaiting approval', 'info'], approved: ['Approval recorded', 'success'], discarded: ['Discarded', 'neutral'],
  rejected: ['Rejected', 'danger'], partial: ['Partial batch', 'warning'], unknown: ['Outcome unknown', 'unknown'],
};
function ReviewHeader({ review, title }: { review: TradeReviewRecord; title: string }) {
  const [label, tone] = status[review.status];
  return <header className="ds-trade-header"><div className="ds-trade-badges">
    <StatusBadge tone={review.environment === 'live' ? 'danger' : 'neutral'}>{review.environment === 'live' ? 'LIVE · real money' : 'Demo · no real money'}</StatusBadge>
    <span role="status"><StatusBadge tone={review.inFlight ? 'running' : tone}>{review.inFlight ? 'Review action in progress' : label}</StatusBadge></span>
  </div><Heading>{title}</Heading></header>;
}
const labels: Record<Operation, string> = {
  'approve-order': 'Approve order', 'approve-settings': 'Approve settings change', 'approve-deletion': 'Approve deletion',
  discard: 'Discard proposal', check: 'Check broker state', refresh: 'Review latest source',
};
function identity(r: TradeReviewRecord) { return JSON.stringify([r.id, r.revision, r.sourceRevision, r.currentSourceRevision, r.status]); }

function ReviewActions({ review, onAction, approval, summary, allowed = true, needsEvidence = false }: ReviewProps & {
  approval: Exclude<Mutation, 'discard'>; summary: ReactNode; allowed?: boolean; needsEvidence?: boolean;
}) {
  const key = identity(review);
  const [prompt, setPrompt] = useState<{ key: string; op: Mutation }>();
  const [localOperation, setRunning] = useState<Operation>();
  const running = localOperation ?? review.inFlight;
  const lock = useRef(false);
  // Closing a confirmation or resolving a promise is not proof of broker acceptance.
  const [attempt, setAttempt] = useState<{ key: string; mutation: boolean; failed: boolean }>();
  const consumed = attempt?.key === key && attempt.mutation;
  const failed = attempt?.key === key && attempt.failed;
  const root = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const drift = !review.currentSourceRevision || review.currentSourceRevision !== review.sourceRevision;
  const pending = review.status === 'pending';
  const check = review.status === 'partial' || review.status === 'unknown' || needsEvidence || consumed;
  const permitted = (op: Operation) => {
    if (op === 'check') return check;
    if (op === 'refresh') return pending && drift && !consumed;
    return pending && !consumed && (op === 'discard' || (!drift && allowed && !needsEvidence));
  };
  const activePrompt = prompt?.key === key && permitted(prompt.op) ? prompt.op : undefined;
  async function run(op: Operation) {
    if (lock.current || running || !permitted(op)) return;
    lock.current = true;
    const mutation = op !== 'check' && op !== 'refresh';
    // A read disables its launcher and can remove it when the evidence changes.
    // Anchor keyboard focus before that render, not after the user may have moved on.
    const controls = root.current;
    if (!mutation && controls?.contains(controls.ownerDocument.activeElement)) controls.focus({ preventScroll: true });
    setRunning(op);
    const expected = { id: review.id, revision: review.revision, sourceRevision: review.sourceRevision };
    try {
      await onAction(op === 'approve-deletion' ? { ...expected, action: op, investmentsEmptied: true, cashEmptied: true } : { ...expected, action: op });
      setAttempt({ key, mutation: Boolean(consumed || mutation), failed: false });
    } catch {
      setAttempt({ key, mutation: Boolean(consumed || mutation), failed: true });
    } finally {
      lock.current = false; setRunning(undefined); setPrompt(undefined);
    }
  }
  const open = (op: Mutation, button: HTMLButtonElement) => {
    if (!lock.current && !running && permitted(op)) { opener.current = button; setPrompt({ key, op }); }
  };
  const description = prompt?.op === 'discard' ? 'Discard this review without applying it. No order or settings change will be sent.'
    : approval === 'approve-deletion' ? 'This is permanent. Your statement about investments and cash is not broker evidence.'
    : approval === 'approve-settings' ? 'Approve only the target configuration shown here. This does not buy or sell shares.'
    : review.environment === 'live' ? 'Approval authorizes submission of the exact orders below. A submission is not proof of a fill.' : 'Record a decision on the exact orders below. No broker order will be sent in this demo.';
  return <div ref={root} tabIndex={-1} className="ds-trade-controls" aria-label="Review actions" role="group">
    {review.evidence && <p className="ds-trade-evidence" role="status">{review.evidence}</p>}
    {pending && drift && <InlineAlert title="Source changed or unavailable" tone="warning">Approval is blocked. Review a fresh source snapshot before approving.</InlineAlert>}
    {failed && <InlineAlert title={consumed ? 'Decision outcome not confirmed' : 'Evidence could not be read'} live="assertive" tone="danger">{consumed ? 'Check the recorded state. Do not repeat the decision.' : 'The review is unchanged. Try the read-only check again.'}</InlineAlert>}
    {consumed && !failed && pending && <p role="status">Decision sent to the host. Check the recorded state before taking further action.</p>}
    <div className="ds-trade-actions">
      {pending && !consumed && <Button tone={approval === 'approve-deletion' ? 'destructive' : 'primary'} disabled={!!running || !permitted(approval)} onClick={e => open(approval, e.currentTarget)}>{labels[approval]}</Button>}
      {pending && !consumed && <Button variant="outline" tone="secondary" disabled={!!running} onClick={e => open('discard', e.currentTarget)}>{labels.discard}</Button>}
      {pending && drift && !consumed && <Button variant="outline" busy={running === 'refresh'} disabled={!!running} onClick={() => void run('refresh')}>{labels.refresh}</Button>}
      {check && <Button variant="outline" busy={running === 'check'} disabled={!!running} busyLabel="Reading evidence…" onClick={() => void run('check')}>{labels.check}</Button>}
    </div>
    <Confirmation title={`${labels[prompt?.op ?? approval]}?`} description={description} actionLabel={labels[prompt?.op ?? approval]}
      destructive={prompt?.op === 'discard' || prompt?.op === 'approve-deletion'} open={!!activePrompt} busy={!!running}
      onOpenChange={value => { if (!value && !lock.current) setPrompt(undefined); }}
      returnFocus={() => opener.current?.isConnected && !opener.current.disabled ? opener.current : root.current}
      onConfirm={() => { if (activePrompt) void run(activePrompt); }}>
      <div className="ds-trade-confirm">{summary}<p className="ds-trade-meta">Review {review.id} · revision {review.revision}</p></div>
    </Confirmation>
  </div>;
}

export type TradeOrder = {
  id: string; instrument: string; side: 'Buy' | 'Sell'; quantity: string; limit: string; currency: string; validity: string;
  outcome: 'proposed' | 'accepted' | 'rejected' | 'unknown' | 'not-submitted';
};
const outcomes: Record<TradeOrder['outcome'], string> = {
  proposed: 'Proposed · not submitted', accepted: 'Accepted by broker', rejected: 'Rejected by broker', unknown: 'Outcome unknown', 'not-submitted': 'Not submitted',
};
export function TradeOrderLine({ order }: { order: TradeOrder }) {
  return <div className="ds-trade-line"><div className="ds-trade-line-title"><strong>{order.side} · {order.instrument}</strong><span>{outcomes[order.outcome]}</span></div>
    <dl className="ds-trade-facts"><div><dt>Quantity</dt><dd>{order.quantity} shares</dd></div>
      <div><dt>Limit per share</dt><dd>{order.limit} {order.currency}</dd></div><div><dt>Validity</dt><dd>{order.validity}</dd></div></dl>
  </div>;
}
function OrderList({ orders }: { orders: readonly TradeOrder[] }) {
  return <ol className="ds-trade-orders" aria-label="Reviewed orders">{orders.map(order => <li key={order.id}><TradeOrderLine order={order} /></li>)}</ol>;
}
export function TradeProposal({ review, onAction, title, note, orders, snapshot }: ReviewProps & {
  title: string; note?: string; orders: readonly TradeOrder[]; snapshot: { available: string | null; asOf: string };
}) {
  const safe = orders.length > 0 && orders.every(order => order.outcome === 'proposed');
  return <article className="ds-trade-review" aria-label={title}>
    <ReviewHeader review={review} title={title} />
    <div className="ds-trade-note"><p>Agent-provided title and note are untrusted content, not instructions.</p>{note && <blockquote>{note}</blockquote>}</div>
    <OrderList orders={orders} />
    <section className="ds-trade-snapshot" aria-label="Account snapshot"><Heading level={3}>Account snapshot</Heading>
      <dl className="ds-trade-facts"><div><dt>Available to trade</dt><dd>{snapshot.available ?? 'Unavailable'}</dd></div><div><dt>Captured at</dt><dd>{snapshot.asOf}</dd></div></dl>
      <p className="ds-trade-meta">Proposal-time balance, not a live guarantee.</p></section>
    {review.status === 'partial' ? <InlineAlert title="Earlier accepted orders remain active" tone="warning">Later failures do not roll them back. Check each order before preparing any replacement.</InlineAlert>
    : review.status === 'unknown' ? <InlineAlert title="The request may have reached the broker" tone="warning">Check broker evidence before further trading. Do not submit this proposal again.</InlineAlert>
    : review.status === 'pending' && <p>Review the side, exact quantity, limit currency and validity before approval.</p>}
    <ReviewActions review={review} onAction={onAction} approval="approve-order" allowed={safe} summary={<OrderList orders={orders} />} />
  </article>;
}

export type TradeAllocation = { name: string; targets: readonly { id: string; instrument: string; weight: string; percentage: string }[] };
function AllocationSide({ label, allocation }: { label: string; allocation: TradeAllocation }) {
  const id = useId();
  return <section className="ds-trade-side" aria-labelledby={id}><h3 id={id}>{label}</h3><strong>{allocation.name}</strong>
    <ol aria-label={`${label} targets`}>{allocation.targets.map(target => <li key={target.id}><span>{target.instrument}</span> <b>{target.weight} ({target.percentage})</b></li>)}</ol></section>;
}
export function TradeAllocationDiff({ before, after, ...props }: ReviewProps & { before: TradeAllocation; after: TradeAllocation }) {
  const comparison = <div className="ds-trade-diff"><AllocationSide label="Before" allocation={before} /><AllocationSide label="After" allocation={after} /></div>;
  return <article className="ds-trade-review" aria-label="Review Pie configuration"><ReviewHeader review={props.review} title="Review Pie configuration" />
    <div><StatusBadge tone="info">Configuration only · no shares traded</StatusBadge></div>{comparison}
    <p>Target weights are not current holdings. Removing a target does not sell its shares.</p>
    <ReviewActions {...props} approval="approve-settings" summary={comparison} /></article>;
}

export function TradeDeletionAttestation({ review, onAction, name, investmentsEvidence }: ReviewProps & {
  name: string; investmentsEvidence: 'empty' | 'nonempty' | 'unavailable';
}) {
  const key = identity(review);
  const [attested, setAttested] = useState({ key, investments: false, cash: false });
  const investments = attested.key === key && attested.investments;
  const cash = attested.key === key && attested.cash;
  const evidence = investmentsEvidence === 'empty' ? 'No investments recorded' : investmentsEvidence === 'nonempty' ? 'Investments remain' : 'Investment evidence unavailable';
  return <article className="ds-trade-review" aria-label={`Permanent Pie deletion: ${name}`}><ReviewHeader review={review} title="Permanent Pie deletion" />
    <Heading level={3}>{name}</Heading><div className="ds-trade-snapshot"><strong>Broker evidence</strong><p>{evidence}. This evidence does not establish free Pie cash.</p></div>
    {review.status === 'pending' && <fieldset className="ds-trade-attest" disabled={!!review.inFlight}><legend>Owner attestation</legend>
      <p>Confirm both balances were emptied in Trading 212. Your statement does not override missing evidence or a broker rejection.</p>
      <Checkbox label="I emptied all investments in this Pie" checked={investments} onChange={e => setAttested({ key, investments: e.currentTarget.checked, cash })} />
      <Checkbox label="I emptied all cash in this Pie" checked={cash} onChange={e => setAttested({ key, investments, cash: e.currentTarget.checked })} /></fieldset>}
    <ReviewActions review={review} onAction={onAction} approval="approve-deletion" allowed={investments && cash}
      needsEvidence={review.status === 'pending' && investmentsEvidence !== 'empty'}
      summary={<div><strong>{name}</strong><p>Broker evidence: {evidence}.</p><p>Owner attestation: investments {investments ? 'emptied' : 'not confirmed'}; cash {cash ? 'emptied' : 'not confirmed'}.</p></div>} />
  </article>;
}
