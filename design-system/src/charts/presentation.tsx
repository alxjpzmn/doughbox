import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { CaretDownIcon } from '@phosphor-icons/react';
import { DataTable } from '../collections.js';
import type { Column } from '../collections.js';
import { Disclosure, Skeleton, StatusBadge } from '../feedback.js';
import { Heading, ScrollArea } from '../foundations.js';
import { axisLabels, fraction, incomplete, pct, valueText } from './data.js';
import type { ChartOptions, ChartRow, ChartStatus, ChartValue, Domain } from './data.js';

type NoData = Exclude<ChartStatus, 'ready' | 'partial'>;
const messages: Record<NoData, string> = {
  loading: 'Loading chart data…', empty: 'No observations for this period.',
  unavailable: 'No plottable values available.', error: 'Chart data could not be loaded.',
};
export function ChartDataState({ state, message, action }: { state: NoData; message?: string; action?: ReactNode }) {
  return <div className="ds-chart-state">
    {state === 'loading' && <Skeleton />}<p role={state === 'error' ? 'alert' : 'status'}>{message ?? messages[state]}</p>{action}
  </div>;
}

export function ChartTooltip({ label, entries, note, control, valuesId }: {
  label: string; entries: readonly { label: string; value: ChartValue }[]; note?: string; control?: ReactNode; valuesId?: string;
}) {
  return <div className="ds-chart-readout">
    {control ?? <strong>{label}</strong>}
    {entries.length ? <dl id={valuesId}>{entries.map(e => <div key={e.label}>
      <dt>{e.label}</dt><dd>{valueText(e.value)}</dd>
    </div>)}</dl> : control && <span className="ds-chart-note" id={valuesId}>Choose an item to see its exact values.</span>}
    {note && <p id={valuesId && `${valuesId}-note`}>{note}</p>}
  </div>;
}

export function Legend({ items }: { items: readonly { id?: string; label: string; color: string; mark?: 'line' | 'dash' | 'hatch' }[] }) {
  return <ul className="ds-chart-legend" aria-label="Chart key">{items.map(i => {
    const rule = i.mark && i.mark !== 'hatch';
    return <li key={i.id ?? i.label}>
      <svg aria-hidden="true" focusable="false" data-mark={i.mark} width={i.mark ? 18 : 10} height={10}>
        {rule ? <line x2="100%" y1="50%" y2="50%" stroke={i.color} strokeWidth={1.5} strokeDasharray={i.mark === 'dash' ? '4 4' : undefined} />
          : <rect width="100%" height="100%" rx={2} fill={i.color} />}
      </svg>
      <span>{i.label}</span>
    </li>;
  })}</ul>;
}

type Inspect = { active: string | undefined; inspect: (id: string) => void };
export function ChartFrame({ title, unit, description, state = 'ready', stateMessage, columns, rowLabel, rows,
  plottable, partial = incomplete(rows), legend, children }: ChartOptions & {
  title: string; columns: string[]; rowLabel: string; rows: ChartRow[]; plottable: boolean;
  partial?: boolean; legend?: ReactNode; children: (selection: Inspect) => ReactNode;
}) {
  const id = useId();
  const figure = useRef<HTMLElement>(null);
  const [selected, select] = useState<string | null>(null);
  const [tip, setTip] = useState<'start' | 'end' | null>(null);
  const tipOpen = tip !== null;
  useEffect(() => {
    if (!tipOpen) return;
    const doc = figure.current?.ownerDocument;
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setTip(null); };
    doc?.addEventListener('keydown', escape);
    return () => doc?.removeEventListener('keydown', escape);
  }, [tipOpen]);
  const active = selected === null ? undefined : rows.find(r => r.id === selected);
  const usable = state === 'ready' || state === 'partial';
  const absent = !usable ? state : !rows.length ? 'empty' : !plottable ? 'unavailable' : null;
  const dataColumns: Column<ChartRow>[] = [
    { key: 'observation', label: rowLabel, rowHeader: true, value: r => r.label },
    ...columns.map((label, i) => ({ key: String(i), label, numeric: true, value: (r: ChartRow) => valueText(r.values[i]) })),
  ];
  if (rows.some(r => r.note)) dataColumns.push({ key: 'note', label: 'Note', value: r => r.note ?? '—' });
  const entries = active ? columns.map((label, i) => ({ label, value: active.values[i] })) : [];
  return <figure ref={figure} className="ds-chart" aria-labelledby={id} onFocusCapture={() => setTip(null)}>
    <figcaption>
      <div className="ds-chart-heading"><Heading level={3} id={id}>{title}</Heading>
        {!absent && (partial || state === 'partial') && <StatusBadge tone="warning">Partial data</StatusBadge>}</div>
      <p>{[description, unit].filter(Boolean).join(' · ')}</p>
    </figcaption>
    {absent ? <ChartDataState state={absent} message={stateMessage} /> : <>
      {legend}
      <div className="ds-chart-visual" onPointerLeave={() => setTip(null)} onPointerCancel={() => setTip(null)}
        onPointerMove={e => {
          if (e.pointerType === 'touch' || !(e.target instanceof Element)) return;
          if (e.target.closest('.ds-chart-popover')) return;
          const box = e.currentTarget.getBoundingClientRect();
          if (box.width < 480 || !e.target.closest('.ds-chart-draw,.ds-chart-segment')) { setTip(null); return; }
          setTip(e.clientX < box.left + box.width / 2 ? 'end' : 'start');
        }}>
        {children({ active: active?.id, inspect: select })}
        {tip && active && <div className="ds-chart-popover" data-side={tip} aria-hidden="true">
          <ChartTooltip label={active.label} entries={entries} note={active.note} />
        </div>}
      </div>
      <ChartTooltip label={title} valuesId={`${id}-values`} entries={entries} note={active?.note}
        control={<><label className="ds-field-label ds-chart-picker-label" htmlFor={`${id}-picker`}>Inspect {rowLabel.toLowerCase()}<span className="ds-sr-only"> in {title}</span></label>
          <span className="ds-chart-picker-control"><select id={`${id}-picker`} className="ds-select" value={active?.id ?? ''}
            aria-describedby={`${id}-values${active?.note ? ` ${id}-values-note` : ''}`} onChange={e => select(e.currentTarget.value || null)}>
            <option value="">Choose…</option>
            {rows.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select><CaretDownIcon size={16} aria-hidden="true" /></span></>} />
    </>}
    {usable && rows.length > 0 && <Disclosure label="View exact data">
      <DataTable label={`${title} exact data`} rows={rows} columns={dataColumns} rowKey={r => r.id} />
    </Disclosure>}
  </figure>;
}

type PointerPosition = { x: number; y: number; width: number; height: number };
export function Plot({ label, range, format, ends, categories, xTitle, minWidth, backdrop, onInspect, children }: {
  label: string; range: Domain; format?: (n: number) => string; ends: [string, string]; categories?: string[]; xTitle?: string; minWidth?: number;
  backdrop?: ReactNode; onInspect: (p: PointerPosition) => void; children: ReactNode;
}) {
  const [lo, hi] = range;
  const point = (el: Element, clientX: number, clientY: number) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    if (width && height) onInspect({ x: (clientX - left) / width, y: (clientY - top) / height, width, height });
  };
  return <ScrollArea label={`${label} plot`}>
    <div className="ds-chart-grid" style={{ minWidth }}>
      <div className="ds-chart-y" aria-hidden="true">
        {axisLabels(range, format).map((label, i) => <span key={i}>{label}</span>)}
      </div>
      <div className="ds-chart-draw" aria-hidden="true"
        onPointerMove={e => { if (e.pointerType !== 'touch') point(e.currentTarget, e.clientX, e.clientY); }}
        onClick={e => point(e.currentTarget, e.clientX, e.clientY)}>
        <svg className="ds-chart-svg" width="100%" height="100%" focusable="false" aria-hidden="true">
          {backdrop}
          {[0, .5, 1].map(y => <line key={y} x1="0" x2="100%" y1={pct(y)} y2={pct(y)} className="ds-chart-gridline" />)}
          {lo <= 0 && hi >= 0 && <line x1="0" x2="100%" y1={pct(1 - fraction(0, range))} y2={pct(1 - fraction(0, range))} className="ds-chart-zero" />}
          {children}
        </svg>
      </div>
      <div aria-hidden="true" className="ds-chart-x" data-categories={categories ? true : undefined}>
        {categories ? categories.map((text, i) => <span key={i}>{text}</span>)
          : <><span>{ends[0]}</span>{ends[1] !== ends[0] && <span>{ends[1]}</span>}</>}
      </div>
      {xTitle && <p className="ds-chart-axis-title">{xTitle}</p>}
    </div>
  </ScrollArea>;
}
