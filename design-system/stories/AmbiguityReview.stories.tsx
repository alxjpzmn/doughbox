import { useLayoutEffect, useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { exercisePreview } from './exercise-preview.js';
import { Button } from '../src/actions.js';
import { AmbiguityReview } from '../src/ambiguity-review.js';
import { AmbiguityWorkspace, useAmbiguitySession } from './ambiguity-workspace.js';

const meta = {
  title: 'Imports/Ambiguous matches', component: AmbiguityReview,
  parameters: { docs: { description: { component: 'Compare a broker row with one identified ledger candidate. A versioned decision and explicit acknowledgement are required. The host validates the comparison, commits the decision or reports a conflict. The presenter never rewrites amounts.' } } },
} satisfies Meta<typeof AmbiguityReview>;
export default meta;
type Story = StoryObj;

function Example({ recovery, restart }: { recovery: boolean; restart: () => void }) {
  const host = useAmbiguitySession(recovery);
  return <div className="story-stack story-imports">
    <AmbiguityWorkspace {...host} />
    {host.session.resolution && <div><Button tone="secondary" variant="outline" onClick={restart}>Start a new example session</Button></div>}
  </div>;
}
function Demo({ recovery = false }: { recovery?: boolean }) {
  const [run, setRun] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (run) root.current?.querySelector<HTMLInputElement>('input[type="radio"]')?.focus(); }, [run]);
  return <div ref={root}><Example key={run} recovery={recovery} restart={() => setRun(value => value + 1)} /></div>;
}

export const CompareRecords: Story = {
  render: () => <Demo />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const incoming = within(canvas.getByRole('region', { name: 'Incoming record: STMT-261' }));
    const recorded = within(canvas.getByRole('region', { name: 'Recorded candidate: BOOK-620' }));
    await expect(incoming.getByText('€1.20')).toBeVisible();
    await expect(incoming.getByText('€12.206250')).toBeVisible();
    await expect(recorded.getByText('€1.00')).toBeVisible();
    await expect(recorded.getByText('€12.20')).toBeVisible();
    const same = canvas.getByRole('radio', { name: 'Same transaction' });
    const separate = canvas.getByRole('radio', { name: 'Separate record' });
    const apply = canvas.getByRole('button', { name: 'Submit explicit decision' });
    await expect(same).not.toBeChecked(); await expect(separate).not.toBeChecked(); await expect(apply).toBeDisabled();
    await userEvent.click(separate);
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Create a separate ledger entry' }));
    await expect(apply).toBeEnabled();
    await userEvent.click(same);
    await expect(canvas.getByRole('checkbox', { name: 'Keep recorded amounts' })).not.toBeChecked();
    await expect(apply).toBeDisabled();
    await userEvent.click(canvas.getByRole('button', { name: 'Cancel decision' }));
    await expect(same).toHaveFocus(); await expect(same).not.toBeChecked();
    await expect(canvas.getByText('Session ledger: 1 entry · 1 unresolved row')).toBeVisible();
    await userEvent.keyboard('[Space]');
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Keep recorded amounts' }));
    await userEvent.click(apply);
    const entry = within(await canvas.findByRole('region', { name: 'Ledger entry BOOK-620' }));
    await expect(entry.getByText('STMT-261')).toBeVisible();
    await expect(entry.getByText('€1.00')).toBeVisible(); await expect(entry.getByText('€12.20')).toBeVisible();
    await expect(canvas.getByText('Session ledger: 1 entry · 0 unresolved rows')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Start a new example session' }));
    await expect(canvas.getByRole('radio', { name: 'Same transaction' })).not.toBeChecked();
  }),
};

export const DecisionRecovery: Story = {
  render: () => <Demo recovery />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('radio', { name: 'Same transaction' }));
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Keep recorded amounts' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Submit explicit decision' }));
    await expect(canvas.getByRole('button', { name: 'Applying decision…' })).toBeDisabled();
    await expect(canvas.getByRole('button', { name: 'Cancel decision' })).toBeDisabled();
    await expect(canvas.getByText('Applying your decision for STMT-261 and BOOK-620…')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Continue simulated response' }));
    const review = await canvas.findByRole('button', { name: 'Review current evidence' });
    await expect(review).toHaveFocus();
    await expect(canvas.getByRole('button', { name: 'Submit explicit decision' })).toBeDisabled();
    await expect(canvas.getByText('Session ledger: 2 entries · 1 unresolved row')).toBeVisible();
    await userEvent.click(review);
    await expect(canvas.getByRole('radio', { name: 'Same transaction' })).not.toBeChecked();
    await expect(within(canvas.getByRole('region', { name: 'Recorded candidate: BOOK-621' })).getByText('€12.210000')).toBeVisible();
    await userEvent.click(canvas.getByRole('radio', { name: 'Separate record' }));
    await expect(canvas.getByRole('button', { name: 'Submit explicit decision' })).toBeDisabled();
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Create a separate ledger entry' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Submit explicit decision' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Continue simulated response' }));
    await expect(await canvas.findByRole('alert')).toHaveTextContent('STMT-261 and BOOK-621');
    const retry = canvas.getByRole('button', { name: 'Retry decision' });
    await expect(retry).toHaveFocus();
    await expect(canvas.getByRole('checkbox', { name: 'Create a separate ledger entry' })).toBeChecked();
    await expect(canvas.getByText('Session ledger: 2 entries · 1 unresolved row')).toBeVisible();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(canvas.getByRole('button', { name: 'Continue simulated response' }));
    const created = within(await canvas.findByRole('region', { name: 'Ledger entry BOOK-622' }));
    await expect(created.getByText('STMT-261')).toBeVisible(); await expect(created.getByText('€12.206250')).toBeVisible();
    const unchanged = within(canvas.getByRole('region', { name: 'Ledger entry BOOK-621' }));
    await expect(unchanged.getByText('Not linked')).toBeVisible(); await expect(unchanged.getByText('€0.9500')).toBeVisible();
    await expect(canvas.getByText('Session ledger: 3 entries · 0 unresolved rows')).toBeVisible();
  }),
};
