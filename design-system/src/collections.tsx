import { useLayoutEffect, useRef } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { CaretDownIcon, CaretLeftIcon, CaretRightIcon, CaretUpIcon, CaretUpDownIcon, MagnifyingGlassIcon } from '@phosphor-icons/react';
import { Button, IconButton } from './actions.js';
import { FilterChip, Skeleton } from './feedback.js';
import { Checkbox, Field, TextInput } from './fields.js';
import { ScrollArea } from './foundations.js';

export function TableFilterToolbar({ label, query, onQueryChange, placeholder, filterAction, filters }: {
  label: string; query: string; onQueryChange: (value: string) => void; placeholder?: string;
  filterAction?: ReactNode; filters?: readonly { id: string; label: string; onRemove: () => void }[];
}) {
  const search = useRef<HTMLInputElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const removing = useRef<{ origin: Element; index: number } | null>(null);
  useLayoutEffect(() => {
    const pending = removing.current;
    if (!pending) return;
    const { origin, index } = pending;
    if (origin.isConnected && origin.ownerDocument.activeElement === origin) return;
    removing.current = null;
    if (origin.isConnected || origin.ownerDocument.activeElement !== origin.ownerDocument.body) return;
    const remaining = chips.current?.querySelectorAll<HTMLButtonElement>('button');
    const target = remaining?.length ? remaining[Math.min(index, remaining.length - 1)] : search.current;
    target?.focus({ preventScroll: true });
  });
  return <div className="ds-table-filters" role="group" aria-label="Table filters">
    <div className="ds-table-search-row">
      <Field label={label}>
        <TextInput ref={search} type="search" value={query} placeholder={placeholder}
          leading={<MagnifyingGlassIcon size={18} aria-hidden="true" />}
          onChange={event => onQueryChange(event.currentTarget.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault(); }} />
      </Field>
      {filterAction}
    </div>
    {!!filters?.length && <div className="ds-table-chips" ref={chips} role="group" aria-label="Active filters">
      {filters.map((filter, index) => <FilterChip key={filter.id} label={filter.label} onRemove={() => {
        const origin = chips.current?.children[index];
        if (origin && origin.ownerDocument.activeElement === origin) removing.current = { origin, index };
        filter.onRemove();
      }} />)}
    </div>}
  </div>;
}

export function TableSelectionToolbar({ count, scope, onClear, action }: {
  count: number; scope: string; onClear: () => void; action?: ReactNode;
}) {
  return <div className="ds-table-selection" role="group" aria-label="Table selection">
    <div className="ds-table-selection-summary">
      <strong role="status" aria-atomic="true">{count} selected</strong>
      <span>{scope}</span>
    </div>
    <div className="ds-table-selection-actions">
      <Button type="button" variant="outline" tone="secondary" aria-disabled={count === 0 || undefined}
        onClick={count > 0 ? onClear : undefined}>Clear selection</Button>
      {action}
    </div>
  </div>;
}

export type Column<T> = { key: string; label: string; value: (row: T) => ReactNode; numeric?: boolean; sortable?: boolean; rowHeader?: boolean };
export function DataTable<T>({ label, columns, rows, rowKey, sort, onSort, empty = 'No records', selection, isRowLoading }: {
  label: string; columns: readonly Column<T>[]; rows: readonly T[]; rowKey: (row: T) => string;
  sort?: { key: string; direction: 'ascending' | 'descending' }; onSort?: (column: string) => void; empty?: string;
  selection?: { ids: ReadonlySet<string>; onChange: (ids: Set<string>) => void; rowLabel: (row: T) => string };
  /** Keep the row's column tracks while its record is loading. Loading rows are not selectable. */
  isRowLoading?: (row: T) => boolean;
}) {
  const sortable = !!onSort && columns.some(column => column.sortable);
  const selectable = selection && isRowLoading ? rows.filter(row => !isRowLoading(row)) : rows;
  const selectedOnPage = selection ? selectable.reduce((count, row) => count + Number(selection.ids.has(rowKey(row))), 0) : 0;
  return (
    <ScrollArea label={`${label} table`}>
      <p className="ds-table-scroll-hint">Scroll horizontally to see all columns.</p>
      <table className="ds-table" data-sortable={sortable || undefined}
        style={sortable ? { minInlineSize: selection ? `calc(${columns.length * 9}rem + var(--ds-table-check-width))` : `${columns.length * 9}rem` } : undefined}>
        <caption className="ds-sr-only">{label}</caption>
        <thead><tr>{selection && <th scope="col" className="ds-table-check-cell">
          <Checkbox label={<span className="ds-sr-only">Select all on this page</span>}
            disabled={selectable.length === 0} checked={selectable.length > 0 && selectedOnPage === selectable.length}
            indeterminate={selectedOnPage > 0 && selectedOnPage < selectable.length}
            onChange={({ currentTarget: { checked } }) => {
              const next = new Set(selection.ids);
              for (const row of selectable) {
                const id = rowKey(row);
                if (checked) next.add(id); else next.delete(id);
              }
              selection.onChange(next);
            }} />
        </th>}{columns.map((column) => {
          const dir = sort?.key === column.key ? sort.direction : undefined;
          const Icon = dir === 'ascending' ? CaretUpIcon : dir === 'descending' ? CaretDownIcon : CaretUpDownIcon;
          return <th scope="col" key={column.key} data-numeric={column.numeric || undefined} aria-sort={dir}>
            {onSort && column.sortable
              ? <button className="ds-sort" type="button" onClick={() => onSort(column.key)}>
                <span>{column.label}</span><Icon size={16} aria-hidden="true" />
              </button>
              : column.label}
          </th>;
        })}</tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={columns.length + (selection ? 1 : 0)}>{empty}</td></tr>}
          {rows.map((row) => {
            const id = rowKey(row);
            const loading = isRowLoading?.(row);
            const checked = !loading && selection?.ids.has(id);
            return <tr key={id} data-selected={checked || undefined} aria-busy={loading || undefined} aria-label={loading ? 'Loading record' : undefined}>
              {selection && <td className="ds-table-check-cell">
                {!loading && <Checkbox label={<span className="ds-sr-only">Select {selection.rowLabel(row)}</span>}
                  checked={checked} onChange={event => {
                    const next = new Set(selection.ids);
                    if (event.currentTarget.checked) next.add(id); else next.delete(id);
                    selection.onChange(next);
                  }} />}
              </td>}
              {columns.map(column => {
                const Cell = column.rowHeader ? 'th' : 'td';
                return <Cell key={column.key} scope={column.rowHeader ? 'row' : undefined} data-numeric={column.numeric || undefined}>
                  {loading ? <Skeleton /> : column.value(row)}
                </Cell>;
              })}
            </tr>;
          })}
        </tbody>
      </table>
    </ScrollArea>
  );
}

export function Pagination({ page, pageCount, rangeLabel, onPageChange }: {
  page: number; pageCount: number; rangeLabel?: string; onPageChange: (page: number) => void;
}) {
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const origin = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const from = origin.current;
    origin.current = null;
    if (!from?.disabled) return;
    const doc = from.ownerDocument;
    const other = from === previous.current ? next.current : previous.current;
    if (other && !other.disabled && (doc.activeElement === from || doc.activeElement === doc.body)) other.focus({ preventScroll: true });
  }, [page, pageCount]);
  const change = (event: MouseEvent<HTMLButtonElement>, target: number) => {
    origin.current = event.detail === 0 ? event.currentTarget : null;
    onPageChange(target);
  };
  if (pageCount < 1) return null;
  return <nav className="ds-pagination" aria-label="Pagination">
    {rangeLabel && <span>{rangeLabel}</span>}
    <div>
      <IconButton ref={previous} label="Previous page" icon={<CaretLeftIcon size={16} />}
        disabled={page <= 1} onClick={event => change(event, page - 1)} />
      <span aria-live="polite" aria-atomic="true">Page {page} of {pageCount}</span>
      <IconButton ref={next} label="Next page" icon={<CaretRightIcon size={16} />}
        disabled={page >= pageCount} onClick={event => change(event, page + 1)} />
    </div>
  </nav>;
}
