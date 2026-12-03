import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { CopyAction } from '../src/actions.js';
import { Card, Heading } from '../src/foundations.js';
import { HoldingPosition, PriceProvenance } from '../src/holding.js';
import { positions } from './holding-fixture.js';

const meta = {
  title: 'Finance/Holding evidence', component: HoldingPosition,
  parameters: { docs: { description: { component: 'Position totals and quote evidence are independent, host-supplied records. The presenters do not calculate valuations or decide when a quote expires.' } } },
} satisfies Meta<typeof HoldingPosition>;
export default meta;
type Story = StoryObj;

export const PortfolioPositions: Story = {
  render: () => <div className="story-stack">
    <header><Heading>Portfolio positions</Heading><p className="story-caption">Recorded EUR valuations as of 20 November 2026. Quote status refers to this snapshot.</p></header>
    <ul className="story-positions" role="list" aria-label="Position ledger">{positions.map(({ id, props }) => <li key={id}>
      <HoldingPosition {...props} actions={id === 'gold-bullion' && <CopyAction label="Copy exact quantity" value={`${props.quantity} ${props.unit}`} />} />
    </li>)}</ul>
  </div>,
  play: async ({ canvas, userEvent }) => {
    const gold = within(canvas.getByRole('article', { name: 'Gold bullion' }));
    await expect(gold.getByText('25.000000')).toBeVisible();
    await expect(gold.getByText('€2,012.50')).toBeVisible();
    await expect(gold.getByText('Stale quote')).toBeVisible();
    const disclosure = gold.getByText('Price evidence').closest('summary')!;
    await expect(disclosure).toHaveAccessibleName('Price evidence for Gold bullion');
    await userEvent.click(disclosure);
    await expect(gold.getByText('€80.500000 / g')).toBeVisible();
    await expect(gold.getByText('30 Sep 2026')).toHaveAttribute('datetime', '2026-09-30');
    await expect(gold.getByText('2 Oct 2026, 14:16 UTC')).toHaveAttribute('datetime', '2026-10-02T14:16:00Z');
    await userEvent.click(disclosure);
    await expect(disclosure.closest('details')).not.toHaveAttribute('open');
    await expect(within(canvas.getByRole('article', { name: 'Brokerage cash' })).getByText('€0.00')).toBeVisible();
    const loan = within(canvas.getByRole('article', { name: 'Private loan' }));
    await expect(loan.getByText('Missing quote')).toBeVisible();
    await expect(loan.getByText('Unavailable', { selector: 'strong' })).toBeVisible();
  },
};

const evidenceExamples = positions.filter(({ id }) => ['allocated-gold', 'gold-bullion', 'loan'].includes(id));
export const QuoteLifecycle: Story = {
  render: () => <div className="story-stack">
    <header><Heading>Quote evidence</Heading><p className="story-caption">A source event and the time its record arrived can differ.</p></header>
    {evidenceExamples.map(({ id, label, props }) => <section key={id} aria-label={label}>
      <Card className="story-family-card"><Heading level={3}>{label}</Heading><PriceProvenance {...props.price} /></Card>
    </section>)}
  </div>,
  play: async ({ canvas }) => {
    const imported = within(canvas.getByRole('region', { name: 'Allocated gold' }));
    await expect(imported.getByText('Current quote')).toBeVisible();
    await expect(imported.getByText('London bullion market')).toBeVisible();
    await expect(imported.getByText('20 Nov 2026, 15:00 UTC')).toHaveAttribute('datetime', '2026-11-20T15:00:00Z');
    await expect(imported.getByText('20 Nov 2026, 15:08 UTC')).toHaveAttribute('datetime', '2026-11-20T15:08:00Z');
    const loan = within(canvas.getByRole('region', { name: 'Private loan' }));
    await expect(loan.getByText('Unavailable')).toBeVisible();
    await expect(loan.queryByText('Venue')).not.toBeInTheDocument();
    await expect(canvas.getByRole('region', { name: 'Private loan' }).querySelector('time')).toBeNull();
  },
};
