import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import {
  AllocationChart, Button, CategoryAllocationChart, ChartDataState, ChartTooltip, ConvictionScatterChart,
  HoldingsRankChart, InvestmentActivityChart, NetWorthChart, PnlHistoryChart, SpendChart, Tabs,
} from '../src/index.js';
import { categories, history, investment, monthlySpending, positions, returns, spending, v } from './chart-fixture.js';
import { rankedPositions } from './holding-fixture.js';

const meta = {
  title: 'Charts/Financial charts',
  decorators: [Story => <div className="story-stack story-charts"><Story /></div>],
  parameters: { docs: { description: { component: 'Hover or tap a mark, use the observation picker, or open the exact data table. Numbers are supplied by the host; a missing observation is not a zero.' } } },
} satisfies Meta;
export default meta;
type Story = StoryObj;

export const NetWorth: Story = {
  render: () => <NetWorthChart points={history} unit="EUR" description="Assets less liabilities · monthly snapshots" />,
};
function HistoryMeasure() {
  const [measure, setMeasure] = useState<'amount' | 'percent'>('amount');
  return <>
    <div className="story-row" role="group" aria-label="Return measure">{(['amount', 'percent'] as const).map(m =>
      <Button key={m} variant={measure === m ? 'solid' : 'outline'} aria-pressed={measure === m}
        onClick={() => setMeasure(m)}>{m === 'amount' ? 'P&L amount' : 'Return %'}</Button>)}</div>
    <PnlHistoryChart unit={measure === 'amount' ? 'EUR' : '%'} points={returns(measure)}
      description="Recorded income included · gaps have no saved comparable value" />
  </>;
}
export const PnlHistory: Story = {
  name: 'P&L history', render: () => <HistoryMeasure />,
  play: async ({ canvas, userEvent }) => {
    const picker = canvas.getByRole('combobox', { name: 'Inspect observation in P&L history' });
    await expect(picker).toHaveValue('');
    await userEvent.selectOptions(picker, 'jun');
    await expect(canvas.getByText('−€420.8000', { selector: 'dd' })).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Return %' }));
    await expect(canvas.getByText('Gross baseline unavailable', { selector: 'dd' })).toBeVisible();
    await userEvent.click(canvas.getByText('View exact data'));
    await expect(within(canvas.getByRole('table')).getByText('−0.6200%')).toBeVisible();
    await userEvent.click(canvas.getByText('View exact data'));
    await userEvent.click(canvas.getByRole('button', { name: 'P&L amount' }));
    await userEvent.selectOptions(picker, '');
  },
};
export const Spend: Story = {
  render: () => <Tabs label="Spending period" items={[
    { id: 'monthly', label: 'Monthly', periods: monthlySpending }, { id: 'daily', label: 'Daily', periods: spending },
  ].map(({ id, label, periods }) => ({ id, label, content: <SpendChart periods={periods} unit="EUR"
    description="Bars show your share of expenses. The lines connect each period’s scheduled income and budget; missing values leave gaps." /> }))} />,
};
export const InvestmentActivity: Story = {
  render: () => <InvestmentActivityChart periods={investment} unit="EUR" description="Monthly flows · income before withholding" />,
};
export const Allocation: Story = {
  render: () => <AllocationChart unit="EUR" description="Signed account balances" items={[
    { id: 'cash', label: 'Checking', value: v(4200, '€4,200.00') },
    { id: 'savings', label: 'Savings', value: v(8100, '€8,100.00') },
    { id: 'debt', label: 'Debt', value: v(-2480, '−€2,480.00') },
  ]} />,
};
export const CategoryAllocation: Story = {
  render: () => <CategoryAllocationChart items={categories} unit="EUR" description="Eligible receipt shares this month" />,
};
export const HoldingsRank: Story = {
  render: () => <HoldingsRankChart items={rankedPositions} unit="EUR" description="Known positions by value · unpriced holdings listed last" />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: /Private loan/ }));
    await expect(canvas.getByText('Unpriced', { selector: 'dd' })).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: /Brokerage cash/ }));
    await expect(canvas.getByText('€0.00', { selector: 'dd' })).toBeVisible();
    await userEvent.selectOptions(canvas.getByRole('combobox'), '');
  },
};
export const ConvictionScatter: Story = {
  render: () => <ConvictionScatterChart points={positions} unit="EUR" description="Gross purchases against signed return · positive purchase baselines only" />,
};
function Recover() {
  const [failed, setFailed] = useState(true);
  return failed ? <ChartDataState state="error" message="Saved history could not be loaded."
    action={<Button variant="outline" onClick={() => setFailed(false)}>Retry</Button>} />
    : <NetWorthChart unit="EUR" points={history} />;
}
export const DataStates: Story = {
  render: () => <>
    <ChartDataState state="loading" /><NetWorthChart title="No activity yet" unit="EUR" points={[]} />
    <NetWorthChart title="Missing valuation" unit="EUR" points={[{ ...history[0], value: { plot: null, reason: 'Price unavailable' } }]} />
    <NetWorthChart title="Recorded zero" unit="EUR" points={[{ ...history[0], value: v(0, '€0.0000') }]} /><Recover />
  </>,
};
export const ExactReadout: Story = {
  render: () => <ChartTooltip label="November 2026" entries={[
    { label: 'Known return', value: v(-1.25, '−1.250000%', true) }, { label: 'Gross purchases', value: v(2400, '€2,400.00') },
  ]} note="One holding has no quoted price." />,
};
