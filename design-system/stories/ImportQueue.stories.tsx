import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { Heading, ImportQueueRow } from '../src/index.js';
import type { ImportQueueItem } from '../src/index.js';

const meta = {
  title: 'Imports/Import queue', component: ImportQueueRow,
  parameters: { docs: { description: { component: 'A host-supplied job snapshot. The badge describes the job, not approval of its records. Missing counts are unreported; an explicit zero is shown. Review records is available only when the host supplies a destination for outstanding review.' } } },
} satisfies Meta<typeof ImportQueueRow>;
export default meta;
type Story = StoryObj;

const interrupted = {
  id: 'october-dividends', filename: 'dividends-october.csv', state: 'failed',
  detail: 'Stopped 15 Nov, 10:29 UTC · partial results recorded',
  counts: { inserted: 8, matched: 0, review: 2 },
  error: 'Row 11 has no settlement date. Processing stopped before the remaining rows were read.',
} satisfies ImportQueueItem;

const snapshots: readonly ImportQueueItem[] = [
  { id: 'november-statement', filename: 'ConsolidatedInvestmentAccountStatementSupplementNovember2026.pdf', state: 'queued', detail: 'Queued 15 Nov, 10:42 UTC' },
  { id: 'november-activity', filename: 'activity-november.csv', state: 'running', detail: 'Started 15 Nov, 10:40 UTC · reading transactions', counts: { matched: 3, review: 1 } },
  { id: 'october-transfers', filename: 'transfers-october.csv', state: 'succeeded', detail: 'Finished 15 Nov, 10:34 UTC', counts: { inserted: 16, matched: 4, review: 0, skipped: 0 } },
  interrupted,
  { id: 'october-statement', filename: 'statement-october.pdf', state: 'review', detail: 'Processed 15 Nov, 10:23 UTC · two entries need a decision', counts: { inserted: 18, matched: 4, review: 2 } },
];

export const QueueStates: Story = {
  render: () => <div className="story-stack">
    <header><Heading>Statement import queue</Heading>
      <p className="story-caption">Recorded example jobs as of 15 November 2026, 10:42 UTC. Counts show only the outcomes reported so far.</p>
    </header>
    <ul className="ds-import-queue" role="list" aria-label="Recorded import jobs">
      {snapshots.map(item => <ImportQueueRow key={item.id} item={item} />)}
    </ul>
  </div>,
  play: async ({ canvas, userEvent }) => {
    const failed = within(canvas.getByRole('listitem', { name: interrupted.filename }));
    await expect(failed.getByText('Failed')).toBeVisible();
    await expect(failed.getByText('8 inserted · 0 matched · 2 need review')).toBeVisible();
    const trigger = failed.getByText('Error details').closest('summary')!;
    await expect(trigger).toHaveAccessibleName(`Error details for ${interrupted.filename}`);
    await userEvent.click(trigger);
    await expect(failed.getByText(interrupted.error)).toBeVisible();
    await userEvent.click(trigger);
    await expect(trigger.closest('details')).not.toHaveAttribute('open');
    await expect(canvas.queryByRole('button', { name: /^Review records for / })).not.toBeInTheDocument();
  },
};
