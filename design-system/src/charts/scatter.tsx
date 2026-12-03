import type { ChartOptions, ChartValue } from './data.js';
import { domain, fraction, incomplete, ink, known, pct, tickLabel } from './data.js';
import { ChartFrame, Plot } from './presentation.js';

export type ConvictionPoint = { id: string; label: string; grossPurchases: ChartValue; returnPercent: ChartValue };
export function ConvictionScatterChart({ points, ...props }: ChartOptions & { points: readonly ConvictionPoint[] }) {
  const title = props.title ?? 'Conviction vs. result';
  const rows = points.map(p => ({ id: p.id, label: p.label, values: [p.grossPurchases, p.returnPercent],
    note: !known(p.grossPurchases) || p.grossPurchases.plot <= 0 ? 'Not plotted · requires a positive gross purchase baseline'
      : !known(p.returnPercent) ? 'Not plotted · return unavailable' : undefined }));
  const marks = points.flatMap(p => known(p.grossPurchases) && p.grossPurchases.plot > 0 && known(p.returnPercent)
    ? [{ id: p.id, gross: p.grossPurchases.plot, result: p.returnPercent.plot }] : []);
  const xRange = domain(marks.map(m => m.result)), yRange = domain(marks.map(m => m.gross));
  const coords = marks.map(m => ({ id: m.id, x: fraction(m.result, xRange), y: 1 - fraction(m.gross, yRange),
    color: ink(m.result < 0 ? 'chart-return-negative' : m.result > 0 ? 'chart-return-positive' : 'text-muted') }));
  return <ChartFrame {...props} title={title} rows={rows} columns={['Gross purchases', 'Return incl. income']} rowLabel="Holding"
    plottable={coords.length > 0} partial={incomplete(rows) || coords.length !== points.length}>
    {({ active, inspect }) => <Plot label={title} range={yRange} format={props.formatTick}
      ends={[`${tickLabel(xRange[0])}%`, `${tickLabel(xRange[1])}%`]} xTitle="Return including recorded income (%)"
      onInspect={({ x, y, width, height }) => {
        const distance = (p: { x: number; y: number }) => Math.hypot((p.x - x) * width, (p.y - y) * height);
        inspect(coords.reduce((a, b) => distance(a) <= distance(b) ? a : b).id);
      }}>
      <line x1={pct(fraction(0, xRange))} x2={pct(fraction(0, xRange))} y1="0" y2="100%" className="ds-chart-zero" />
      {coords.map(p => <g key={p.id} className="ds-chart-point" data-active={p.id === active || undefined}>
        <circle cx={pct(p.x)} cy={pct(p.y)} r={4} fill={p.color} />
        {p.id === active && <circle cx={pct(p.x)} cy={pct(p.y)} r={7} fill="none" stroke={p.color} strokeWidth={1.5} />}
      </g>)}
    </Plot>}
  </ChartFrame>;
}
