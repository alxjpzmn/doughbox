import { InvestmentEvent, Receipt } from '../src/index.js';
import type { ReceiptProps, TimelineMonth } from '../src/index.js';

const mainAccount = { label: 'via Main account', href: '/accounts/main' };
const brokerage = { label: 'via brokerage account', href: '/accounts/brokerage' };

function recordedOn(date: string, label: string) {
  return { date, rows: [{ id: 'date', term: 'Date', value: <time dateTime={date}>{label}</time> }] };
}
const nov20 = recordedOn('2026-11-20', '20 November 2026');
const nov18 = recordedOn('2026-11-18', '18 November 2026');
const nov12 = recordedOn('2026-11-12', '12 November 2026');
const oct30 = recordedOn('2026-10-30', '30 October 2026');
const oct27 = recordedOn('2026-10-27', '27 October 2026');

const activityMonths = (main: NonNullable<ReceiptProps['account']>, broker: NonNullable<ReceiptProps['account']>): readonly TimelineMonth[] => [
  {
    id: '2026-11', label: 'November 2026', total: { state: 'known', value: '€24.00', direction: 'spent' },
    days: [
      {
        date: nov18.date, label: 'Wednesday, 18th', total: { state: 'known', value: '€24.00', direction: 'spent' },
        entries: [
          { id: 'dinner', row: <Receipt title="Dinner" time="18:42" icon="🍝" amount="€24.00" direction="outgoing" account={main} detailRows={nov18.rows}
            split={{ fullTotal: '€72.00', paidBy: 'You', summary: 'Split with 2 friends' }} /> },
          { id: 'buy', row: <InvestmentEvent kind="buy" instrument="Global equity ETF" time="14:35" amount="€1,524.16" source="CSV import"
            account={broker} detailRows={nov18.rows} comment="12.345678 shares @ €123.456789" /> },
        ],
      },
      {
        date: nov12.date, label: 'Thursday, 12th', total: { state: 'none' },
        entries: [
          { id: 'dividend', row: <InvestmentEvent kind="dividend" instrument="Global equity ETF" time="15:10" amount="€120.00" source="CSV import"
            account={broker} detailRows={nov12.rows} comment="Gross income before withholding" /> },
          { id: 'transfer', row: <Receipt title="Savings transfer" time="08:05" icon="💸" amount="€350.00" direction="transfer"
            account={main} detailRows={nov12.rows} comment="Moved to Savings." /> },
        ],
      },
    ],
  },
  {
    id: '2026-10', label: 'October 2026', total: { state: 'known', value: '€2,800.00', direction: 'surplus' },
    days: [
      {
        date: oct30.date, label: 'Friday, 30th', total: { state: 'known', value: '€2,800.00', direction: 'surplus' },
        entries: [
          { id: 'balance', row: <InvestmentEvent kind="balance" time="11:30" amount="€24,710.00" source="Manual" taxExcluded
            detailRows={oct30.rows} comment="Absolute balance snapshot—not income" /> },
          { id: 'salary', row: <Receipt title="Salary" time="09:00" icon="💼" amount="€2,800.00" account={main} direction="incoming" detailRows={oct30.rows} /> },
        ],
      },
      {
        date: oct27.date, label: 'Tuesday, 27th', total: { state: 'none' },
        entries: [
          { id: 'valuation', row: <InvestmentEvent kind="valuation" instrument="Physical gold" time="17:05" amount="€11,240.00"
            source="Manual" taxExcluded detailRows={oct27.rows} comment="Absolute valuation—not a cash flow" /> },
        ],
      },
    ],
  },
];

export const months = activityMonths(mainAccount, brokerage);
// The isolated finance story has no app router; its account links are native fragment links.
export const standaloneMonths = activityMonths(
  { ...mainAccount, href: '#account-main', target: '_self' },
  { ...brokerage, href: '#account-brokerage', target: '_self' },
);

// Two everyday receipts, followed by the same split and investment records.
export const desktopMonths: readonly TimelineMonth[] = [
  { ...months[0], total: { state: 'known', direction: 'spent', value: '€40.60' }, days: [
    { date: nov20.date, label: 'Friday, 20th', total: { state: 'known', direction: 'spent', value: '€16.60' }, entries: [
      { id: 'market', row: <Receipt title="Market groceries" icon="🥕" time="12:10" amount="€12.40" direction="outgoing" account={mainAccount} detailRows={nov20.rows} /> },
      { id: 'coffee', row: <Receipt title="Corner café" icon="☕" time="08:14" amount="€4.20" direction="outgoing" account={mainAccount} detailRows={nov20.rows} /> },
    ] },
    ...months[0].days,
  ] },
  ...months.slice(1),
];
