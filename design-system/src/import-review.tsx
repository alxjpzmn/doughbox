import { useEffect, useMemo, useRef, useState } from 'react';
import { CaretRightIcon } from '@phosphor-icons/react';
import { Button } from './actions.js';
import { DataTable, Pagination, TableFilterToolbar, TableSelectionToolbar } from './collections.js';
import type { Column } from './collections.js';
import { EmptyState, InlineAlert, MetadataList, StatusBadge } from './feedback.js';
import { Field, Select } from './fields.js';
import { Amount, Heading } from './foundations.js';
import { Overlay } from './overlays.js';

export type ImportReviewChange =
  | { id: string; decision: 'keep-separate' }
  | { id: string; decision: 'link-existing'; candidateReference: string };
export type ImportDecision = ImportReviewChange['decision'];
export type ImportReviewRecord = {
  id: string; name: string; reference: string; importedDate: string; amount: string;
  candidate?: { reference: string; amount: string };
};

type Staged = { record: ImportReviewRecord; change: ImportReviewChange };
type ReviewScope = { items: Staged[]; unresolved: number };
const decisions = { 'link-existing': 'Link existing', 'keep-separate': 'Keep separate' };
const filterOptions = [
  { value: 'all', label: 'All decisions' }, { value: 'unresolved', label: 'Needs review' }, { value: 'staged', label: 'Staged' },
];
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

// A staged link is to the evidence the user actually saw, not just to a reusable row ID.
function unchanged(snapshot: ImportReviewRecord, current: ImportReviewRecord | undefined) {
  return !!current && snapshot.name === current.name && snapshot.reference === current.reference &&
    snapshot.amount === current.amount && snapshot.importedDate === current.importedDate &&
    snapshot.candidate?.reference === current.candidate?.reference && snapshot.candidate?.amount === current.candidate?.amount;
}

function Evidence({ title, reference, amount }: { title: string; reference: string; amount: string }) {
  return <div className="ds-import-evidence">
    <strong>{title}</strong>
    <MetadataList compact rows={[
      { id: 'reference', term: 'Reference', value: reference }, { id: 'amount', term: 'Amount', value: <Amount value={amount} /> },
    ]} />
  </div>;
}

/** Local drafts only. The host owns the records and removes the applied IDs after success. */
export function ImportReviewTable({ records, onApply, pageSize = 3 }: {
  records: readonly ImportReviewRecord[]; onApply: (changes: readonly ImportReviewChange[]) => Promise<void>; pageSize?: number;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [direction, setDirection] = useState<'descending' | 'ascending'>('descending');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(() => new Set<string>());
  const [drafts, setDrafts] = useState(() => new Map<string, Staged>());
  const [inspecting, setInspecting] = useState<ImportReviewRecord | null>(null);
  const [scope, setScope] = useState<ReviewScope | null>(null);
  const [pending, setPending] = useState<readonly Staged[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState('');
  const lock = useRef(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const filterControl = useRef<HTMLButtonElement>(null);
  const batchCancel = useRef<HTMLButtonElement>(null);
  const applyButton = useRef<HTMLButtonElement>(null);
  const current = useMemo(() => new Map(records.map(row => [row.id, row])), [records]);

  useEffect(() => {
    setSelected(ids => [...ids].some(id => !current.has(id)) ? new Set([...ids].filter(id => current.has(id))) : ids);
    setDrafts(staged => {
      const stale = [...staged].filter(([id, { record }]) => !unchanged(record, current.get(id)));
      if (!stale.length) return staged;
      const next = new Map(staged);
      for (const [id] of stale) next.delete(id);
      return next;
    });
  }, [current]);

  function draftFor(record: ImportReviewRecord) {
    const draft = drafts.get(record.id);
    return draft && unchanged(draft.record, record) ? draft : undefined;
  }
  const term = query.trim().toLowerCase();
  const matching = records.filter(row =>
    (filter === 'all' || (filter === 'staged') === !!draftFor(row)) &&
    (!term || [row.name, row.reference, row.candidate?.reference].some(text => text?.toLowerCase().includes(term)))
  ).sort((a, b) => (direction === 'ascending' ? 1 : -1) * a.importedDate.localeCompare(b.importedDate));
  const size = Number.isFinite(pageSize) && pageSize >= 1 ? Math.floor(pageSize) : 3;
  const pageCount = Math.ceil(matching.length / size);
  const shownPage = Math.min(page, Math.max(1, pageCount));
  useEffect(() => { if (page !== shownPage) setPage(shownPage); }, [page, shownPage]);
  const start = (shownPage - 1) * size;
  const visible = matching.slice(start, start + size);
  const selectedRows = records.filter(row => selected.has(row.id));
  const onPage = visible.filter(row => selected.has(row.id)).length;
  const ready = selectedRows.flatMap(row => draftFor(row) ?? []);
  const unresolved = selectedRows.length - ready.length;
  const links = ready.filter(item => item.change.decision === 'link-existing').length;
  const inspectedValid = inspecting && unchanged(inspecting, current.get(inspecting.id));
  const inspectedDraft = inspecting && draftFor(inspecting);
  const applicable = pending ?? scope?.items.filter(item => selected.has(item.record.id) &&
    drafts.get(item.record.id) === item && unchanged(item.record, current.get(item.record.id))) ?? [];
  const staleCount = scope ? scope.items.length - applicable.length : 0;
  useEffect(() => {
    if (failed) (applyButton.current?.disabled ? batchCancel.current : applyButton.current)?.focus();
  }, [failed]);

  function returnFocus() {
    const button = opener.current;
    return button?.isConnected && !button.disabled ? button : filterControl.current;
  }
  function setDecision(decision: ImportDecision | null) {
    if (!inspecting || !inspectedValid) return;
    const { id, candidate } = inspecting;
    const next = new Map(drafts);
    if (decision === 'link-existing') {
      if (!candidate) return;
      next.set(id, { record: inspecting, change: { id, decision, candidateReference: candidate.reference } });
    } else if (decision === 'keep-separate') {
      next.set(id, { record: inspecting, change: { id, decision } });
    } else {
      next.delete(id);
    }
    setDrafts(next);
    setNotice(decision ? `${decisions[decision]} staged for ${inspecting.name}.` : `Decision cleared for ${inspecting.name}.`);
    setInspecting(null);
  }
  async function apply() {
    if (!scope || !applicable.length || lock.current) return;
    lock.current = true;
    setPending(applicable);
    setFailed(false);
    const changes = applicable.map(({ change }) => ({ ...change }));
    try {
      await onApply(changes);
      setDrafts(previous => { const next = new Map(previous); for (const { id } of changes) next.delete(id); return next; });
      setSelected(previous => { const next = new Set(previous); for (const { id } of changes) next.delete(id); return next; });
      setNotice(`Applied ${plural(changes.length, 'decision')}.`);
      setScope(null);
    } catch {
      setFailed(true);
    } finally {
      setPending(null);
      lock.current = false;
    }
  }
  function changeFilter(value: string) { setFilter(value); setPage(1); }
  const columns: Column<ImportReviewRecord>[] = [
    { key: 'record', label: 'Record', rowHeader: true, value: row => <div className="ds-import-identity">
      <Button className="ds-import-record" variant="plain" tone="secondary" aria-label={`Review ${row.name}`} endIcon={<CaretRightIcon size={14} />}
        onClick={event => {
          opener.current = event.currentTarget;
          setInspecting({ ...row, candidate: row.candidate && { ...row.candidate } });
        }}>{row.name}</Button>
      <span>{row.reference}</span>
    </div> },
    { key: 'date', label: 'Imported date', sortable: true, value: row => <time dateTime={row.importedDate}>{row.importedDate}</time> },
    { key: 'amount', label: 'Amount', numeric: true, value: row => <Amount value={row.amount} /> },
    { key: 'decision', label: 'Decision', value: row => {
      const draft = draftFor(row);
      return <StatusBadge tone={draft ? 'info' : 'neutral'} size="compact">{draft ? decisions[draft.change.decision] : 'Needs review'}</StatusBadge>;
    } },
  ];
  const hasConstraints = !!query || filter !== 'all';
  return <section className="ds-import-review" aria-label="Statement review queue">
    <p className="ds-import-intro">Open a record to compare it and stage a decision. Select the records you want to apply together.</p>
    <TableFilterToolbar label="Search import records" placeholder="Search by name or reference" query={query} onQueryChange={value => { setQuery(value); setPage(1); }}
      filterAction={<Field label="Decision filter"><Select ref={filterControl} options={filterOptions} value={filter} onValueChange={changeFilter} /></Field>}
      filters={filter === 'all' ? [] : [{ id: 'decision', label: filter === 'staged' ? 'Staged' : 'Needs review', onRemove: () => changeFilter('all') }]} />
    {matching.length ? <>
      <DataTable label="Import records" columns={columns} rows={visible} rowKey={row => row.id}
        selection={{ ids: selected, onChange: setSelected, rowLabel: row => row.name }}
        sort={{ key: 'date', direction }} onSort={() => { setDirection(value => value === 'ascending' ? 'descending' : 'ascending'); setPage(1); }} />
      <Pagination page={shownPage} pageCount={pageCount} rangeLabel={`${start + 1}–${start + visible.length} of ${matching.length}`} onPageChange={setPage} />
    </> : <EmptyState title={records.length ? 'No matching records' : 'No records to review'}
      action={hasConstraints && <Button tone="secondary" variant="outline" onClick={() => {
        setQuery(''); changeFilter('all'); filterControl.current?.focus();
      }}>Reset search and filters</Button>}>
      {records.length ? 'Try a different name, reference, or decision filter.' : 'There are no statement records waiting for a decision.'}
    </EmptyState>}
    <section className="ds-import-summary" aria-label="Decision summary">
      <TableSelectionToolbar count={selectedRows.length} scope={selectedRows.length
        ? `${onPage} on this page · ${selectedRows.length - onPage} outside this page`
        : 'Select records to include in your review.'}
        onClear={() => setSelected(new Set())} action={<Button disabled={!ready.length} onClick={event => {
          opener.current = event.currentTarget; setFailed(false); setScope({ items: ready, unresolved });
        }}>Review decisions</Button>} />
      {selectedRows.length > 0 && <div className="ds-import-decision-totals">
        <Heading level={3}>{plural(ready.length, 'decision')} ready</Heading>
        <dl className="ds-import-counts">
          <div><dt>Link existing</dt><dd>{plural(links, 'row')}</dd></div>
          <div><dt>Keep separate</dt><dd>{plural(ready.length - links, 'row')}</dd></div>
          <div><dt>Excluded</dt><dd>{plural(unresolved, 'unresolved row')}</dd></div>
        </dl>
      </div>}
    </section>
    <span className="ds-sr-only" role="status">{notice}</span>
    <Overlay open={!!inspecting} onOpenChange={open => { if (!open) setInspecting(null); }}
      title={`Review ${inspecting?.name ?? 'record'}`} description="Compare the evidence before staging a decision. Staging does not select or apply this record."
      returnFocus={returnFocus} footer={<>
        <Button variant="plain" tone="secondary" onClick={() => setInspecting(null)}>Cancel</Button>
        {inspectedDraft && <Button variant="plain" tone="secondary" disabled={!inspectedValid} onClick={() => setDecision(null)}>Clear decision</Button>}
        <Button variant="outline" disabled={!inspectedValid} onClick={() => setDecision('keep-separate')}>Keep separate</Button>
        {inspecting?.candidate && <Button variant="outline" disabled={!inspectedValid} onClick={() => setDecision('link-existing')}>Link existing</Button>}
      </>}>
      {inspecting && <div className="ds-import-comparison">
        <Evidence title="Imported record" reference={inspecting.reference} amount={inspecting.amount} />
        {inspecting.candidate ? <Evidence title="Possible match" {...inspecting.candidate} /> : <p className="ds-import-note">No candidate was supplied for this record.</p>}
        <p className="ds-import-note">{inspectedDraft ? `Staged decision: ${decisions[inspectedDraft.change.decision]}.` : 'No decision staged.'}</p>
        {!inspectedValid && <InlineAlert title="This record changed" tone="warning" live="polite">Close this review and check the current record.</InlineAlert>}
      </div>}
    </Overlay>
    <Overlay open={!!scope} onOpenChange={open => { if (!open && !lock.current) setScope(null); }}
      title="Review decisions" description="Only the selected records listed here will change. Decisions on unselected records are not included."
      dismissible={!pending} initialFocus={() => batchCancel.current} returnFocus={returnFocus} footer={<>
        <Button variant="outline" tone="secondary" disabled={!!pending} ref={batchCancel} onClick={() => setScope(null)}>Cancel</Button>
        <Button ref={applyButton} busy={!!pending} busyLabel="Applying…" disabled={!applicable.length} onClick={apply}>{failed ? 'Retry apply' : 'Apply decisions'}</Button>
      </>}>
      {scope && <div className="ds-import-batch">
        <ul aria-label="Decisions to apply">{applicable.map(({ record, change: { decision } }) => <li key={record.id}>
          <div className="ds-import-line"><strong>{record.name}</strong><Amount value={record.amount} /></div>
          <span className="ds-import-note">{record.reference}</span>
          <div><StatusBadge tone="info" size="compact">{decisions[decision]}</StatusBadge></div>
          {decision === 'link-existing' && record.candidate && <span className="ds-import-note">Match: {record.candidate.reference} · <Amount value={record.candidate.amount} /></span>}
        </li>)}</ul>
        <p className="ds-import-note">Excluded: {plural(scope.unresolved, 'unresolved row')}.</p>
        {!!staleCount && <InlineAlert title="Review scope changed" tone="warning" live="polite">{plural(staleCount, 'record')} changed or disappeared and will not be applied.</InlineAlert>}
        {failed && <InlineAlert title="Could not apply decisions" tone="danger" live="assertive">Your selection and staged decisions are unchanged. Retry or cancel to return to the inbox.</InlineAlert>}
      </div>}
    </Overlay>
  </section>;
}
