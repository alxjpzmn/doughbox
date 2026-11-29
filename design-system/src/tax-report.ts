import type { DateRangeValue } from './range-picker.js';

/** Dates are inclusive UTC calendar dates. Financial strings are already formatted by the host. */
export type TaxSummaryEntry = {
  id: string;
  item: string;
  code: string | null;
  amount: string | null;
  scope: 'Recorded' | 'Gross' | 'Estimated';
};

/** A label is unique within its group. Null means unavailable, never a monetary zero. */
export type TaxFact = { label: string; value: string | null };

export type TaxTransaction = {
  id: string;
  title: string;
  date: string;
  broker: string;
  isin?: string;
  classification: string;
  recorded: readonly TaxFact[];
  estimates: readonly TaxFact[];
  source: { reference: string; origin: string; facts: readonly TaxFact[] } | null;
};

export type TaxInstrumentBasis = {
  name: string;
  isin: string;
  broker: string;
  units: string | null;
  averageUnitCost: string | null;
  /** Explanation from the host when acquisition history is incomplete. */
  historyGap?: string;
};

export type TaxReportSnapshot = {
  period: DateRangeValue;
  /** ISO instant with a UTC designator or explicit offset, not a local date. */
  calculatedAt: string;
  currency: string;
  summary: readonly TaxSummaryEntry[];
  transactions: readonly TaxTransaction[];
  instrumentCosts: readonly TaxInstrumentBasis[];
  limitations: readonly string[];
  /** Download of this saved revision, when the host has one. */
  download?: { href: string; filename: string };
};
