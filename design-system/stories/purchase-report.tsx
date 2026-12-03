import { useState } from 'react';
import { ActionMenu, Card, Heading, RangePicker } from '../src/index.js';
import type { DateRangeValue } from '../src/index.js';

const purchases = [
  { date: '2026-10-30', merchant: 'Station bakery', cents: 690 },
  { date: '2026-11-10', merchant: 'Market groceries', cents: 1860 },
  { date: '2026-11-13', merchant: 'Pharmacy', cents: 940 },
  { date: '2026-11-18', merchant: 'Dinner', cents: 2400 },
];
const euros = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });

export function PurchaseReport({ initial, locked = false }: { initial: DateRangeValue | null; locked?: boolean }) {
  const [range, setRange] = useState(initial);
  const [showAmounts, setShowAmounts] = useState(true);
  const rows = purchases.filter(row => !range || (row.date >= range.start && row.date <= range.end));
  return <div className="story-stack">
    <Heading>{locked ? 'Archived spending report' : 'Spending report'}</Heading>
    <p className="ds-muted">{locked ? 'The reporting period is fixed for this archived statement.' : 'Filter posted purchases from your Main account.'}</p>
    <RangePicker label="Reporting period" min="2026-10-01" max="2026-11-20" value={range} onValueChange={setRange} disabled={locked} />
    <Card>
      <div className="story-ledger-heading">
        <Heading level={3}>Posted purchases</Heading>
        <ActionMenu label="Purchase report actions" commands={[
          { id: 'amounts', label: showAmounts ? 'Hide amounts' : 'Show amounts', onAction: () => setShowAmounts(!showAmounts) },
          { id: 'reset', label: 'Clear reporting period', disabled: locked || !range, onAction: () => setRange(null) },
        ]} />
      </div>
      <p role="status">{rows.length} {rows.length === 1 ? 'purchase' : 'purchases'} · {showAmounts ? euros.format(rows.reduce((sum, row) => sum + row.cents, 0) / 100) : 'Amounts hidden'}</p>
      <ul className="story-purchases">{rows.map(row => <li key={row.date}>
        <span className="story-purchase-identity"><span>{row.merchant}</span><time className="story-caption" dateTime={row.date}>{row.date}</time></span>
        {showAmounts && <span className="ds-amount">{euros.format(row.cents / 100)}</span>}
      </li>)}</ul>
      {!rows.length && <p className="ds-muted">No posted purchases in this period.</p>}
    </Card>
  </div>;
}
