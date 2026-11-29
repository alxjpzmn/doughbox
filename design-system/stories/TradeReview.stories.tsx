import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { exercisePreview } from './exercise-preview.js';
import { TradeAllocationDiff, TradeDeletionAttestation, TradeOrderLine, TradeProposal } from '../src/trade-review.js';
import { AllocationExample, DeletionExample, PendingTradeExample, TradeOutcomesExample, TradeWorkspaceProvider } from './trade-workspace.js';

const meta = {
  title: 'Trade/Proposal review', component: TradeProposal, subcomponents: { TradeOrderLine, TradeAllocationDiff, TradeDeletionAttestation },
  decorators: [Story => <TradeWorkspaceProvider><Story /></TradeWorkspaceProvider>],
  parameters: { docs: { description: { component: 'Review immutable proposal terms against a source snapshot. Decisions carry the reviewed revision to the host. Example statements and decisions are local to each story; nothing is sent to a broker.' } } },
} satisfies Meta<typeof TradeProposal>;
export default meta;
type Story = StoryObj;

export const PendingProposal: Story = {
  render: () => <div className="story-stack"><PendingTradeExample /></div>,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const article = within(canvas.getByRole('article', { name: 'Proposed Apple purchase' }));
    const discard = article.getByRole('button', { name: 'Discard proposal' });
    discard.focus();
    await userEvent.keyboard('{Enter}');
    const discardDialog = within(await canvas.findByRole('alertdialog', { name: 'Discard proposal?' }));
    await waitFor(() => expect(discardDialog.getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(discard).toHaveFocus());
    await expect(article.getByText('Awaiting approval')).toBeVisible();
    await expect(article.getByText('2,450.00 EUR')).toBeVisible();
    await userEvent.click(article.getByRole('button', { name: 'Approve order' }));
    const confirm = within(await canvas.findByRole('dialog', { name: 'Approve order?' }));
    for (const term of ['Buy · AAPL_US_EQ', '0.5000 shares', '150.0000 USD', 'DAY']) await expect(confirm.getByText(term)).toBeVisible();
    await userEvent.click(confirm.getByRole('button', { name: 'Approve order' }));
    await expect(await article.findByText('Approval recorded in the demo ledger. No order was submitted.')).toBeVisible();
    await expect(article.queryByRole('button', { name: 'Approve order' })).not.toBeInTheDocument();
  }),
};

export const BrokerOutcomes: Story = {
  render: () => <TradeOutcomesExample />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const partial = within(canvas.getByRole('article', { name: 'Two-order rebalance' }));
    const unknown = within(canvas.getByRole('article', { name: 'Unconfirmed Apple purchase' }));
    await expect(partial.getByText('Accepted by broker')).toBeVisible();
    await expect(partial.getByText('1.250000 shares')).toBeVisible();
    await userEvent.click(partial.getByRole('button', { name: 'Check broker state' }));
    await expect(await partial.findByText(/L-01 accepted, L-02 rejected/)).toBeVisible();
    await userEvent.click(unknown.getByRole('button', { name: 'Check broker state' }));
    await expect(await unknown.findByRole('alert')).toHaveTextContent('Evidence could not be read');
    await userEvent.click(unknown.getByRole('button', { name: 'Check broker state' }));
    await expect(await unknown.findByText(/no matching confirmation/)).toBeVisible();
    await expect(unknown.queryByRole('alert')).not.toBeInTheDocument();
    await expect(canvas.queryByRole('button', { name: /approve|submit|retry order/i })).not.toBeInTheDocument();
  }),
};

export const AllocationChange: Story = {
  render: () => <div className="story-stack"><AllocationExample /></div>,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const article = within(canvas.getByRole('article', { name: 'Review Pie configuration' }));
    const approve = article.getByRole('button', { name: 'Approve settings change' });
    await expect(approve).toBeDisabled();
    article.getByRole('button', { name: 'Review latest source' }).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(approve).toBeEnabled());
    await expect(article.getByRole('group', { name: 'Review actions' })).toHaveFocus();
    await userEvent.tab();
    await expect(approve).toHaveFocus();
    const before = within(article.getByRole('list', { name: 'Before targets' })).getAllByRole('listitem');
    await expect(before[0]).toHaveTextContent('European bonds 0.3750 (37.50%)');
    await expect(before[1]).toHaveTextContent('Global equity ETF 0.6250 (62.50%)');
    const after = within(article.getByRole('list', { name: 'After targets' })).getAllByRole('listitem');
    await expect(after[0]).toHaveTextContent('Global equity ETF 0.5500 (55%)');
    await userEvent.click(approve);
    const dialog = within(await canvas.findByRole('dialog', { name: 'Approve settings change?' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Approve settings change' }));
    await expect(await article.findByText(/Growth v2 saved in the demo ledger/)).toBeVisible();
    await expect(article.queryByRole('button', { name: 'Discard proposal' })).not.toBeInTheDocument();
  }),
};

export const DeleteAllocation: Story = {
  render: () => <div className="story-stack"><DeletionExample /></div>,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const article = within(canvas.getByRole('article', { name: 'Permanent Pie deletion: Income reserve' }));
    const investments = article.getByRole('checkbox', { name: 'I emptied all investments in this Pie' });
    const cash = article.getByRole('checkbox', { name: 'I emptied all cash in this Pie' });
    const approve = article.getByRole('button', { name: 'Approve deletion' });
    await userEvent.click(investments); await userEvent.click(cash);
    await expect(approve).toBeDisabled();
    await userEvent.click(article.getByRole('button', { name: 'Check broker state' }));
    await expect(await article.findByText(/all recorded investment quantities are zero/)).toBeVisible();
    await expect(investments).not.toBeChecked(); await expect(cash).not.toBeChecked();
    investments.focus(); await userEvent.keyboard('[Space]');
    await expect(approve).toBeDisabled();
    cash.focus(); await userEvent.keyboard('[Space]');
    await userEvent.click(approve);
    const dialog = within(await canvas.findByRole('alertdialog', { name: 'Approve deletion?' }));
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await userEvent.click(dialog.getByRole('button', { name: 'Approve deletion' }));
    await expect(await article.findByText(/residual Pie cash. The Pie was not deleted/)).toBeVisible();
    await expect(article.getByText('Rejected')).toBeVisible();
    await expect(article.queryByRole('button', { name: 'Approve deletion' })).not.toBeInTheDocument();
  }),
};
