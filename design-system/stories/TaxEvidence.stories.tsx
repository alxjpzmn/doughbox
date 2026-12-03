import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { Heading, TaxInstrumentCost, TaxTransactionDetail } from '../src/index.js';
import { novemberReport } from './tax-fixture.js';

const meta = {
  title: 'Reports/Tax evidence', component: TaxTransactionDetail, subcomponents: { TaxInstrumentCost },
  parameters: { docs: { description: { component: 'Amounts and provenance come from the host. Recorded cash, estimates and the original broker entry are distinct. Each cost basis belongs to one broker and ISIN.' } } },
} satisfies Meta<typeof TaxTransactionDetail>;
export default meta;
type Story = StoryObj;

function definition(group: HTMLElement, label: string) {
  return within(group).getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;
}

export const TransactionSource: Story = {
  render: () => <div className="story-stack">
    <header><Heading>Transaction evidence</Heading>
      <p className="story-caption">November report · Recorded activity and estimates are shown separately.</p>
    </header>
    {novemberReport.transactions.map(transaction => <TaxTransactionDetail key={transaction.id} transaction={transaction} />)}
  </div>,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dividend = within(canvas.getByRole('article', { name: 'Global equity dividend' }));
    await expect(definition(dividend.getByRole('region', { name: 'Estimates' }), 'Estimated dividend credit')).toBe('Unavailable');
    const opener = dividend.getByRole('button', { name: 'View source event for Global equity dividend' });
    opener.focus();
    await userEvent.keyboard('{Enter}');
    const dialog = await body.findByRole('dialog', { name: 'Source event' });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveFocus());
    await expect(definition(dialog, 'Reference')).toBe('DEMO-DIV-015');
    await expect(definition(dialog, 'Gross in source currency')).toBe('US$132.0000');
    await expect(within(dialog).queryByText('€120.0000')).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(opener).toHaveFocus());
    const interest = within(canvas.getByRole('article', { name: 'Cash interest' }));
    await expect(interest.queryByRole('button', { name: /View source event/ })).not.toBeInTheDocument();
  },
};

export const BrokerCostBasis: Story = {
  render: () => <div className="story-stack">
    <header><Heading>Instrument cost by broker</Heading>
      <p className="story-caption">November report · Each position has its own acquisition history.</p>
    </header>
    {novemberReport.instrumentCosts.map(basis => <TaxInstrumentCost key={`${basis.broker}:${basis.isin}`} basis={basis} />)}
  </div>,
  play: async ({ canvas }) => {
    const harbor = canvas.getByRole('article', { name: 'Example Global Equity Harbor Securities' });
    const northline = canvas.getByRole('article', { name: 'Example Global Equity Northline Brokerage' });
    await expect(definition(harbor, 'Moving-average cost per unit')).toBe('€101.234567');
    await expect(definition(northline, 'Recorded units')).toBe('4.000000');
    await expect(definition(northline, 'Moving-average cost per unit')).toBe('Unavailable');
    await expect(within(northline).getByText('Incomplete acquisition history')).toBeVisible();
    await expect(within(harbor).queryByText('Incomplete acquisition history')).not.toBeInTheDocument();
  },
};
