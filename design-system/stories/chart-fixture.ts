import type { ChartItem, ChartValue, ConvictionPoint, HistoryPoint, InvestmentPeriod, ReturnPoint, SpendPeriod } from '../src/index.js';

// Already-formatted, single-currency fixtures. Geometry never supplies the printed precision.
export const v = (plot: number, display: string, partial = false): ChartValue => ({ plot, display, partial });
export const history: HistoryPoint[] = [
  { id: 'jun', label: 'Jun 2026', at: Date.UTC(2026, 5, 1), value: v(18240, '€18,240.00') },
  { id: 'jul', label: 'Jul 2026', at: Date.UTC(2026, 6, 1), value: v(19918, '€19,918.00') },
  { id: 'aug', label: 'Aug 2026', at: Date.UTC(2026, 7, 1), value: { plot: null, reason: 'USD 17,810.0000 · EUR rate unavailable' } },
  { id: 'sep', label: 'Sep 2026', at: Date.UTC(2026, 8, 1), value: v(22311, '€22,311.00') },
  { id: 'oct', label: 'Oct 2026', at: Date.UTC(2026, 9, 1), value: v(21650, '€21,650.00') },
  { id: 'nov', label: 'Nov 2026', at: Date.UTC(2026, 10, 1), value: v(24580, '€24,580.00') },
];
const amounts = [v(-420.8, '−€420.8000'), v(0, '€0.00'), null, v(540, '+€540.00'), v(-80, '−€80.00'), v(850.2, '+€850.20')];
const percents = [{ plot: null, reason: 'Gross baseline unavailable' } as const, null, null, v(4.02, '+4.0200%'), v(-.62, '−0.6200%'), v(6.48, '+6.4800%')];
export const returns = (measure: 'amount' | 'percent'): ReturnPoint[] => history.map((p, i) => ({
  ...p, source: i < 2 ? 'legacy' : 'current', value: (measure === 'amount' ? amounts : percents)[i],
}));
export const categories: ChartItem[] = [
  { id: 'home', label: 'Housing', value: v(980, '€980.00') }, { id: 'food', label: 'Groceries', value: v(280, '€280.00') },
  { id: 'transport', label: 'Transport', value: v(160, '€160.00') }, { id: 'credit', label: 'Returned purchase', value: v(-24, '−€24.00') },
];
export const spending: SpendPeriod[] = [
  { id: 'mon', label: 'Mon', dayToDay: v(36, '€36.00'), scheduledExpenses: v(48, '€48.00'), scheduledIncome: v(0, '€0.00'), budget: v(80, '€80.00') },
  { id: 'tue', label: 'Tue', dayToDay: v(62, '€62.00'), scheduledExpenses: v(28, '€28.00'), scheduledIncome: v(110, '€110.00'), budget: v(80, '€80.00') },
  { id: 'wed', label: 'Wed', dayToDay: v(-24, '−€24.00'), scheduledExpenses: v(0, '€0.00'), scheduledIncome: null, budget: v(80, '€80.00') },
  { id: 'thu', label: 'Thu', dayToDay: v(19.8, '€19.8000', true), scheduledExpenses: v(15, '€15.00'), scheduledIncome: v(0, '€0.00'), budget: v(80, '€80.00') },
];
export const monthlySpending: SpendPeriod[] = [
  { id: '2026-09', label: 'Sep 2026', scheduledExpenses: v(1120, '€1,120.00'), dayToDay: v(680, '€680.00'), scheduledIncome: v(2800, '€2,800.00'), budget: v(2000, '€2,000.00') },
  { id: '2026-10', label: 'Oct 2026', scheduledExpenses: v(1120, '€1,120.00'), dayToDay: v(900, '€900.00'), scheduledIncome: v(2200, '€2,200.00'), budget: v(2400, '€2,400.00') },
  { id: '2026-11', label: 'Nov 2026', scheduledExpenses: v(1180, '€1,180.00'), dayToDay: v(760, '€760.00'), scheduledIncome: v(2500, '€2,500.00'), budget: v(2100, '€2,100.00') },
];
export const investment: InvestmentPeriod[] = [
  { id: 'aug', label: 'Aug', purchases: v(420, '€420.00'), cashAdded: v(640, '€640.00'), income: v(18, '€18.00') },
  { id: 'sep', label: 'Sep', purchases: v(-180, '−€180.00'), cashAdded: v(250, '€250.00'), income: v(0, '€0.00') },
  { id: 'oct', label: 'Oct', purchases: v(370, '€370.00'), cashAdded: v(-180, '−€180.00'), income: null },
  { id: 'nov', label: 'Nov', purchases: v(320, '€320.00'), cashAdded: v(440, '€440.00'), income: v(23.18, '€23.1800') },
];
export const positions: ConvictionPoint[] = [
  { id: 'equity', label: 'Global equity ETF', grossPurchases: v(12000, '€12,000.00'), returnPercent: v(9.83, '+9.8300%') },
  { id: 'bonds', label: 'European bond fund', grossPurchases: v(2250, '€2,250.00'), returnPercent: v(-9.89, '−9.8900%') },
  { id: 'fund', label: 'Emerging markets', grossPurchases: v(6800, '€6,800.00'), returnPercent: v(2.1, '+2.1000%') },
  { id: 'cash', label: 'Cash reserve', grossPurchases: v(0, '€0.00'), returnPercent: null },
];
