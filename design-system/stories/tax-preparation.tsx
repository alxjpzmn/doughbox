import { Disclosure, Field, Select, TaxInstrumentCost, TaxSummary, TaxTransactionDetail } from '../src/index.js';
import type { DateRangeValue, TaxReportSnapshot } from '../src/index.js';
import { novemberReport, octoberReport, septemberPeriod } from './tax-fixture.js';

type PeriodOption = {
  value: string; label: string; period: DateRangeValue; report: TaxReportSnapshot | null;
};
export const taxPeriods: readonly PeriodOption[] = [
  { value: novemberReport.period.start, label: 'November 2026', period: novemberReport.period, report: novemberReport },
  { value: octoberReport.period.start, label: 'October 2026', period: octoberReport.period, report: octoberReport },
  { value: septemberPeriod.start, label: 'September 2026', period: septemberPeriod, report: null },
];

export function TaxPreparation({ selected, onChange }: { selected: PeriodOption; onChange: (period: PeriodOption) => void }) {
  const { period, report } = selected;
  return <div className="story-stack">
    <Field label="Tax reporting period" hint="Changing the period opens its saved report. It does not run a calculation.">
      <Select options={taxPeriods} value={selected.value} onValueChange={value => {
        const next = taxPeriods.find(option => option.value === value);
        if (next) onChange(next);
      }} />
    </Field>
    <TaxSummary period={period} report={report} />
    {report && <div className="story-stack" key={selected.value}>
      <Disclosure label={`Transaction details (${report.transactions.length})`}>
        {report.transactions.length ? <ul className="story-tax-evidence" role="list" aria-label="Transactions in this report">
          {report.transactions.map(transaction => <li key={transaction.id}><TaxTransactionDetail transaction={transaction} /></li>)}
        </ul> : <p>No transactions were recorded for this period.</p>}
      </Disclosure>
      <Disclosure label={`Instrument cost basis (${report.instrumentCosts.length})`}>
        {report.instrumentCosts.length ? <ul className="story-tax-evidence" role="list" aria-label="Cost basis by broker and ISIN">
          {report.instrumentCosts.map(basis => <li key={`${basis.broker}:${basis.isin}`}><TaxInstrumentCost basis={basis} /></li>)}
        </ul> : <p>No instrument costs were recorded for this period.</p>}
      </Disclosure>
    </div>}
  </div>;
}
