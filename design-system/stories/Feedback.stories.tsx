import { useLayoutEffect, useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { Button, Disclosure, EmptyState, FilterChip, InlineAlert, MetadataList, Progress, Skeleton, StatusBadge, Stepper, Switch } from '../src/index.js';

const meta = { title: 'Feedback/States', component: StatusBadge } satisfies Meta<typeof StatusBadge>;
export default meta;
type Story = StoryObj;

function TagExamples() {
  const [filter, setFilter] = useState(true);
  const action = useRef<HTMLButtonElement>(null);
  const interacted = useRef(false);
  function toggle() { interacted.current = true; setFilter(!filter); }
  useLayoutEffect(() => { if (interacted.current) action.current?.focus({ preventScroll: true }); }, [filter]);
  return <div className="story-stack">
    <div className="story-row">
      <StatusBadge>CSV import</StatusBadge><StatusBadge tone="running">Running</StatusBadge>
      <StatusBadge tone="success">Complete</StatusBadge><StatusBadge tone="warning" size="compact">Partial</StatusBadge>
      <StatusBadge tone="danger">Failed</StatusBadge><StatusBadge tone="unknown">Unknown</StatusBadge>
    </div>
    <div className="story-row">
      {filter ? <FilterChip ref={action} label="Imported" onRemove={toggle} /> : <Button ref={action} variant="outline" onClick={toggle}>Restore filter</Button>}
      <p role="status">{!filter && 'Filter cleared'}</p>
    </div>
  </div>;
}
export const StatusVersusFilter: Story = {
  render: () => <TagExamples />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Remove filter: Imported' }));
    await expect(canvas.getByRole('status')).toHaveTextContent('Filter cleared');
    await expect(canvas.getByText('CSV import')).toBeVisible();
  },
};
function FilteredHoldings() {
  const [filtered, setFiltered] = useState(true);
  return <EmptyState title={filtered ? 'No matching holdings' : 'All holdings'}
    action={<Button variant="outline" onClick={() => setFiltered(!filtered)}>{filtered ? 'Clear filters' : 'Reapply filter'}</Button>}>
    {filtered ? 'Your filters may be hiding some results.' : 'Global equity ETF · Brokerage'}
  </EmptyState>;
}
export const Feedback: Story = {
  render: () => <div className="story-stack">
    <InlineAlert title="Imported with gaps" tone="warning">Reviewed rows are visible. Two values could not be verified.</InlineAlert>
    <FilteredHoldings />
    <Progress label="Uploading rows" value={24} max={40} />
    <Progress label="Checking imports…" />
    <Stepper label="Import" current={1} steps={['Upload', 'Review', 'Complete']} />
    <Stepper label="Import" current={1} steps={['Upload', 'Review', 'Complete']} compact />
    <div role="status"><span className="ds-sr-only">Loading balances</span><Skeleton style={{ width: '52%' }} /></div>
  </div>,
};
const metadataRows = [
  { id: 'source', term: 'Source', value: 'Bank statement' },
  { id: 'quantity', term: 'Quantity', value: '12.345678 shares' },
  { id: 'asof', term: 'As of', value: <time dateTime="2026-11-18">18 Nov 2026</time> },
];
function MetadataExample() {
  const [compact, setCompact] = useState(false);
  return <div className="story-stack">
    <Switch label="Compact rows" checked={compact} onChange={event => setCompact(event.currentTarget.checked)} />
    <MetadataList rows={metadataRows} compact={compact} />
  </div>;
}
export const Metadata: Story = { render: () => <MetadataExample /> };
export const ExpandDetails: Story = {
  render: () => <Disclosure label="Price source">From the last recorded report, not an executable quote.</Disclosure>,
  play: async ({ canvas, userEvent }) => {
    const trigger = canvas.getByText('Price source').closest('summary')!;
    await userEvent.click(trigger);
    await expect(canvas.getByText(/From the last recorded report/)).toBeVisible();
    await userEvent.click(trigger);
    await expect(trigger.closest('details')).not.toHaveAttribute('open');
  },
};
