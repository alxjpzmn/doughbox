import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';
import { Heading, Tabs } from '../src/index.js';

const meta = { title: 'Navigation/Section tabs', component: Tabs } satisfies Meta<typeof Tabs>;
export default meta;

export const KeyboardSelection: StoryObj = {
  render: () => <div className="story-stack">
    <section className="story-stack story-periods" aria-label="Scrollable tabs">
      <Heading>More periods than fit</Heading>
      <p className="story-caption">Swipe or use the arrow keys to reach more periods. Press Enter to show the focused report.</p>
      <Tabs label="Reporting period" activationMode="manual" items={[
        { id: 'month', label: 'Month', content: 'Monthly report' },
        { id: 'quarter', label: 'Quarter', content: '', disabled: true },
        { id: 'year', label: 'Year', content: 'Yearly report' },
        { id: 'last-year', label: 'Last year', content: 'Previous year’s report' },
        { id: 'last-three-years', label: 'Last three years', content: 'Three-year report' },
        { id: 'all-time', label: 'All time', content: 'All-time report' },
      ]} />
    </section>
    <section className="story-stack story-periods" aria-label="Tabs without overflow">
      <Heading>Fits without scrolling</Heading>
      <Tabs label="Statement sections" items={[
        { id: 'summary', label: 'Summary', content: 'Statement balance: €4,200.00' },
        { id: 'fees', label: 'Fees', content: 'Custody fees: €2.50' },
      ]} />
    </section>
  </div>,
  play: async ({ canvas, userEvent }) => {
    const month = canvas.getByRole('tab', { name: 'Month' });
    const year = canvas.getByRole('tab', { name: 'Year' });
    const allTime = canvas.getByRole('tab', { name: 'All time' });
    const strip = canvas.getByRole('tablist', { name: 'Reporting period' });
    month.focus();
    const bounds = () => ({ tab: allTime.getBoundingClientRect(), list: strip.getBoundingClientRect() });
    const initial = bounds();
    await expect(strip.scrollWidth).toBeGreaterThan(strip.clientWidth);
    await expect(initial.tab.left >= initial.list.right || initial.tab.right <= initial.list.left).toBe(true);
    await userEvent.keyboard('{End}');
    await waitFor(() => expect(allTime).toHaveFocus());
    await waitFor(() => {
      const { tab, list } = bounds();
      expect(tab.left).toBeGreaterThanOrEqual(list.left - 1);
      expect(tab.right).toBeLessThanOrEqual(list.right + 1);
    });
    await expect(month).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Enter}');
    await expect(canvas.getByRole('tabpanel', { name: 'All time' })).toHaveTextContent('All-time report');
    await userEvent.keyboard('{Home}');
    await waitFor(() => expect(month).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{ArrowRight}');
    await expect(year).toHaveFocus();
    await expect(month).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Enter}');
    await expect(canvas.getByRole('tabpanel', { name: 'Year' })).toHaveTextContent('Yearly report');
    const fitting = canvas.getByRole('tablist', { name: 'Statement sections' });
    await expect(fitting.scrollWidth).toBeLessThanOrEqual(fitting.clientWidth + 1);
    canvas.getByRole('tab', { name: 'Summary' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    await expect(canvas.getByRole('tabpanel', { name: 'Fees' })).toHaveTextContent('Custody fees: €2.50');
  },
};
