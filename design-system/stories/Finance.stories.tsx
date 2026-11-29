import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { AccountBalance, ActivityTimeline, Heading, InvestmentEvent, PortfolioMetric, Receipt } from '../src/index.js';
import type { InvestmentKind } from '../src/index.js';
import { standaloneMonths } from './activity-fixture.js';
import { accounts } from './account-fixture.js';

const meta = { title: 'Finance/Activity and balances', component: ActivityTimeline } satisfies Meta<typeof ActivityTimeline>;
export default meta;
type Story = StoryObj;

export const MixedHistory: Story = {
  render: () => <div className="story-stack">
    <ActivityTimeline months={standaloneMonths} />
    <section className="story-stack" aria-label="Linked accounts">
      <Heading>Linked accounts</Heading>
      <div className="story-grid">{accounts.filter(({ value }) => value === 'main' || value === 'brokerage').map((account) => (
        <section id={`account-${account.value}`} aria-label={account.label} tabIndex={-1} key={account.value}>
          <AccountBalance label={account.label} amount={account.balance} category={account.category} categoryRole={account.categoryRole} asOf={account.asOf} />
        </section>
      ))}</div>
    </section>
  </div>,
  play: async ({ canvas, canvasElement, userEvent }) => {
    await expect(canvas.getByRole('heading', { name: 'Spent in November 2026' })).toBeVisible();
    await expect(canvas.getByText('Your share')).toBeVisible();
    await expect(canvas.getAllByText('No receipt cash flow')).toHaveLength(2);
    await expect(canvas.getAllByText('Not cash flow')).toHaveLength(2);
    const body = within(canvasElement.ownerDocument.body);
    const buy = canvas.getByRole('button', { name: 'View details for Buy · Global equity ETF' });
    await userEvent.click(buy);
    const investment = within(await body.findByRole('dialog', { name: 'Buy · Global equity ETF' }));
    await expect(investment.getByText('12.345678 shares @ €123.456789')).toBeVisible();
    const brokerage = investment.getByRole('link', { name: 'via brokerage account' });
    await expect(brokerage).toHaveAttribute('href', '#account-brokerage');
    await userEvent.click(brokerage);
    await waitFor(() => expect(canvas.getByRole('region', { name: 'Brokerage' })).toHaveFocus());

    const dinner = within(canvas.getByRole('article', { name: 'Dinner' }));
    await expect(dinner.queryByText('via Main account')).not.toBeInTheDocument();
    const view = dinner.getByRole('button', { name: 'View details for Dinner' });
    view.focus();
    await userEvent.keyboard('{Enter}');
    const receipt = within(await body.findByRole('dialog', { name: 'Dinner' }));
    await expect(receipt.getByText('€72.00')).toBeVisible();
    await expect(receipt.getByText('18 November 2026')).toBeVisible();
    await expect(receipt.getByRole('link', { name: 'via Main account' })).toHaveAttribute('href', '#account-main');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(view).toHaveFocus());
  },
};

export const ReceiptBand: Story = {
  render: () => <div className="story-stack">
    <Receipt title="Lunch with friends and a very long merchant name" time="12:30" icon="🍝" direction="outgoing"
      amount="£24.00" baseAmount="€27.85" account={{ label: 'via Main account', href: '/accounts/main' }}
      split={{ fullTotal: '£72.00', paidBy: 'Jamie', summary: 'Split with 2 friends' }}
      comment="Your share is separate from the original total." />
    <Receipt title="Salary" time="09:00" amount="€2,800.00" direction="incoming" />
    <Receipt title="Savings transfer" time="19:30" amount="€350.00" direction="transfer" />
    <Receipt title="Property settlement on the joint account" time="10:15" icon="🏠" amount="€1,234,567.89" direction="outgoing" />
  </div>,
  play: async ({ canvas }) => {
    const receipt = within(canvas.getByRole('article', { name: /Lunch with friends/ }));
    await expect(receipt.queryByText(/Main account/)).not.toBeInTheDocument();
  },
};
const kinds: [InvestmentKind, string, string?][] = [
  ['buy', '€1,524.16', '12.345678 shares @ €123.456789'],
  ['sell', '€64.20', '0.5 shares @ €128.40'],
  ['dividend', '€120.00', 'Gross income before withholding'],
  ['interest', '€2.80', 'Broker cash interest'],
  ['fx', '€92.50', '100.00 USD @ recorded FX'],
  ['deposit', '€350.00'], ['valuation', '€11,240.00'], ['balance', '€24,710.00'],
];
export const InvestmentKinds: Story = {
  render: () => <div className="story-stack">{kinds.map(([kind, amount, comment]) => (
    <InvestmentEvent key={kind} kind={kind} amount={amount} comment={comment}
      source={kind === 'valuation' || kind === 'balance' ? 'Manual' : 'CSV import'}
      taxExcluded={kind === 'valuation' || kind === 'balance'} />
  ))}</div>,
};
export const BalanceStates: Story = {
  render: () => <div className="story-stack">
    <AccountBalance label="Main account" amount="€4,200.00" category="Cash" categoryRole="checking" asOf="2 days ago" href="/accounts/main" />
    <div className="story-grid">
      <PortfolioMetric label="Cash" result={{ state: 'complete', value: '€0.00' }} />
      <PortfolioMetric label="Known value" result={{ state: 'partial', value: '€15,207.39' }} />
      <PortfolioMetric label="Portfolio value" result={{ state: 'unavailable' }} />
    </div>
  </div>,
};
