import type { DateRangeValue, TaxReportSnapshot } from '../src/index.js';

const isin = 'IE00DEMO0017';
const instrument = 'Example Global Equity';

// Embed only this synthetic dataset. A real host supplies a download for the saved revision.
function withExport(report: Omit<TaxReportSnapshot, 'download'>): TaxReportSnapshot {
  const json = JSON.stringify({ purpose: 'Synthetic preparation report, not tax payable.', ...report }, null, 2);
  return { ...report, download: {
    href: `data:application/json;charset=utf-8,${encodeURIComponent(json)}`,
    filename: `tax-preparation_${report.period.start}_${report.period.end}.json`,
  } };
}

export const novemberReport = withExport({
  period: { start: '2026-11-01', end: '2026-11-30' },
  calculatedAt: '2026-12-01T08:35:00Z', currency: 'EUR',
  summary: [
    { id: 'gains', item: 'Capital gains', code: 'KZ 731', amount: '€0.00', scope: 'Recorded' },
    { id: 'losses', item: 'Capital losses', code: 'KZ 732', amount: '€0.00', scope: 'Recorded' },
    { id: 'dividends', item: 'Dividends', code: 'KZ 897/898', amount: '€120.00', scope: 'Gross' },
    { id: 'interest', item: 'Cash interest', code: 'KZ 465', amount: '€18.40', scope: 'Gross' },
    { id: 'credit', item: 'Dividend credit', code: 'KZ 984/998', amount: null, scope: 'Estimated' },
  ],
  transactions: [
    {
      id: 'dividend-nov15', title: 'Global equity dividend', date: '2026-11-15', broker: 'Harbor Securities', isin,
      classification: 'Treaty eligibility needs annual review',
      recorded: [{ label: 'Gross recorded income', value: '€120.0000' }, { label: 'Recorded withholding', value: '€18.0000' }],
      estimates: [{ label: 'Estimated dividend credit', value: null }],
      source: { reference: 'DEMO-DIV-015', origin: 'Harbor Securities · November dividend statement', facts: [
        { label: 'Statement line', value: '42' }, { label: 'Gross in source currency', value: 'US$132.0000' },
        { label: 'Withheld in source currency', value: 'US$19.8000' },
      ] },
    },
    {
      id: 'interest-nov28', title: 'Cash interest', date: '2026-11-28', broker: 'Northline Brokerage',
      classification: 'Reported as gross cash interest',
      recorded: [{ label: 'Gross recorded income', value: '€18.40' }, { label: 'Recorded withholding', value: '€0.00' }],
      estimates: [], source: null,
    },
  ],
  instrumentCosts: [
    { name: instrument, isin, broker: 'Harbor Securities', units: '12.345678', averageUnitCost: '€101.234567' },
    { name: instrument, isin, broker: 'Northline Brokerage', units: '4.000000', averageUnitCost: null,
      historyGap: 'The opening transfer records four units but no acquisition price.' },
  ],
  limitations: ['The dividend statement records withholding, not treaty eligibility. No credit estimate is available.',
    'One opening transfer has no acquisition price. See the Northline Brokerage cost basis.'],
});

export const octoberReport = withExport({
  period: { start: '2026-10-01', end: '2026-10-31' },
  calculatedAt: '2026-11-01T08:35:00Z', currency: 'EUR',
  summary: [{ id: 'interest', item: 'Cash interest', code: 'KZ 465', amount: '€0.00', scope: 'Gross' }],
  transactions: [], instrumentCosts: [], limitations: [],
});

export const septemberPeriod: DateRangeValue = { start: '2026-09-01', end: '2026-09-30' };
