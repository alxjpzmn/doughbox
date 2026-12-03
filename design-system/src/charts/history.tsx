import { Fragment, useId } from 'react';
import type { ChartOptions, ChartValue, Domain } from './data.js';
import { domain, fraction, ink, known, pct } from './data.js';
import { ChartFrame, Legend, Plot } from './presentation.js';

export type HistoryPoint = { id: string; label: string; at: number; value: ChartValue; breakBefore?: boolean };
export type ReturnPoint = HistoryPoint & { source: 'current' | 'legacy' };

function History({ points, pnl = false, ...props }: ChartOptions & {
  points: readonly (HistoryPoint & { source?: ReturnPoint['source'] })[]; pnl?: boolean;
}) {
  const hatchId = useId();
  const title = props.title ?? (pnl ? 'P&L history' : 'Net worth');
  const ordered = [...points].sort((a, b) => Number.isFinite(a.at)
    ? Number.isFinite(b.at) ? a.at - b.at : -1 : Number.isFinite(b.at) ? 1 : 0);
  const timed = ordered.filter(p => Number.isFinite(p.at));
  const rows = ordered.map(p => ({ id: p.id, label: p.label, values: [p.value],
    note: [p.source === 'legacy' ? 'Legacy snapshot' : pnl ? 'Current series' : '',
      p.breakBefore ? 'Gap before this observation' : '', !Number.isFinite(p.at) ? 'Time unavailable' : ''].filter(Boolean).join(' · ') }));
  const values = timed.flatMap(p => known(p.value) ? [p.value.plot] : []);
  const range = domain(values, pnl);
  const times: Domain = [timed[0]?.at ?? 0, timed.at(-1)?.at ?? 0];
  const x = (at: number) => fraction(at, times);
  const y = (v: number) => 1 - fraction(v, range);
  const lastCurrent = timed.filter(p => p.source === 'current' && known(p.value)).at(-1)?.value;
  const line = !pnl ? ink('chart-net-worth') : !lastCurrent || !known(lastCurrent) || lastCurrent.plot === 0 ? ink('text-muted')
    : ink(lastCurrent.plot < 0 ? 'chart-return-negative' : 'chart-return-positive');
  const legacy = ink('text-muted');
  const segments: { source?: string; xy: [number, number][] }[] = [];
  const gaps: [number, number][] = [];
  let current: typeof segments[number] | undefined;
  for (const [i, p] of timed.entries()) {
    const at = x(p.at);
    const previous = timed[i - 1];
    // An interval is covered only when both ends are known and no break was declared.
    if (previous && (p.breakBefore || !known(previous.value) || !known(p.value))) {
      const left = x(previous.at);
      if (at > left) {
        const last = gaps.at(-1);
        if (last && last[1] === left) last[1] = at;
        else gaps.push([left, at]);
      }
    }
    if (!known(p.value)) { current = undefined; continue; }
    if (!current || p.breakBefore || current.source !== p.source) { current = { source: p.source, xy: [] }; segments.push(current); }
    current.xy.push([100 * at, 100 * y(p.value.plot)]);
  }
  const series = pnl ? [
    { label: 'Current', color: line, mark: 'line' as const }, { label: 'Legacy', color: legacy, mark: 'dash' as const },
  ].filter(s => timed.some(p => known(p.value) && (p.source === 'legacy') === (s.label === 'Legacy'))) : [];
  const hatch = `url(#${hatchId})`;
  const key = gaps.length ? [...series, { label: 'Missing period', color: hatch, mark: 'hatch' as const }] : series;
  return <ChartFrame {...props} title={title} rowLabel="Observation" columns={[pnl ? 'Return' : 'Net worth']} rows={rows}
    partial={ordered.some(p => p.breakBefore || !known(p.value) || p.value.partial || !Number.isFinite(p.at))}
    plottable={values.length > 0} legend={key.length > 0 && <Legend items={key} />}>
    {({ active, inspect }) => <Plot label={title} range={range} format={props.formatTick}
      ends={[timed[0].label, timed[timed.length - 1].label]}
      backdrop={gaps.length > 0 && <>
        <defs><pattern id={hatchId} className="ds-chart-hatch" patternUnits="userSpaceOnUse" width={6} height={6} patternTransform="rotate(45)">
          <path d="M3 0v6" stroke={ink('chart-gap')} />
        </pattern></defs>
        {gaps.map(([start, end]) => <rect key={start} className="ds-chart-gap" x={pct(start)} width={pct(end - start)} height="100%" fill={hatch} />)}
      </>}
      onInspect={p => { const closest = timed.reduce((a, b) => Math.abs(x(a.at) - p.x) <= Math.abs(x(b.at) - p.x) ? a : b); inspect(closest.id); }}>
      <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" overflow="visible">
        {segments.map((s, i) => <polyline key={i} points={s.xy.map(p => p.join(',')).join(' ')}
          fill="none" stroke={s.source === 'legacy' ? legacy : line} strokeWidth={1} strokeDasharray={s.source === 'legacy' ? '5 4' : undefined}
          vectorEffect="non-scaling-stroke" />)}
      </svg>
      {timed.map(p => known(p.value) && <Fragment key={p.id}>
        {p.id === active && <line x1={pct(x(p.at))} x2={pct(x(p.at))} y1="0" y2="100%" className="ds-chart-guide" />}
        <circle cx={pct(x(p.at))} cy={pct(y(p.value.plot))} r={p.id === active ? 4.5 : 2.5}
          fill={p.source === 'legacy' ? 'var(--ds-background)' : line} stroke={p.source === 'legacy' ? legacy : line} />
      </Fragment>)}
    </Plot>}
  </ChartFrame>;
}
export function NetWorthChart(props: ChartOptions & { points: readonly HistoryPoint[] }) { return <History {...props} />; }
export function PnlHistoryChart(props: ChartOptions & { points: readonly ReturnPoint[] }) { return <History {...props} pnl />; }
