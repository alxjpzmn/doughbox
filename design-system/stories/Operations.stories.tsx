import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fireEvent, within } from 'storybook/test';
import { exercisePreview } from './exercise-preview.js';
import { JobStatus } from '../src/operations.js';
import { OperationsExample } from './operations-workspace.js';

const meta = {
  title: 'Operations/Background jobs', component: JobStatus,
  parameters: { docs: { description: { component: 'JobStatus reads a host snapshot. Request acceptance, progress, and publication of a saved result are separate events. Scheduler keeps the editable draft separate from the persisted UTC cadence and host-reported next run. Only explicit actions write; the example host can acknowledge or reject them without network access.' } } },
} satisfies Meta<typeof JobStatus>;
export default meta;
type Story = StoryObj;

export const JobLifecycle: Story = {
  render: () => <OperationsExample view="job" />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const panel = within(canvas.getByRole('region', { name: 'Saved performance' }));
    const host = within(canvas.getByRole('region', { name: 'Local host controls' }));
    const run = () => panel.getByRole('button', { name: 'Refresh performance' });
    const answer = (name: string) => userEvent.click(host.getByRole('button', { name }));
    await expect(panel.getByText('Not running')).toBeVisible();
    await expect(host.queryByRole('button', { name: 'Accept run request' })).not.toBeInTheDocument();
    run().focus();
    await userEvent.keyboard('{Enter}');
    await expect(panel.getByRole('button', { name: 'Requesting run…' })).toBeDisabled();
    await answer('Reject run request');
    await expect(await panel.findByRole('alert')).toHaveTextContent('No new run was started');
    await expect(panel.getByText('Not running')).toBeVisible();
    await userEvent.click(run());
    await answer('Accept run request');
    await expect(await panel.findByRole('button', { name: 'Calculating…' })).toBeDisabled();
    await answer('Report records processed');
    await expect(panel.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '4 of 4 records');
    await expect(panel.getByText('Calculating', { exact: true })).toBeVisible();
    await expect(panel.getByText('15 Nov 2026 · 06:00 UTC')).toBeVisible();
    await answer('Publish worker result');
    await expect(panel.getByText('Failed', { exact: true })).toBeVisible();
    await expect(panel.getByText(/The last successful report is retained/)).toBeVisible();
    await expect(panel.getByText('15 Nov 2026 · 06:00 UTC')).toBeVisible();
    await answer('Restore example closing price');
    await expect(host.getByText('Restored closing price: €126.1500')).toBeVisible();
    await userEvent.click(run());
    await answer('Accept run request');
    await answer('Report records processed');
    await answer('Publish worker result');
    await expect(panel.getByText('Up to date')).toBeVisible();
    await expect(panel.getByText('18 Nov 2026 · 10:43 UTC')).toBeVisible();
    await expect(panel.getByText('18 Nov 2026 · 10:44 UTC')).toBeVisible();
  }),
};

export const ScheduleChanges: Story = {
  parameters: { docs: { description: { story: 'Scheduler receives separate saved and draft settings. The portfolio owner can edit; another member or a stale settings read cannot.' } } },
  render: () => <OperationsExample view="schedule" />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const panel = within(canvas.getByRole('form', { name: 'Performance schedule' }));
    const host = within(canvas.getByRole('region', { name: 'Local host controls' }));
    const hostAction = (name: string) => userEvent.click(host.getByRole('button', { name }));
    const save = () => panel.getByRole('button', { name: 'Save schedule' });
    const frequency = panel.getByRole('combobox', { name: 'Frequency' });
    const enabled = panel.getByRole('switch', { name: 'Run on a schedule' });
    const time = panel.getByLabelText(/^Time \(UTC\)/);
    await expect(save()).toBeDisabled();
    await expect(panel.getByText('Daily at 06:00 UTC')).toBeVisible();
    await expect(panel.getByText('19 Nov 2026 · 06:00 UTC')).toBeVisible();
    frequency.focus();
    await userEvent.keyboard('{Enter}');
    // Select portals into this story's Theme (other previews can share the document).
    const theme = within(frequency.closest<HTMLElement>('.ds')!);
    await userEvent.click(await theme.findByRole('option', { name: 'Weekly' }));
    fireEvent.change(time, { target: { value: '' } });
    await expect(save()).toBeDisabled();
    fireEvent.change(time, { target: { value: '07:30' } });
    await expect(panel.getByText('Daily at 06:00 UTC')).toBeVisible();
    await hostAction('Use stale settings response');
    await expect(time).toBeDisabled();
    await expect(enabled).toBeDisabled();
    await expect(save()).toBeDisabled();
    await hostAction('Read current settings');
    await hostAction('View as another member');
    await expect(panel.getByText('View only')).toBeVisible();
    await expect(frequency).toBeDisabled();
    await expect(save()).toBeDisabled();
    await hostAction('Return to owner view');
    await userEvent.click(save());
    await expect(panel.getByRole('button', { name: 'Saving schedule…' })).toBeDisabled();
    await expect(panel.getByText('19 Nov 2026 · 06:00 UTC')).toBeVisible();
    await hostAction('Reject schedule write');
    await expect(await panel.findByRole('alert')).toHaveTextContent('Schedule not saved');
    await expect(panel.getByText('Daily at 06:00 UTC')).toBeVisible();
    await expect(time).toHaveValue('07:30');
    await userEvent.click(panel.getByRole('button', { name: 'Retry save' }));
    await hostAction('Accept schedule write');
    await expect(await panel.findByText('Weekly at 07:30 UTC')).toBeVisible();
    await expect(panel.getByText('23 Nov 2026 · 07:30 UTC')).toBeVisible();
    await expect(save()).toBeDisabled();
    enabled.focus();
    await userEvent.keyboard(' ');
    await expect(enabled).not.toBeChecked();
    await userEvent.click(panel.getByRole('button', { name: 'Discard changes' }));
    await expect(enabled).toBeChecked();
    await userEvent.click(enabled);
    await userEvent.click(save());
    await hostAction('Accept schedule write');
    await expect(await panel.findByText('Paused', { exact: true })).toBeVisible();
    await expect(panel.getByText('Not scheduled')).toBeVisible();
    await expect(panel.getByText('15 Nov 2026 · 05:57 UTC')).toBeVisible();
  }),
};
