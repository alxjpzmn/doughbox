import type { HoldingPositionProps } from '../src/holding.js';
import type { ChartItem } from '../src/charts/data.js';

// A recorded EUR snapshot: plot is chart geometry, never a source for printed values.
export const recordedPortfolioValue = '€22,180.44';

type PositionFixture = { id: string; label: string; context: string; plot: number | null; props: HoldingPositionProps };
function position(id: string, plot: number | null, props: HoldingPositionProps): PositionFixture {
  return { id, label: props.name, context: `${props.assetClass} · ${props.origin === 'manual' ? 'Manual' : 'Imported'}`, plot, props };
}

export const positions: PositionFixture[] = [
  position('gold-bullion', 2012.50, {
    name: 'Gold bullion', assetClass: 'Gold', origin: 'manual',
    quantity: '25.000000', unit: 'g', valuation: '€2,012.50',
    price: {
      state: 'stale', unitPrice: '€80.500000 / g', source: 'Written dealer appraisal',
      eventTime: { dateTime: '2026-09-30', label: '30 Sep 2026' },
      receivedTime: { dateTime: '2026-10-02T14:16:00Z', label: '2 Oct 2026, 14:16 UTC' },
    },
  }),
  position('allocated-gold', 945.15, {
    name: 'Allocated gold', assetClass: 'Gold', origin: 'imported',
    quantity: '0.375000', unit: 'troy oz', valuation: '€945.15',
    price: {
      state: 'current', unitPrice: '€2,520.4000 / troy oz', source: 'Custodian quote file', venue: 'London bullion market',
      eventTime: { dateTime: '2026-11-20T15:00:00Z', label: '20 Nov 2026, 15:00 UTC' },
      receivedTime: { dateTime: '2026-11-20T15:08:00Z', label: '20 Nov 2026, 15:08 UTC' },
    },
  }),
  position('loan', null, {
    name: 'Private loan', assetClass: 'Private debt', origin: 'manual',
    quantity: '1.0000', unit: 'note', valuation: null, price: { state: 'missing' },
  }),
  position('income-notes', 3870.00, {
    name: 'Income notes', assetClass: 'Private debt', origin: 'imported',
    quantity: '4.0000', unit: 'notes', valuation: '€3,870.00',
    price: {
      state: 'stale', unitPrice: '€967.5000 / note', source: 'Quarterly issuer statement',
      eventTime: { dateTime: '2026-09-30', label: '30 Sep 2026' },
      receivedTime: { dateTime: '2026-10-09', label: '9 Oct 2026' },
    },
  }),
  position('cash-on-hand', 145.40, {
    name: 'Cash on hand', assetClass: 'Cash', origin: 'manual',
    quantity: '145.40', unit: 'EUR', valuation: '€145.40',
    price: {
      state: 'current', unitPrice: '€1.00 / EUR', source: 'EUR cash count',
      eventTime: { dateTime: '2026-11-20', label: '20 Nov 2026' },
    },
  }),
  position('cash', 0, {
    name: 'Brokerage cash', assetClass: 'Cash', origin: 'imported',
    quantity: '0.00', unit: 'EUR', valuation: '€0.00',
    price: {
      state: 'current', unitPrice: '€1.00 / EUR', source: 'EUR account statement',
      eventTime: { dateTime: '2026-11-20', label: '20 Nov 2026' },
      receivedTime: { dateTime: '2026-11-20T17:42:00Z', label: '20 Nov 2026, 17:42 UTC' },
    },
  }),
  position('equity', 13180, {
    name: 'Global equity ETF', assetClass: 'Equities', origin: 'imported',
    quantity: '100.0000', unit: 'shares', valuation: '€13,180.00',
    price: {
      state: 'current', unitPrice: '€131.8000 / share', source: 'Broker close file', venue: 'Xetra',
      eventTime: { dateTime: '2026-11-20T16:30:00Z', label: '20 Nov 2026, 16:30 UTC' },
      receivedTime: { dateTime: '2026-11-20T16:41:00Z', label: '20 Nov 2026, 16:41 UTC' },
    },
  }),
  position('bonds', 2027.39, {
    name: 'European bond fund', assetClass: 'Bonds', origin: 'imported',
    quantity: '10.000000', unit: 'units', valuation: '€2,027.3900',
    price: {
      state: 'current', unitPrice: '€202.7390 / unit', source: 'Fund administrator NAV',
      eventTime: { dateTime: '2026-11-20', label: '20 Nov 2026' },
      receivedTime: { dateTime: '2026-11-20T18:05:00Z', label: '20 Nov 2026, 18:05 UTC' },
    },
  }),
];

export const rankedPositions: ChartItem[] = positions.map(({ id, label, plot, props }) => ({
  id, label, value: plot !== null && props.valuation !== null
    ? { plot, display: props.valuation } : { plot: null, reason: 'Unpriced' },
}));
