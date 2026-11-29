import type { ChartOptions, ChartRow, ChartValue } from './data.js';
import { domain, fraction, incomplete, ink, known, pct } from './data.js';
import { ChartFrame, Legend, Plot } from './presentation.js';

type Period = { id: string; label: string };
export type SpendPeriod = Period & { dayToDay: ChartValue; scheduledExpenses: ChartValue; scheduledIncome: ChartValue; budget: ChartValue };
export type InvestmentPeriod = Period & { purchases: ChartValue; cashAdded: ChartValue; income: ChartValue };

const spendSeries = [
  { field: 'scheduledExpenses', label: 'Scheduled expenses', color: ink('chart-expense-secondary') },
  { field: 'dayToDay', label: 'Day-to-day', color: ink('chart-expense-primary') },
  { field: 'scheduledIncome', label: 'Scheduled income', color: ink('chart-recurring-incoming'), mark: 'line' },
  { field: 'budget', label: 'Budget', color: ink('geist-purple-900'), mark: 'line' },
] as const;
const investmentSeries = [
  { label: 'Net purchases', color: ink('chart-investment-purchases') },
  { label: 'Net cash added', color: ink('chart-investment-cash') },
  { label: 'Gross dividends & interest', color: ink('chart-investment-income') },
];

function Periods({ rows, spend, ...props }: ChartOptions & { rows: ChartRow[]; spend?: boolean }) {
  const series = spend ? spendSeries : investmentSeries;
  const title = props.title ?? (spend ? 'Spend per period' : 'Investment activity');
  const outsideScale = new Set<string>();
  const bands = rows.map(row => {
    let pos = 0, neg = 0;
    const marks = row.values.map((v, j) => {
      if (!known(v)) return null;
      const stack = spend && j < 2 && v.plot !== 0, start = stack ? (v.plot < 0 ? neg : pos) : 0, end = start + v.plot;
      if (!Number.isFinite(end)) { outsideScale.add(row.id); return null; }
      if (stack) { if (v.plot < 0) neg = end; else pos = end; }
      return { start, end, zero: v.plot === 0 };
    });
    return outsideScale.has(row.id) ? marks.map((m, j) => j < 2 ? null : m) : marks;
  });
  const range = domain(bands.flatMap(b => b.flatMap(m => m ? [m.start, m.end] : [])));
  const y = (v: number) => 1 - fraction(v, range);
  const observations = rows.map(r => outsideScale.has(r.id) ? { ...r, note: 'Combined stack exceeds the plot range.' } : r);
  const references = spend && spendSeries.map((s, j) => {
    if (!('mark' in s)) return null;
    let path = '', connected = false;
    const points = [];
    for (let i = 0; i < bands.length; i++) {
      const mark = bands[i][j];
      if (!mark) { connected = false; continue; }
      const x = (i + .5) / bands.length, at = y(mark.end);
      path += `${connected ? 'L' : 'M'}${x * 100},${at * 100}`;
      connected = true;
      points.push(<circle key={rows[i].id} cx={pct(x)} cy={pct(at)} r={2.5} />);
    }
    if (!points.length) return null;
    return <g key={s.field} data-series={s.field} fill={s.color}>
      <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" overflow="visible">
        <path d={path} fill="none" stroke={s.color} strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      {points}
    </g>;
  });
  return <ChartFrame {...props} title={title} rowLabel="Period" rows={observations} columns={series.map(s => s.label)}
    plottable={bands.some(b => b.some(Boolean))} partial={incomplete(rows) || outsideScale.size > 0} legend={<Legend items={series} />}>
    {({ active, inspect }) => <Plot label={title} range={range} format={props.formatTick}
      minWidth={rows.length * (spend ? 44 : 52) + 64} ends={[rows[0].label, rows[rows.length - 1].label]} categories={rows.map(r => r.label)}
      onInspect={({ x }) => inspect(rows[Math.min(rows.length - 1, Math.max(0, Math.floor(x * rows.length)))].id)}>
      {bands.map((band, i) => <g key={rows[i].id}>
        {rows[i].id === active && <line x1={pct((i + .5) / rows.length)} x2={pct((i + .5) / rows.length)} y1="0" y2="100%" className="ds-chart-guide" />}
        {band.map((m, j) => {
          if (!m || (spend && 'mark' in spendSeries[j])) return null;
          const width = spend ? `min(48px, ${pct(.56 / rows.length)})` : pct(.22 / rows.length);
          const x = spend ? `calc(${pct((i + .5) / rows.length)} - ${width} / 2)` : pct((i + .12 + j * .26) / rows.length);
          // Only round the free end: a later expense on the same side continues the stack.
          const next = spend && j === 0 ? band[1] : null;
          const exposed = !m.zero && (!next || next.zero || (m.end < 0) !== (next.end < 0));
          return <rect key={j} x={x} width={width} y={m.zero ? `calc(${pct(y(m.end))} - 1px)` : pct(Math.min(y(m.start), y(m.end)))}
            height={m.zero ? 2 : pct(Math.abs(y(m.start) - y(m.end)))} fill={series[j].color}
            className={!exposed ? undefined : m.end < 0 ? 'ds-chart-flow-out' : 'ds-chart-flow-in'} />;
        })}
      </g>)}
      {references}
    </Plot>}
  </ChartFrame>;
}

/** Pass eligible receipt shares per period; reference series are not added to the spending stack. */
export function SpendChart({ periods, ...props }: ChartOptions & { periods: readonly SpendPeriod[] }) {
  return <Periods {...props} spend rows={periods.map(p => ({ id: p.id, label: p.label, values: spendSeries.map(s => p[s.field]) }))} />;
}
export function InvestmentActivityChart({ periods, ...props }: ChartOptions & { periods: readonly InvestmentPeriod[] }) {
  return <Periods {...props} rows={periods.map(p => ({ id: p.id, label: p.label, values: [p.purchases, p.cashAdded, p.income] }))} />;
}
