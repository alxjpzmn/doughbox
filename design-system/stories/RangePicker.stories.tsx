import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { RangePicker } from '../src/index.js';
import { PurchaseReport } from './purchase-report.js';

const meta = { title: 'Fields/Range picker', component: RangePicker } satisfies Meta<typeof RangePicker>;
export default meta;
type Story = StoryObj;

const novemberWeek = { start: '2026-11-09', end: '2026-11-15' };

export const ReportingPeriod: Story = {
  render: () => <PurchaseReport initial={novemberWeek} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole('button', { name: /^Reporting period/ });
    await userEvent.click(trigger);
    let picker = within(await body.findByRole('dialog', { name: 'Reporting period' }));
    await expect(picker.getByRole('button', { name: /November 9, 2026, start date/ })).toHaveFocus();
    await userEvent.click(picker.getByRole('button', { name: /previous month/i }));
    await waitFor(() => expect(picker.getByRole('grid', { name: /October 2026/ })).toBeVisible());
    await userEvent.click(picker.getByRole('button', { name: /next month/i }));
    await userEvent.click(picker.getByRole('button', { name: /November 16, 2026/ }));
    await expect(picker.getByRole('button', { name: 'Apply' })).toBeDisabled();
    await expect(picker.getByRole('button', { name: /November 15, 2026/ })).toBeDisabled();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{Enter}');
    await expect(picker.getByRole('button', { name: /November 17, 2026, in range/ })).toBeVisible();
    await expect(picker.getByRole('button', { name: /November 18, 2026, end date/ })).toHaveFocus();
    await expect(canvas.getByText('2 purchases · €28.00')).toBeVisible();
    await userEvent.click(picker.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(trigger).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    picker = within(await body.findByRole('dialog', { name: 'Reporting period' }));
    await expect(picker.getByLabelText('Start date')).toHaveValue(novemberWeek.start);
    await expect(picker.getByLabelText('End date')).toHaveValue(novemberWeek.end);
    await userEvent.click(picker.getByRole('button', { name: /November 18, 2026/ }));
    await expect(picker.getByRole('button', { name: /November 18, 2026.*start date/ })).toHaveFocus();
    await expect(picker.getByRole('button', { name: 'Apply' })).toBeDisabled();
    await userEvent.keyboard('{Enter}');
    await expect(picker.getByRole('button', { name: /November 18, 2026.*single-day range/ })).toHaveFocus();
    await expect(picker.getByRole('status', { name: 'Date range selection' })).toHaveTextContent('Single day: Nov 18, 2026.');
    await userEvent.click(picker.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(trigger).toHaveFocus());
    await expect(canvas.getByText('1 purchase · €24.00')).toBeVisible();
  },
};

export const ManualEntry: Story = {
  render: () => <PurchaseReport initial={null} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const trigger = canvas.getByRole('button', { name: 'Reporting period Pick dates' });
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(trigger);
    let picker = within(await body.findByRole('dialog', { name: 'Reporting period' }));
    const start = picker.getByRole('textbox', { name: 'Start date' }), end = picker.getByRole('textbox', { name: 'End date' });
    const apply = picker.getByRole('button', { name: 'Apply' });
    await userEvent.type(start, '2026-11-10');
    await expect(apply).toBeDisabled();
    await userEvent.type(end, '2026-11-09');
    await expect(end).toHaveAttribute('aria-invalid', 'true');
    await expect(apply).toBeDisabled();
    await userEvent.clear(end);
    await userEvent.type(end, '2026-11-31');
    await expect(picker.getByRole('status', { name: 'Date range selection' })).toHaveTextContent('Enter a valid end date');
    await expect(apply).toBeDisabled();
    await userEvent.clear(end);
    await userEvent.type(end, '2026-11-21');
    await expect(apply).toBeDisabled();
    await expect(canvas.getByText('4 purchases · €58.90')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(trigger).toHaveFocus());
    await userEvent.click(trigger);
    picker = within(await body.findByRole('dialog', { name: 'Reporting period' }));
    await expect(picker.getByLabelText('Start date')).toHaveValue('');
    await expect(picker.getByLabelText('End date')).toHaveValue('');
    await userEvent.type(picker.getByLabelText('Start date'), '2026-10-30');
    await userEvent.type(picker.getByLabelText('End date'), '2026-11-01');
    await expect(picker.getByRole('button', { name: /November 1, 2026.*end date/ })).toBeVisible();
    await userEvent.click(picker.getByRole('button', { name: /previous month/i }));
    await expect(picker.getByRole('button', { name: /October 31, 2026.*in range/ })).toBeVisible();
    await userEvent.click(picker.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(trigger).toHaveFocus());
    await expect(canvas.getByText('1 purchase · €6.90')).toBeVisible();
    await userEvent.click(trigger);
    picker = within(await body.findByRole('dialog', { name: 'Reporting period' }));
    await userEvent.click(picker.getByRole('button', { name: 'Clear' }));
    await expect(picker.getByRole('button', { name: 'Apply' })).toHaveFocus();
    await expect(canvas.getByText('1 purchase · €6.90')).toBeVisible();
    await userEvent.click(picker.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(trigger).toHaveFocus());
    await expect(canvas.getByText('4 purchases · €58.90')).toBeVisible();
  },
};

export const ArchivedStatement: Story = { render: () => <PurchaseReport initial={novemberWeek} locked /> };
