import { useId } from 'react';
import { DataTable, type Column } from './collections.js';
import { EmptyState, InlineAlert, MetadataList } from './feedback.js';
import { Amount, Heading } from './foundations.js';
import type { DateRangeValue } from './range-picker.js';
import type { TaxReportSnapshot, TaxSummaryEntry } from './tax-report.js';

export type TaxSummaryProps = {
  period: DateRangeValue;
  report: Pick<TaxReportSnapshot, 'period' | 'calculatedAt' | 'currency' | 'summary' | 'limitations' | 'download'> | null;
};

const columns: readonly Column<TaxSummaryEntry>[] = [
  { key: 'item', label: 'Item', rowHeader: true, value: row => row.item },
  { key: 'code', label: 'Tax code', value: row => row.code ?? 'Unavailable' },
  { key: 'amount', label: 'Amount', numeric: true, value: row => row.amount === null ? 'Unavailable' : <Amount value={row.amount} /> },
  { key: 'scope', label: 'Scope', value: row => row.scope },
];

function CalculationTime({ value }: { value: string }) {
  if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return <>Unavailable</>;
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return <>Unavailable</>;
  return <time dateTime={value}>{date.toISOString().replace('T', ' ').replace(/(?:\.000)?Z$/, ' UTC')}</time>;
}

export function TaxSummary({ period, report }: TaxSummaryProps) {
  const id = useId();
  const saved = report?.period.start === period.start && report.period.end === period.end ? report : null;
  return <section className="ds-tax-summary" aria-labelledby={id}>
    <Heading id={id}>Tax summary</Heading>
    <p className="ds-tax-period">Inclusive UTC period: <time dateTime={period.start}>{period.start}</time> to <time dateTime={period.end}>{period.end}</time></p>
    {saved ? <>
      <MetadataList compact rows={[
        { id: 'time', term: 'Calculated at', value: <CalculationTime value={saved.calculatedAt} /> },
        { id: 'currency', term: 'Report currency', value: saved.currency },
      ]} />
      <DataTable label="Tax summary" columns={columns} rows={saved.summary} rowKey={row => row.id}
        empty="No summary items were recorded in this saved report." />
      {saved.limitations.length > 0 && <InlineAlert title="Report limitations" tone="warning">
        <ul>{saved.limitations.map((limitation, index) => <li key={index}>{limitation}</li>)}</ul>
      </InlineAlert>}
      {saved.download && <a className="ds-tax-download" href={saved.download.href} download={saved.download.filename}>Download detailed report (JSON)</a>}
    </> : <EmptyState title="No saved report for this period" />}
    <p className="ds-tax-notice">For preparation only. This summary does not calculate tax payable.</p>
  </section>;
}
