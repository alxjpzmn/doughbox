import { useId, useLayoutEffect, useRef, useState } from 'react';
import { AmbiguityReview } from '../src/ambiguity-review.js';
import type { AmbiguityDecision, AmbiguityEvidence, AmbiguityItem, AmbiguityReviewProps } from '../src/ambiguity-review.js';
import { Button } from '../src/actions.js';
import { MetadataList, StatusBadge } from '../src/feedback.js';
import { Amount, Heading } from '../src/foundations.js';

const incoming: AmbiguityEvidence = {
  reference: 'STMT-261', source: 'Broker statement · CSV import', account: 'Example EUR account',
  instrument: 'European income fund', date: '2026-11-18', gross: '€81.375000', fee: '€1.20', withholding: '€12.206250',
};
const candidate = { ...incoming, reference: 'BOOK-620', source: 'Previously recorded · manual ledger', fee: '€1.00', withholding: '€12.20' };
const alternate = { ...candidate, reference: 'BOOK-621', source: 'Previously recorded · CSV import', fee: '€0.9500', withholding: '€12.210000' };
const initial: AmbiguityItem = {
  batchId: 'NOV-26', rowNumber: 17, version: '1', accountId: 'example-eur', kind: 'Dividend',
  reason: 'The instrument, date and gross dividend agree, but the fee and withholding differ.', incoming, recorded: candidate,
};

type Entry = { evidence: AmbiguityEvidence; brokerReference?: string };
type Session = { item: AmbiguityItem; entries: readonly Entry[]; resolution?: AmbiguityDecision };
export type AmbiguitySession = { session: Session; onApply: AmbiguityReviewProps['onApply']; release: (() => void) | null };

export function useAmbiguitySession(recovery = false): AmbiguitySession {
  const [session, setSession] = useState<Session>(() => ({ item: initial,
    entries: (recovery ? [candidate, alternate] : [candidate]).map(evidence => ({ evidence })) }));
  const store = useRef(session);
  const attempt = useRef(0);
  const [release, setRelease] = useState<(() => void) | null>(null);
  function commit(next: Session) { store.current = next; setSession(next); }
  const onApply: AmbiguityReviewProps['onApply'] = async decision => {
    if (recovery) {
      await new Promise<void>(resolve => setRelease(() => resolve));
      setRelease(null);
      if (++attempt.current === 1) {
        // The review source identifies a different, already existing candidate. No ledger entry changes.
        const current = store.current;
        commit({ ...current, item: { ...current.item, version: '2', recorded: alternate } });
      } else if (attempt.current === 2) { throw new Error('Session write interrupted'); }
    }
    const { item, entries, resolution } = store.current;
    if (resolution || decision.batchId !== item.batchId || decision.rowNumber !== item.rowNumber ||
      decision.version !== item.version || decision.kind !== item.kind || decision.accountId !== item.accountId ||
      decision.incomingReference !== item.incoming.reference || decision.comparedLedgerId !== item.recorded.reference) return 'conflict';
    const next = decision.action === 'match_existing'
      ? entries.map(entry => entry.evidence.reference === decision.comparedLedgerId ? { ...entry, brokerReference: decision.incomingReference } : entry)
      : [...entries, { evidence: { ...item.incoming, reference: 'BOOK-622', source: 'Statement import' }, brokerReference: decision.incomingReference }];
    commit({ item, entries: next, resolution: decision });
    return 'applied';
  };
  return { session, onApply, release };
}

export function AmbiguityWorkspace({ session, onApply, release }: AmbiguitySession) {
  const { item, entries, resolution } = session;
  const receiptTitle = useId();
  const receipt = useRef<HTMLElement>(null);
  const previous = useRef(resolution);
  useLayoutEffect(() => {
    if (resolution && !previous.current) receipt.current?.focus();
    previous.current = resolution;
  }, [resolution]);
  return <div className="story-stack">
    {!resolution ? <AmbiguityReview item={item} onApply={onApply} /> : <section className="ds-ambiguity" aria-labelledby={receiptTitle} ref={receipt} tabIndex={-1}>
      <div className="ds-ambiguity-header"><div><StatusBadge tone="success" size="compact">Decision applied</StatusBadge></div>
        <Heading id={receiptTitle}>Match decision receipt</Heading>
        <p role="status">{resolution.action === 'match_existing'
          ? `${resolution.incomingReference} linked to ${resolution.comparedLedgerId}. No ledger entry was created.`
          : `${resolution.incomingReference} imported as a separate record. ${resolution.comparedLedgerId} is unchanged.`}</p>
        <p className="ds-ambiguity-source">Batch {resolution.batchId} · Row {resolution.rowNumber} · Version {resolution.version}</p></div>
      <div className="ds-ambiguity-pair">{entries.filter(entry => entry.brokerReference || entry.evidence.reference === resolution.comparedLedgerId).map(({ evidence, brokerReference }) => (
        <section key={evidence.reference} className="ds-ambiguity-evidence" aria-label={`Ledger entry ${evidence.reference}`}>
          <header><p className="ds-ambiguity-kicker">Ledger entry</p><Heading level={3}>{evidence.reference}</Heading></header>
          <MetadataList compact rows={[{ id: 'link', term: 'Statement reference', value: brokerReference ?? 'Not linked' },
            { id: 'amount', term: 'Gross amount', value: <Amount value={evidence.gross} /> },
            { id: 'fee', term: 'Fee', value: <Amount value={evidence.fee} /> },
            { id: 'tax', term: 'Withholding', value: <Amount value={evidence.withholding} /> }]} />
        </section>))}</div>
    </section>}
    <p className="story-caption">Session ledger: {entries.length} {entries.length === 1 ? 'entry' : 'entries'} · {resolution ? '0 unresolved rows' : '1 unresolved row'}</p>
    {release && <div><p className="story-caption">The example host is holding the write for inspection.</p>
      <Button variant="outline" tone="secondary" onClick={release}>Continue simulated response</Button></div>}
  </div>;
}
