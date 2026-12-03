import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { exercisePreview } from './exercise-preview.js';
import { Button, Card, Heading, InlineAlert, Switch, Toast, ToastProvider, useNotify } from '../src/index.js';
import type { ToastTone } from '../src/index.js';

const meta = { title: 'Feedback/Notifications', component: Toast, parameters: { docs: { description: {
  component: 'Mount one ToastProvider. On phones notices stack above the bottom edge: tap to expand, then swipe down or right to dismiss. F8 reaches notifications; Escape or Dismiss closes one. Keep blocking errors at their source.'
} } } } satisfies Meta<typeof Toast>;
export default meta;
type Story = StoryObj;

function Preferences() {
  const [pending, setPending] = useState(false), [saved, setSaved] = useState(false);
  const notify = useNotify();
  return <Card className="story-stack">
    <Heading>Ledger preferences</Heading>
    <Switch label="Include pending receipts" checked={pending} onChange={e => setPending(e.currentTarget.checked)} />
    <p className="story-caption">Saved view: {saved ? 'all receipts' : 'posted receipts only'}.</p>
    <div><Button disabled={saved === pending} onClick={() => { setSaved(pending); notify('Ledger view saved.', 'success'); }}>Save view</Button></div>
  </Card>;
}
export const SavedPreference: Story = {
  render: () => <ToastProvider><Preferences /></ToastProvider>,
  play: exercisePreview(async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole('switch', { name: 'Include pending receipts' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Save view' }));
    const body = within(canvasElement.ownerDocument.body);
    await body.findByRole('button', { name: 'Dismiss notification' });
    await userEvent.keyboard('[F8]{Tab}{Tab}');
    await expect(body.getByRole('button', { name: 'Dismiss notification' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(body.queryByRole('button', { name: 'Dismiss notification' })).not.toBeInTheDocument());
    await expect(canvas.getByText('Saved view: all receipts.')).toBeVisible();
  }),
};

function Delivery() {
  const notify = useNotify();
  const [failed, setFailed] = useState(false);
  function show(tone: ToastTone, message: string) {
    if (tone === 'error') setFailed(true);
    notify(message, tone);
  }
  return <Card className="story-stack">
    <Heading>Statement status</Heading><p className="story-caption">Send several updates. On a phone, tap the stack to read earlier notices or swipe one down or right to dismiss it.</p>
    <div className="story-row">
      <Button variant="outline" onClick={() => show('neutral', 'Statement queued for review.')}>Preview queued</Button>
      <Button variant="outline" onClick={() => show('success', 'Statement reviewed.')}>Preview success</Button>
      <Button variant="outline" onClick={() => show('error', 'Statement needs attention.')}>Preview error</Button>
    </div>
    {failed && <InlineAlert tone="danger" title="Missing statement date">Choose a dated statement before trying again.</InlineAlert>}
  </Card>;
}
export const DeliveryStates: Story = {
  render: () => <ToastProvider><Delivery /></ToastProvider>,
  play: exercisePreview(async ({ canvas, canvasElement, userEvent }) => {
    const trigger = canvas.getByRole('button', { name: 'Preview error' });
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    const body = within(canvasElement.ownerDocument.body);
    await body.findByRole('button', { name: 'Dismiss notification' });
    await userEvent.keyboard('[F8]{Tab}{Escape}');
    await waitFor(() => expect(body.queryByRole('button', { name: 'Dismiss notification' })).not.toBeInTheDocument());
    await expect(trigger).toHaveFocus();
    await expect(canvas.getByText('Missing statement date')).toBeVisible();
    await userEvent.keyboard('[F8]');
    await expect(trigger).toHaveFocus();
    await userEvent.click(canvas.getByRole('button', { name: 'Preview queued' }));
    await userEvent.click(trigger);
    const notices = within(body.getByRole('region', { name: 'Notifications (F8)' }));
    await userEvent.keyboard('[F8]{Tab}');
    await expect(canvasElement.ownerDocument.activeElement).toHaveTextContent('Statement needs attention.');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(notices.queryByText('Statement needs attention.')).not.toBeInTheDocument());
    await expect(notices.getByText('Statement queued for review.')).toBeVisible();
  }),
};
