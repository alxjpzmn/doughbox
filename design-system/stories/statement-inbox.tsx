import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Disclosure, FileUploader, Heading, ImportQueueRow, ImportReviewTable, MetadataList } from '../src/index.js';
import type { ImportReviewChange, ImportReviewRecord } from '../src/index.js';
import { AmbiguityWorkspace, useAmbiguitySession } from './ambiguity-workspace.js';
import type { AmbiguitySession } from './ambiguity-workspace.js';

const statement: readonly ImportReviewRecord[] = [
  { id: 'dividend', name: 'Global equity dividend', reference: 'STMT-248', importedDate: '2026-11-18', amount: '€18.687500',
    candidate: { reference: 'BOOK-544', amount: '€18.69' } },
  { id: 'interest', name: 'Cash interest', reference: 'STMT-247', importedDate: '2026-11-17', amount: '€0.00' },
  { id: 'coupon', name: 'European bond coupon', reference: 'STMT-246', importedDate: '2026-11-16', amount: '€32.40',
    candidate: { reference: 'BOOK-541', amount: '€32.40' } },
  { id: 'custody', name: 'Custody fee', reference: 'STMT-245', importedDate: '2026-11-15', amount: '−€3.50' },
  { id: 'distribution', name: 'US equity distribution', reference: 'STMT-244', importedDate: '2026-11-14', amount: 'US$20.1250',
    candidate: { reference: 'BOOK-536', amount: 'US$20.12' } },
];

type StatementLedger = {
  applied: ReadonlyMap<string, ImportReviewChange>;
  onApply: (changes: readonly ImportReviewChange[]) => Promise<void>;
};

export function useStatementLedger(): StatementLedger & { ambiguity: AmbiguitySession } {
  const ambiguity = useAmbiguitySession();
  const [applied, setApplied] = useState<ReadonlyMap<string, ImportReviewChange>>(() => new Map());
  async function onApply(changes: readonly ImportReviewChange[]) {
    setApplied(previous => {
      const next = new Map(previous);
      for (const change of changes) next.set(change.id, change);
      return next;
    });
  }
  return { applied, onApply, ambiguity };
}

export function StatementInbox({ applied, onApply, headingId }: StatementLedger & { headingId?: string }) {
  const pending = statement.filter(row => !applied.has(row.id));
  return <div className="story-stack story-imports">
    <header>
      <Heading id={headingId} tabIndex={headingId ? -1 : undefined}>Statement inbox</Heading>
      <p className="story-caption">Brokerage statement · November 2026</p>
    </header>
    <ImportReviewTable records={pending} onApply={onApply} />
    {applied.size > 0 && <Disclosure label={`Applied decisions (${applied.size})`}>
      <MetadataList rows={statement.flatMap(row => {
        const change = applied.get(row.id);
        return change ? [{ id: row.id, term: `${row.name} · ${row.reference}`,
          value: change.decision === 'link-existing' ? `Linked to ${change.candidateReference}` : 'Kept separate' }] : [];
      })} />
    </Disclosure>}
  </div>;
}

type SessionQueue = {
  queued: readonly { id: string; file: File }[];
  onQueue: (files: readonly File[]) => Promise<void>;
};

export function useStatementFiles(): SessionQueue {
  const [queued, setQueued] = useState<SessionQueue['queued']>([]);
  const sequence = useRef(0);
  async function onQueue(files: readonly File[]) {
    const batch = files.map(file => ({ id: `session-${++sequence.current}`, file }));
    setQueued(previous => [...batch, ...previous]);
  }
  return { queued, onQueue };
}

export function StatementWorkspace({ ledger, queue, initiallyOpen }: {
  ledger: StatementLedger & { ambiguity: AmbiguitySession }; queue: SessionQueue; initiallyOpen: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const inboxId = useId();
  const moveToInbox = useRef(false);
  useLayoutEffect(() => {
    if (!open && moveToInbox.current) {
      moveToInbox.current = false;
      document.getElementById(inboxId)?.focus();
    }
  }, [inboxId, open]);
  const remaining = statement.length - ledger.applied.size;
  return <div className="story-stack story-imports">
    <Disclosure label="Statement files and queue" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <div className="story-stack">
        <p className="story-caption">Files you add stay in this session. This example does not send files to a broker or process their contents.</p>
        <FileUploader onQueue={queue.onQueue} />
        <section className="story-stack">
          <Heading level={3}>Import queue</Heading>
          <ul className="ds-import-queue" role="list" aria-label="Statement import queue">
            {queue.queued.map(({ id, file }) => <ImportQueueRow key={id}
              item={{ id, filename: file.name, state: 'queued', detail: 'Added in this session' }} />)}
            <ImportQueueRow item={{ id: 'november', filename: 'brokerage-november.csv', state: remaining ? 'review' : 'succeeded',
              detail: 'Example statement · 18 Nov 2026, 10:42 UTC', counts: { review: remaining } }}
              onReview={remaining ? () => { moveToInbox.current = true; setOpen(false); } : undefined} />
          </ul>
        </section>
      </div>
    </Disclosure>
    <Disclosure label="Ambiguous matches">
      <AmbiguityWorkspace {...ledger.ambiguity} />
    </Disclosure>
    <StatementInbox {...ledger} headingId={inboxId} />
  </div>;
}
