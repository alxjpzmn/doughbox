import { useId, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { Fieldset, Radio, TaxSummary } from '../src/index.js';
import { novemberReport, octoberReport } from './tax-fixture.js';

const meta = {
  title: 'Reports/Tax summary', component: TaxSummary,
  parameters: { docs: { description: { component: 'The host supplies the inclusive UTC period and its saved snapshot. Amounts retain their original precision and scope. A missing or mismatched snapshot has neither figures nor an export.' } } },
} satisfies Meta<typeof TaxSummary>;
export default meta;
type Story = StoryObj;

export const SavedReport: Story = {
  render: () => <div className="story-stack"><TaxSummary period={novemberReport.period} report={novemberReport} /></div>,
};

const periods = { November: novemberReport.period, '1–15 November': { start: novemberReport.period.start, end: '2026-11-15' }, October: octoberReport.period };
function PeriodEvidenceExample() {
  const name = useId();
  const [month, setMonth] = useState<keyof typeof periods>('November');
  // The first half of November does not have its own calculation.
  const report = month === 'October' ? octoberReport : novemberReport;
  return <div className="story-stack">
    <Fieldset legend="Reporting period"><div className="story-row">
      {(Object.keys(periods) as (keyof typeof periods)[]).map(label => <Radio key={label} name={name} label={label}
        checked={month === label} onChange={() => setMonth(label)} />)}
    </div></Fieldset>
    <TaxSummary period={periods[month]} report={report} />
  </div>;
}

export const PeriodEvidence: Story = {
  render: () => <PeriodEvidenceExample />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('radio', { name: '1–15 November' }));
    await expect(canvas.getByText('No saved report for this period')).toBeVisible();
    await expect(canvas.queryByRole('table')).not.toBeInTheDocument();
    await expect(canvas.queryByRole('link', { name: /Download detailed report/ })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('radio', { name: 'October' }));
    const table = within(canvas.getByRole('table', { name: 'Tax summary' }));
    await expect(within(table.getByRole('row', { name: /Cash interest/ })).getByText('€0.00')).toBeVisible();
    await expect(canvas.getByRole('link', { name: /Download detailed report/ })).toHaveAttribute('download', 'tax-preparation_2026-10-01_2026-10-31.json');
  },
};
