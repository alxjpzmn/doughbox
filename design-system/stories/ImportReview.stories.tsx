import { useRef } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { ImportReviewTable } from '../src/index.js';
import type { ImportReviewChange } from '../src/index.js';
import { exercisePreview } from './exercise-preview.js';
import { StatementInbox, useStatementLedger } from './statement-inbox.js';

const meta = {
  title: 'Imports/Statement review', component: ImportReviewTable,
  parameters: { docs: { description: { component: 'Compare statement evidence, stage a decision, then select records to apply. Only the confirmed batch reaches onApply. The host owns the records and removes successful decisions from the inbox.' } } },
} satisfies Meta<typeof ImportReviewTable>;
export default meta;
type Story = StoryObj;

function Inbox({ interrupt = false }: { interrupt?: boolean }) {
  const ledger = useStatementLedger();
  const failNext = useRef(interrupt);
  async function receive(changes: readonly ImportReviewChange[]) {
    await new Promise(resolve => setTimeout(resolve, 450));
    if (failNext.current) { failNext.current = false; throw new Error('The statement could not be saved.'); }
    await ledger.onApply(changes);
  }
  return <StatementInbox {...ledger} onApply={interrupt ? receive : ledger.onApply} />;
}

export const ReviewInbox: Story = {
  render: () => <Inbox />,
  play: exercisePreview(async ({ canvas, canvasElement, userEvent }) => {
    const row = within(canvas.getByRole('row', { name: /European bond coupon/ }));
    const check = row.getByRole('checkbox', { name: 'Select European bond coupon' });
    const open = row.getByRole('button', { name: 'Review European bond coupon' });
    const review = canvas.getByRole('button', { name: 'Review decisions' });
    const dialog = async () => within(await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'Review European bond coupon' }));
    await userEvent.click(check);
    await expect(review).toBeDisabled();
    await userEvent.click(open);
    await userEvent.click((await dialog()).getByRole('button', { name: 'Keep separate' }));
    await expect(row.getByText('Keep separate')).toBeVisible();
    await expect(review).toBeEnabled();
    await userEvent.click(canvas.getByRole('button', { name: 'Clear selection' }));
    await expect(check).not.toBeChecked();
    await expect(row.getByText('Keep separate')).toBeVisible();
    await expect(review).toBeDisabled();
    await userEvent.click(open);
    await userEvent.click((await dialog()).getByRole('button', { name: 'Clear decision' }));
    await expect(row.getByText('Needs review')).toBeVisible();
    await expect(canvas.queryByText(/Applied decisions \(/)).not.toBeInTheDocument();
  }),
};

export const FilterAndSelect: Story = {
  render: () => <Inbox />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const all = () => canvas.getByRole('checkbox', { name: 'Select all on this page' });
    const first = () => canvas.getByRole('checkbox', { name: 'Select Global equity dividend' });
    first().focus();
    await userEvent.keyboard('[Space]');
    await expect(all()).toBePartiallyChecked();
    await userEvent.click(canvas.getByRole('button', { name: 'Next page' }));
    await expect(all()).not.toBeChecked();
    await userEvent.click(all());
    await expect(canvas.getByText('3 selected')).toBeVisible();
    await userEvent.click(all());
    await userEvent.click(canvas.getByRole('button', { name: 'Previous page' }));
    await expect(first()).toBeChecked();
    const clear = canvas.getByRole('button', { name: 'Clear selection' });
    clear.focus();
    await userEvent.keyboard('{Enter}');
    await expect(clear).toHaveFocus();
    await expect(first()).not.toBeChecked();
    await userEvent.click(canvas.getByRole('combobox', { name: 'Decision filter' }));
    await userEvent.click(await within(canvasElement.ownerDocument.body).findByRole('option', { name: 'Staged' }));
    await expect(canvas.queryByRole('rowheader', { name: /Global equity dividend/ })).not.toBeInTheDocument();
    const chip = canvas.getByRole('button', { name: 'Remove filter: Staged' });
    chip.focus();
    await userEvent.keyboard('{Enter}');
    const search = canvas.getByRole('searchbox', { name: 'Search import records' });
    await expect(search).toHaveFocus();
    await userEvent.type(search, 'BOOK-544');
    await expect(canvas.getAllByRole('rowheader')).toHaveLength(1);
    await expect(first()).not.toBeChecked();
    await userEvent.clear(search);
  },
};

export const DecisionScope: Story = {
  render: () => <Inbox />,
  play: exercisePreview(async ({ canvas, canvasElement, userEvent }) => {
    const body = within(canvasElement.ownerDocument.body);
    const button = (name: string) => canvas.getByRole('button', { name });
    const select = (name: string) => canvas.getByRole('checkbox', { name: `Select ${name}` });
    const review = button('Review decisions');
    await userEvent.click(select('Cash interest'));
    await expect(review).toBeDisabled();
    await userEvent.click(button('Review Global equity dividend'));
    const dividend = within(await body.findByRole('dialog', { name: 'Review Global equity dividend' }));
    await expect(dividend.getByText('€18.687500')).toBeVisible();
    await expect(dividend.getByText('€18.69')).toBeVisible();
    await userEvent.click(dividend.getByRole('button', { name: 'Link existing' }));
    await expect(select('Global equity dividend')).not.toBeChecked();
    await userEvent.click(select('Global equity dividend'));
    await userEvent.click(button('Next page'));
    await userEvent.click(button('Review US equity distribution'));
    const distribution = within(await body.findByRole('dialog', { name: 'Review US equity distribution' }));
    await userEvent.click(distribution.getByRole('button', { name: 'Keep separate' }));
    await userEvent.click(select('US equity distribution'));
    await userEvent.type(canvas.getByRole('searchbox'), 'STMT-247');
    await userEvent.click(review);
    const summary = within(await body.findByRole('dialog', { name: 'Review decisions' }));
    await waitFor(() => expect(summary.getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await expect(summary.getByText('€18.687500')).toBeVisible();
    await expect(summary.getByText('US$20.1250')).toBeVisible();
    await expect(summary.getAllByRole('listitem')).toHaveLength(2);
    await expect(summary.queryByText('Cash interest')).not.toBeInTheDocument();
    await expect(summary.getByText('Excluded: 1 unresolved row.')).toBeVisible();
    await userEvent.click(summary.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(review).toHaveFocus());
    await expect(canvas.queryByText(/Applied decisions \(/)).not.toBeInTheDocument();
    await userEvent.click(review);
    await body.findByRole('dialog', { name: 'Review decisions' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(review).toHaveFocus());
    await expect(canvas.queryByText(/Applied decisions \(/)).not.toBeInTheDocument();
    await userEvent.click(review);
    const confirmed = within(await body.findByRole('dialog', { name: 'Review decisions' }));
    await userEvent.click(confirmed.getByRole('button', { name: 'Apply decisions' }));
    await userEvent.click(await canvas.findByText('Applied decisions (2)'));
    await expect(canvas.getByText('Linked to BOOK-544')).toBeVisible();
    await expect(canvas.getByText('Kept separate')).toBeVisible();
    await expect(select('Cash interest')).toBeChecked();
  }),
};

export const ApplyRecovery: Story = {
  render: () => <Inbox interrupt />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole('button', { name: 'Review Cash interest' }));
    const row = within(await body.findByRole('dialog', { name: 'Review Cash interest' }));
    await expect(row.queryByRole('button', { name: 'Link existing' })).not.toBeInTheDocument();
    await userEvent.click(row.getByRole('button', { name: 'Keep separate' }));
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Select Cash interest' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Review decisions' }));
    const panel = await body.findByRole('dialog', { name: 'Review decisions' });
    const dialog = within(panel);
    await userEvent.click(dialog.getByRole('button', { name: 'Apply decisions' }));
    await userEvent.keyboard('{Escape}');
    await expect(panel).toBeVisible();
    await expect(await dialog.findByRole('alert')).toBeVisible();
    await expect(dialog.getByText('€0.00')).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'Retry apply' }));
    await waitFor(() => expect(panel).not.toBeInTheDocument());
    await expect(canvas.getByText('Applied decisions (1)')).toBeVisible();
    await expect(canvas.queryByRole('checkbox', { name: 'Select Cash interest' })).not.toBeInTheDocument();
  },
};
