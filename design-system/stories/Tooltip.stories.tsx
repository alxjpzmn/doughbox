import { useId, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { exercisePreview } from './exercise-preview.js';
import { Button, Card, Heading, MetadataList, Tooltip } from '../src/index.js';

const meta = { title: 'Overlays/Tooltip', component: Tooltip, parameters: { docs: { description: {
  component: 'A tooltip supplements an independently named control. Focus or hover reveals the description; Escape dismisses it. The underlying action remains available by touch.'
} } } } satisfies Meta<typeof Tooltip>;
export default meta;
type Story = StoryObj;
function BalanceHint() {
  const [open, setOpen] = useState(false), id = useId();
  return <Card className="story-stack"><Heading>Account snapshot</Heading>
    <p className="story-caption">Recorded balances · 18 Nov 2026</p>
    <div><Tooltip content="Includes the recorded cash and savings balances.">
      <Button variant="outline" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{open ? 'Hide balances' : 'Show balances'}</Button>
    </Tooltip></div>
    <div id={id} hidden={!open}><MetadataList rows={[{ id: 'cash', term: 'Cash', value: '€4,200.00' }, { id: 'savings', term: 'Savings', value: '€7,200.00' }]} /></div>
  </Card>;
}
export const ContextHint: Story = {
  render: () => <BalanceHint />,
  play: exercisePreview(async ({ canvas, canvasElement, userEvent }) => {
    const body = within(canvasElement.ownerDocument.body), trigger = canvas.getByRole('button', { name: 'Show balances' });
    trigger.focus();
    await expect(await body.findByRole('tooltip')).toHaveTextContent('Includes the recorded cash and savings balances.');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(body.queryByRole('tooltip')).not.toBeInTheDocument());
    await expect(trigger).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(canvas.getByText('€4,200.00')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Hide balances' }));
  }),
};
