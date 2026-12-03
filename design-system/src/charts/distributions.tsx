import type { ChartItem, ChartOptions } from './data.js';
import { domain, fraction, hasValues, itemInks, known, pct, valueText } from './data.js';
import { ChartFrame, Legend } from './presentation.js';

type AllocationProps = ChartOptions & { items: readonly (ChartItem & { color?: string })[] };
function Allocation({ items, category = false, ...props }: AllocationProps & { category?: boolean }) {
  const title = props.title ?? (category ? 'Spend per category' : 'Allocation');
  const rows = items.map(i => ({ id: i.id, label: i.label, values: [i.value],
    note: category && known(i.value) && i.value.plot < 0 ? 'Credit · excluded from spending magnitude' : undefined }));
  const legend = items.map(({ id, label, color }, i) => ({ id, label, color: color ?? itemInks[i % itemInks.length] }));
  const segments = items.flatMap((item, i) => known(item.value) && item.value.plot !== 0 && (!category || item.value.plot > 0)
    ? [{ id: item.id, n: item.value.plot, color: legend[i].color }] : []);
  const ordered = [...segments.filter(s => s.n < 0), ...segments.filter(s => s.n > 0)];
  const max = ordered.reduce((m, s) => Math.max(m, Math.abs(s.n)), 0);
  const total = ordered.reduce((sum, s) => sum + Math.abs(s.n) / max, 0);
  const loss = ordered.reduce((sum, s) => sum + Math.max(-s.n, 0) / max, 0);
  return <ChartFrame {...props} title={title} rows={rows} rowLabel={category ? 'Category' : 'Group'} columns={[category ? 'Receipt spend' : 'Position']}
    plottable={hasValues(rows)}>
    {({ active, inspect }) => <div className="ds-chart-distribution">
      {max > 0 ? <div className="ds-chart-segments" aria-hidden="true">
        {ordered.map(s => <div key={s.id} className="ds-chart-segment" data-negative={s.n < 0 || undefined}
          data-active={active === s.id || undefined} style={{ flexGrow: Math.abs(s.n) / max, color: s.color }}
          onPointerMove={e => { if (e.pointerType !== 'touch') inspect(s.id); }} onClick={() => inspect(s.id)}><span /></div>)}
        {loss > 0 && <i className="ds-chart-origin" style={{ insetInlineStart: pct(loss / total) }} />}
      </div> : <p className="ds-muted">{category ? 'No positive spending to allocate.' : 'All recorded positions are zero.'}</p>}
      {!category && loss > 0 && <p className="ds-chart-note">Negative positions are striped and sit left of zero.</p>}
      {category && rows.some(r => r.note) && <p className="ds-chart-note">Credits are listed at their signed value, outside the spending bar.</p>}
      <Legend items={legend} />
    </div>}
  </ChartFrame>;
}
export function AllocationChart(props: AllocationProps) { return <Allocation {...props} />; }
export function CategoryAllocationChart(props: AllocationProps) { return <Allocation {...props} category />; }

export function HoldingsRankChart({ items, ...props }: ChartOptions & { items: readonly ChartItem[] }) {
  const sorted = [...items].sort((a, b) => known(a.value)
    ? known(b.value) ? b.value.plot - a.value.plot : -1 : known(b.value) ? 1 : 0);
  const rows = sorted.map(i => ({ id: i.id, label: i.label, values: [i.value] }));
  const range = domain(sorted.flatMap(i => known(i.value) ? [i.value.plot] : []));
  const origin = fraction(0, range);
  return <ChartFrame {...props} title={props.title ?? 'Holdings by value'} rows={rows} columns={['Position value']} rowLabel="Holding" plottable={hasValues(rows)}>
    {({ active, inspect }) => <ol className="ds-chart-rank">{sorted.map(i => <li key={i.id}>
      <button type="button" aria-pressed={active === i.id} onClick={() => inspect(i.id)}>
        <span className="ds-chart-rank-label">{i.label}</span><span className="ds-amount">{valueText(i.value)}</span>
        {known(i.value) && <span aria-hidden="true" className="ds-chart-track">
          <i data-negative={i.value.plot < 0 || undefined} data-zero={i.value.plot === 0 || undefined}
            style={{ insetInlineStart: pct(Math.min(origin, fraction(i.value.plot, range))), width: pct(Math.abs(fraction(i.value.plot, range) - origin)) }} />
        </span>}
      </button></li>)}</ol>}
  </ChartFrame>;
}
