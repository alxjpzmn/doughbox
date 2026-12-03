/// <reference lib="es2024.promise" />
import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { Card, Heading } from '../src/foundations.js';
import { InstrumentCombobox } from '../src/instrument-combobox.js';
import type { InstrumentComboboxProps, InstrumentOption } from '../src/instrument-combobox.js';

const meta = {
  title: 'Fields/Instrument lookup', component: InstrumentCombobox,
  parameters: { docs: { description: { component: 'Search by name or ticker. The query and keyboard highlight are previews: click an available instrument or press Enter to apply it. Escape, Tab and outside interaction keep the current filter.' } } },
} satisfies Meta<typeof InstrumentCombobox>;
export default meta;
type Story = StoryObj;
type Search = InstrumentComboboxProps['search'];

const instruments: readonly InstrumentOption[] = [
  { id: 'vwce', label: 'Vanguard FTSE All-World', context: 'VWCE · IE00BK5BQT80 · Xetra' },
  { id: 'legacy', label: 'European Equity Index', context: 'Archived share class', disabled: true },
  { id: 'vusa', label: 'Vanguard S&P 500', context: 'VUSA · IE00B3XXRP09 · Amsterdam' },
];
const directory: Search = async query => instruments.filter(({ label, context }) =>
  `${label} ${context ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));

function Watchlist({ search, hint = 'Choose an instrument to filter this watchlist.' }: { search: Search; hint?: string }) {
  const [value, setValue] = useState<InstrumentOption | null>(instruments[0]);
  return <section className="story-stack">
    <Heading level={1}>Portfolio watchlist</Heading>
    <Card className="ds-form-stack">
      <InstrumentCombobox label="Instrument" hint={hint} value={value} search={search} onValueChange={setValue} />
      <p className="story-caption">Applied filter: {value?.label ?? 'All instruments'}</p>
    </Card>
  </section>;
}

export const SearchAndSelect: Story = {
  render: () => <Watchlist search={directory} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const body = within(canvasElement.ownerDocument.body);
    const input = canvas.getByRole('combobox', { name: 'Instrument' });
    await userEvent.click(input);
    const selected = await body.findByRole('option', { name: /FTSE All-World/ });
    const archived = body.getByRole('option', { name: /European Equity/ });
    const other = body.getByRole('option', { name: /S&P 500/ });
    await expect(selected).toHaveAttribute('aria-selected', 'true');
    await expect(archived).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(archived);
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    await expect(input).toHaveAttribute('aria-activedescendant', other.id);
    await expect(other).toHaveAttribute('aria-selected', 'false');
    await expect(canvas.getByText('Applied filter: Vanguard FTSE All-World')).toBeVisible();
    await userEvent.keyboard('{Enter}');
    await expect(input).toHaveFocus();
    await expect(input).toHaveValue('Vanguard S&P 500');
    await expect(canvas.getByText('Applied filter: Vanguard S&P 500')).toBeVisible();

    await userEvent.type(input, 'vw');
    await body.findByRole('option', { name: /FTSE All-World/ });
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.tab();
    await expect(input).toHaveAttribute('aria-expanded', 'false');
    await expect(input).toHaveValue('Vanguard S&P 500');
    await userEvent.type(input, 'not listed');
    await expect(canvas.getByRole('status')).toHaveTextContent('No instruments found');
    await userEvent.keyboard('{Escape}');
    await expect(input).toHaveFocus();
    await expect(input).toHaveValue('Vanguard S&P 500');
    await userEvent.click(canvas.getByRole('button', { name: 'Clear instrument' }));
    await expect(input).toHaveFocus();
    await expect(canvas.getByText('Applied filter: All instruments')).toBeVisible();
    await userEvent.click(input);
    await userEvent.click(canvas.getByRole('heading', { name: 'Portfolio watchlist' }));
    await waitFor(() => expect(input).toHaveAttribute('aria-expanded', 'false'));
    await userEvent.click(input);
    await userEvent.click(await body.findByRole('option', { name: /FTSE All-World/ }));
    await expect(input).toHaveFocus();
    await expect(canvas.getByText('Applied filter: Vanguard FTSE All-World')).toBeVisible();
  },
};

// A per-story directory: the first exact "vu" request fails, but the same query can be retried.
function recoveringDirectory(): Search {
  let failed = false;
  return async (query, signal) => {
    if (!failed && query === 'vu') { failed = true; throw new Error('Directory unavailable'); }
    failed = false;
    return directory(query, signal);
  };
}
const recoveryHint = 'Search for “vu” to try a temporary directory failure and retry the same query.';
function RecoveryExample() {
  const [search] = useState(recoveringDirectory);
  return <Watchlist search={search} hint={recoveryHint} />;
}

export const SearchRecovery: Story = {
  render: () => <RecoveryExample />,
  play: async ({ mount, canvasElement, userEvent }) => {
    const body = within(canvasElement.ownerDocument.body);
    const { promise: slow, resolve: release } = Promise.withResolvers<void>();
    let staleSignal: AbortSignal | undefined;
    const recover = recoveringDirectory();
    const canvas = await mount(<Watchlist hint={recoveryHint} search={async (query, signal) => {
      // Model a directory that completes an in-flight request despite the abort signal.
      if (query === 'v' && !staleSignal) { staleSignal = signal; await slow; }
      return recover(query, signal);
    }} />);
    const input = canvas.getByRole('combobox', { name: 'Instrument' });
    await userEvent.type(input, 'v');
    await expect(canvas.getByRole('status')).toHaveTextContent('Searching instruments');
    await userEvent.keyboard('u');
    const retry = await body.findByRole('button', { name: 'Retry' });
    await expect(input).toHaveValue('vu');
    await expect(staleSignal?.aborted).toBe(true);
    await expect(canvas.getByText('Applied filter: Vanguard FTSE All-World')).toBeVisible();
    await userEvent.click(retry);
    const option = await body.findByRole('option', { name: /S&P 500/ });
    await expect(input).toHaveFocus();
    release();
    await userEvent.keyboard('{ArrowDown}');
    await expect(body.getAllByRole('option')).toHaveLength(1);
    await expect(option).toBeVisible();
    await userEvent.keyboard('{Enter}');
    await expect(canvas.getByText('Applied filter: Vanguard S&P 500')).toBeVisible();
  },
};
