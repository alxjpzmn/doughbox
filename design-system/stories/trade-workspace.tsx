import { createContext, useContext, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Disclosure } from '../src/feedback.js';
import { Heading } from '../src/foundations.js';
import { TradeAllocationDiff, TradeDeletionAttestation, TradeProposal } from '../src/trade-review.js';
import type { TradeAllocation, TradeOrder, TradeReviewHandler, TradeReviewRecord, TradeReviewRequest } from '../src/trade-review.js';

const order: TradeOrder = { id: 'L-01', instrument: 'AAPL_US_EQ', side: 'Buy', quantity: '0.5000', limit: '150.0000', currency: 'USD', validity: 'DAY', outcome: 'proposed' };
const snapshot = { available: '2,450.00 EUR', asOf: '20 Nov 2026 · 09:15 UTC' };
const base: TradeReviewRecord = { id: 'DEMO-014', revision: '1', sourceRevision: 'S7', currentSourceRevision: 'S7', environment: 'demo', status: 'pending' };
const before: TradeAllocation = { name: 'Growth v1', targets: [
  { id: 'equity', instrument: 'Global equity ETF', weight: '0.6000', percentage: '60%' },
  { id: 'bonds', instrument: 'European bonds', weight: '0.4000', percentage: '40%' },
] };
const after: TradeAllocation = { name: 'Growth v2', targets: [
  { id: 'equity', instrument: 'Global equity ETF', weight: '0.5500', percentage: '55%' },
  { id: 'bonds', instrument: 'European bonds', weight: '0.4500', percentage: '45%' },
] };
const latest: TradeAllocation = { name: 'Growth v1', targets: [
  { id: 'bonds', instrument: 'European bonds', weight: '0.3750', percentage: '37.50%' },
  { id: 'equity', instrument: 'Global equity ETF', weight: '0.6250', percentage: '62.50%' },
] };

/** Local ledger only. Each write compares the exact reviewed revision after the async boundary. */
function useLedger<T extends TradeReviewRecord>(initial: T, apply: (record: T, request: TradeReviewRequest) => T) {
  const [review, setReview] = useState(initial);
  const ledger = useRef(initial);
  const busy = useRef(false);
  const onAction: TradeReviewHandler = async request => {
    if (busy.current) throw new Error('Another review action is in progress.');
    busy.current = true;
    setReview({ ...ledger.current, inFlight: request.action });
    try {
      await new Promise(resolve => setTimeout(resolve, 180));
      const current = ledger.current;
      if (request.id !== current.id || request.revision !== current.revision || request.sourceRevision !== current.sourceRevision) throw new Error('Review changed.');
      if (request.action !== 'check' && request.action !== 'refresh') {
        if (current.status !== 'pending') throw new Error('Not pending.');
        if (request.action !== 'discard' && current.sourceRevision !== current.currentSourceRevision) throw new Error('Source changed.');
      }
      const next = request.action === 'discard'
        ? { ...current, status: 'discarded' as const, evidence: 'Proposal discarded. No order or configuration change was made.' }
        : apply(current, request);
      ledger.current = { ...next, revision: String(Number(current.revision) + 1) };
    } finally { busy.current = false; setReview(ledger.current); }
  };
  return { review, onAction };
}

function useOutcomeLedger(partial: boolean) {
  const unavailable = useRef(!partial);
  return useLedger<TradeReviewRecord>({ ...base, id: partial ? 'DEMO-015' : 'DEMO-016', status: partial ? 'partial' : 'unknown' }, (review, request) => {
    if (request.action !== 'check') throw new Error('Evidence lookup only.');
    if (unavailable.current) { unavailable.current = false; throw new Error('Example statement unavailable.'); }
    return { ...review, evidence: partial
      ? 'Example broker statement: L-01 accepted, L-02 rejected. The accepted order was not cancelled.'
      : 'Example broker statement: no matching confirmation. The outcome remains unknown; do not resubmit.' };
  });
}

function useTradeLedgers() {
  const pending = useLedger(base, (review, request) => {
    if (request.action !== 'approve-order') throw new Error('No evidence available for this review.');
    return { ...review, status: 'approved', evidence: 'Approval recorded in the demo ledger. No order was submitted.' };
  });
  const partial = useOutcomeLedger(true);
  const unknown = useOutcomeLedger(false);
  const allocation = useLedger({ ...base, id: 'DEMO-017', currentSourceRevision: 'S8', before, saved: latest }, (review, request) => {
    if (request.action === 'refresh') return { ...review, sourceRevision: 'S8', before: review.saved, evidence: 'Source S8 loaded. Review the updated target order and weights.' };
    if (request.action !== 'approve-settings') throw new Error('Settings decision required.');
    return { ...review, status: 'approved', saved: after, evidence: 'Growth v2 saved in the demo ledger. No shares were bought or sold.' };
  });
  const deletion = useLedger<TradeReviewRecord & { investmentEvidence: 'unavailable' | 'empty' }>({ ...base, id: 'DEMO-018', investmentEvidence: 'unavailable' }, (review, request) => {
    if (request.action === 'check') return { ...review, investmentEvidence: 'empty', evidence: 'Example broker statement: all recorded investment quantities are zero. Free Pie cash is not reported.' };
    if (request.action !== 'approve-deletion' || review.investmentEvidence !== 'empty' || !request.investmentsEmptied || !request.cashEmptied) throw new Error('Both owner statements and investment evidence are required.');
    return { ...review, status: 'rejected', evidence: 'Example rejection: residual Pie cash. The Pie was not deleted. Empty it in Trading 212 before preparing a new review.' };
  });
  return { pending, partial, unknown, allocation, deletion };
}
type Ledger<T extends TradeReviewRecord = TradeReviewRecord> = { review: T; onAction: TradeReviewHandler };
type TradeLedgers = {
  pending: Ledger; partial: Ledger; unknown: Ledger;
  allocation: Ledger<TradeReviewRecord & { before: TradeAllocation; saved: TradeAllocation }>;
  deletion: Ledger<TradeReviewRecord & { investmentEvidence: 'unavailable' | 'empty' }>;
};
const TradeContext = createContext<TradeLedgers | null>(null);
export function TradeWorkspaceProvider({ children }: { children: ReactNode }) {
  const ledgers = useTradeLedgers();
  return <TradeContext.Provider value={ledgers}>{children}</TradeContext.Provider>;
}
function useExampleLedgers() {
  const ledgers = useContext(TradeContext);
  if (!ledgers) throw new Error('Trade stories require TradeWorkspaceProvider.');
  return ledgers;
}

export function PendingTradeExample() {
  const { pending } = useExampleLedgers();
  return <TradeProposal {...pending} title="Proposed Apple purchase" note="Limit purchase for the example portfolio." orders={[order]} snapshot={snapshot} />;
}
export function TradeOutcomesExample() {
  const { partial, unknown } = useExampleLedgers();
  return <div className="story-stack"><TradeProposal {...partial} title="Two-order rebalance" snapshot={snapshot}
    orders={[{ ...order, outcome: 'accepted' }, { id: 'L-02', instrument: 'BOND_EU', side: 'Sell', quantity: '1.250000', limit: '98.6200', currency: 'EUR', validity: 'GTC', outcome: 'rejected' }]} />
    <TradeProposal {...unknown} title="Unconfirmed Apple purchase" snapshot={snapshot} orders={[{ ...order, outcome: 'unknown' }]} /></div>;
}
export function AllocationExample() {
  const { allocation } = useExampleLedgers();
  return <TradeAllocationDiff {...allocation} before={allocation.review.before} after={after} />;
}
export function DeletionExample() {
  const { deletion } = useExampleLedgers();
  return <TradeDeletionAttestation {...deletion} name="Income reserve" investmentsEvidence={deletion.review.investmentEvidence} />;
}
export function TradeWorkspace() {
  return <div className="story-stack"><header><Heading>Trading reviews</Heading><p className="story-caption">Example proposals and broker records. Decisions stay in memory; no broker is connected.</p></header>
    <PendingTradeExample />
    <Disclosure label="Broker outcomes"><TradeOutcomesExample /></Disclosure>
    <Disclosure label="Allocation change"><AllocationExample /></Disclosure>
    <Disclosure label="Permanent Pie deletion"><DeletionExample /></Disclosure>
  </div>;
}
