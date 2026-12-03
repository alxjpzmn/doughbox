/** `plot` is only a coordinate. The host owns units, precision and the exact display string. */
export type ChartValue = { plot: number; display: string; partial?: boolean } | { plot: null; reason: string } | null;
export type ChartStatus = 'ready' | 'partial' | 'loading' | 'empty' | 'unavailable' | 'error';
export type ChartOptions = {
  unit: string; title?: string; description?: string; state?: ChartStatus; stateMessage?: string;
  formatTick?: (value: number) => string;
};
export type ChartItem = { id: string; label: string; value: ChartValue };
export type ChartRow = { id: string; label: string; values: ChartValue[]; note?: string };
export type Domain = readonly [number, number];

export function known(v: ChartValue): v is { plot: number; display: string; partial?: boolean } {
  return v != null && v.plot !== null && Number.isFinite(v.plot);
}
export function valueText(v: ChartValue) {
  return known(v) ? `${v.partial ? 'Partial · ' : ''}${v.display}` : v?.plot === null ? v.reason : 'Unavailable';
}
export const hasValues = (rows: readonly ChartRow[]) => rows.some(r => r.values.some(known));
export const incomplete = (rows: readonly ChartRow[]) => rows.some(r => r.values.some(v => !known(v) || v.partial));

/** A signed domain keeps zero at the middle when values cross it. A zero series still has a scale. */
export function domain(values: readonly number[], includeZero = true): Domain {
  let lo = Infinity, hi = -Infinity;
  for (const v of values) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (lo > hi || (lo === 0 && hi === 0)) return [0, 1];
  if (includeZero || lo === hi) {
    lo = Math.min(lo, 0); hi = Math.max(hi, 0);
    if (lo < 0 && hi > 0) { const extent = Math.max(-lo, hi); return [-extent, extent]; }
  }
  return [lo, hi];
}
export function fraction(value: number, [lo, hi]: Domain) {
  // Keep the geometry finite even for very large, mixed-sign coordinates.
  const span = hi - lo;
  return hi === lo ? .5 : Number.isFinite(span) ? (value - lo) / span : (value / 2 - lo / 2) / (hi / 2 - lo / 2);
}
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumSignificantDigits: 3 });
export const tickLabel = (n: number) => n !== 0 && Math.abs(n) < .001 ? n.toExponential(1) : compact.format(n);
const detailed = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 12 });
export function axisLabels([lo, hi]: Domain, format?: (n: number) => string) {
  const values = [hi, lo / 2 + hi / 2, lo];
  let labels = values.map(format ?? tickLabel);
  // A narrow net-worth range must not read "24.6K" on every grid line.
  if (!format && new Set(labels).size < new Set(values).size) {
    labels = values.map(v => Math.abs(v) >= .001 && Math.abs(v) < 1e15 ? detailed.format(v) : String(v));
    if (new Set(labels).size < new Set(values).size) labels = values.map(String);
  }
  if (values[1] === lo || values[1] === hi) labels[1] = '';
  return labels;
}
export const pct = (v: number) => `${100 * v}%`;
export const ink = (role: string) => `var(--ds-${role})`;
export const itemInks = ['chart-day-to-day', 'account-savings', 'chart-recurring-incoming', 'chart-budgeted', 'chart-recurring-outgoing'].map(ink);
