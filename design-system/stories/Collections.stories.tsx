import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { Amount, DataTable, Pagination, StatusBadge } from '../src/index.js';
import { exercisePreview } from './exercise-preview.js';

type Position = { id: string; name: string; price: string; partial: boolean };
const rows: Position[] = [
  { id: 'cash', name: 'Cash', price: '€0.00', partial: false },
  { id: 'equity', name: 'Global equity ETF', price: '€15,207.39', partial: true },
];
const meta = { title: 'Collections/Financial table' } satisfies Meta;
export default meta;
type Story = StoryObj;

function Holdings({ nameLabel = 'Holding', startSorted = true }: { nameLabel?: string; startSorted?: boolean }) {
  const [dir, setDir] = useState<'ascending' | 'descending' | undefined>(startSorted ? 'ascending' : undefined);
  return <DataTable label="Holdings" rowKey={(row) => row.id} rows={dir === 'descending' ? [...rows].reverse() : rows}
    sort={dir && { key: 'name', direction: dir }} onSort={() => setDir(dir === 'ascending' ? 'descending' : 'ascending')}
    columns={[
      { key: 'name', label: nameLabel, value: (row) => row.name, sortable: true, rowHeader: true },
      { key: 'value', label: 'Known value', numeric: true, value: (row) => <Amount value={row.price} /> },
      { key: 'status', label: 'Coverage', value: (row) => <StatusBadge tone={row.partial ? 'warning' : 'neutral'}>{row.partial ? 'Partial' : 'Complete'}</StatusBadge> },
    ]} />;
}
export const Sorting: Story = {
  render: () => <Holdings />,
  play: exercisePreview(async ({ canvas, canvasElement, userEvent }) => {
    const sort = canvas.getByRole('button', { name: 'Holding' });
    const table = canvas.getByRole('table', { name: 'Holdings' });
    await expect(canvas.getByRole('columnheader', { name: 'Known value' })).toHaveAttribute('scope', 'col');
    await expect(canvas.getByRole('rowheader', { name: 'Cash' })).toHaveAttribute('scope', 'row');
    await expect(canvas.queryByRole('button', { name: 'Known value' })).not.toBeInTheDocument();
    await canvasElement.ownerDocument.fonts.ready;
    const tracks = () => Array.from(table.querySelectorAll('thead th'), th => {
      const { x, width } = th.getBoundingClientRect();
      return [x, width];
    });
    const before = tracks();
    sort.focus();
    for (const [direction, first] of [['descending', 'Global equity ETF'], ['ascending', 'Cash']]) {
      await userEvent.keyboard('{Enter}');
      await expect(canvas.getByRole('columnheader', { name: 'Holding' })).toHaveAttribute('aria-sort', direction);
      await expect(canvas.getAllByRole('rowheader')[0]).toHaveTextContent(first);
      await expect(tracks()).toEqual(before);
      await expect(sort).toHaveFocus();
    }
  }),
};

const longLabel = 'Instrument or investment account name';
export const LongColumnTitles: Story = {
  render: () => <div className="story-stack"><Holdings nameLabel={longLabel} startSorted={false} /></div>,
  play: exercisePreview(async ({ canvas, canvasElement, userEvent }) => {
    await canvasElement.ownerDocument.fonts.ready;
    const sort = canvas.getByRole('button', { name: longLabel });
    const text = canvasElement.ownerDocument.createRange();
    text.selectNodeContents(canvas.getByText(longLabel));
    const caret = sort.querySelector('svg')!.getBoundingClientRect();
    const button = sort.getBoundingClientRect();
    await expect(button.height).toBeGreaterThanOrEqual(44);
    for (const line of text.getClientRects()) {
      await expect(line.left).toBeGreaterThanOrEqual(button.left);
      await expect(line.right).toBeLessThanOrEqual(caret.left);
      await expect(line.bottom).toBeLessThanOrEqual(button.bottom);
    }
    const header = canvas.getByRole('columnheader', { name: longLabel });
    await expect(header).not.toHaveAttribute('aria-sort');
    sort.focus();
    await userEvent.keyboard('[Space]');
    await expect(header).toHaveAttribute('aria-sort', 'ascending');
    await userEvent.keyboard('{Enter}');
    await expect(canvas.getByRole('columnheader', { name: longLabel })).toHaveAttribute('aria-sort', 'descending');
    await expect(canvas.getAllByRole('rowheader')[0]).toHaveTextContent('Global equity ETF');
  }),
};

type FinancialRecord = { name: string; identifier: string; quantity: string; value: string | null; gain: string | null };
type PositionSlot = { id: string; record?: FinancialRecord };
const positions: PositionSlot[] = [
  { id: 'equity', record: { name: 'Global equity ETF', identifier: 'IE00B4L5Y983', quantity: '12.345678', value: '€1,482.62', gain: '+€63.04' } },
  { id: 'incoming' },
  { id: 'fund', record: { name: 'Private fund', identifier: 'PF-204', quantity: '3.1250', value: null, gain: null } },
];
function FinancialRows() {
  const [selected, setSelected] = useState(() => new Set(['equity']));
  return <DataTable label="Position valuations" rows={positions} rowKey={row => row.id} isRowLoading={row => !row.record}
    selection={{ ids: selected, onChange: setSelected, rowLabel: row => row.record!.name }}
    columns={[
      { key: 'instrument', label: 'Instrument', rowHeader: true, value: ({ record }) => <>{record!.name}<br /><small>{record!.identifier}</small></> },
      { key: 'quantity', label: 'Quantity', numeric: true, value: ({ record }) => record!.quantity },
      { key: 'value', label: 'Value', numeric: true, value: ({ record }) => record!.value === null ? 'Unpriced' : <Amount value={record!.value} /> },
      { key: 'return', label: 'Return', numeric: true, value: ({ record }) => record!.gain === null ? 'Unavailable' : <Amount value={record!.gain} /> },
    ]} />;
}
export const FinancialRowStates: Story = {
  render: () => <FinancialRows />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const all = canvas.getByRole('checkbox', { name: 'Select all on this page' });
    const selected = canvas.getByRole('row', { name: /Global equity ETF/ });
    const loading = canvas.getByRole('row', { name: 'Loading record', busy: true });
    const fund = within(canvas.getByRole('row', { name: /Private fund/ }));
    await expect(selected).toHaveAttribute('data-selected');
    await expect(within(selected).getByRole('checkbox')).toBeChecked();
    await expect(all).toBePartiallyChecked();
    await expect(within(loading).queryByRole('checkbox')).not.toBeInTheDocument();
    await expect(canvas.getByRole('table')).not.toHaveAttribute('aria-busy');
    for (const name of ['3.1250', 'Unpriced', 'Unavailable']) {
      await expect(fund.getByRole('cell', { name })).toBeVisible();
    }
    await userEvent.click(all);
    await expect(all).toBeChecked();
    await expect(fund.getByRole('checkbox')).toBeChecked();
    await expect(loading).not.toHaveAttribute('data-selected');
    await userEvent.click(fund.getByRole('checkbox'));
    await expect(all).toBePartiallyChecked();
  }),
};

function Pages() {
  const [page, setPage] = useState(1);
  return <Pagination page={page} pageCount={3} onPageChange={setPage}
    rangeLabel={`${page * 20 - 19}–${page * 20} of 60`} />;
}
export const PageBoundaries: Story = {
  render: () => <Pages />,
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    const next = canvas.getByRole('button', { name: 'Next page' });
    await userEvent.click(next);
    next.focus();
    await userEvent.keyboard('{Enter}');
    await expect(next).toBeDisabled();
    await expect(canvas.getByRole('button', { name: 'Previous page' })).toHaveFocus();
    await expect(canvas.getByText('41–60 of 60')).toBeVisible();
  },
};
