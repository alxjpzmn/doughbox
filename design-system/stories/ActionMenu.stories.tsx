import { useLayoutEffect, useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { FloppyDiskIcon, PushPinIcon, TrashIcon } from '@phosphor-icons/react';
import { ActionMenu, Button, Card, Checkbox, Confirmation, Heading } from '../src/index.js';

const meta = {
  title: 'Actions/Command menu',
  component: ActionMenu,
  parameters: { docs: { description: { component: 'Commands act on the current view. Arrow keys and typing move focus without making changes. The host owns command effects and destructive confirmation.' } } },
} satisfies Meta<typeof ActionMenu>;
export default meta;
type Story = StoryObj;

const label = 'Weekly spending actions';

function SavedViewExample() {
  const [saved, setSaved] = useState(true);
  const [pinned, setPinned] = useState(false);
  const [includePending, setIncludePending] = useState(false);
  const [savedPending, setSavedPending] = useState(false);
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState(false);
  const requestConfirmation = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const save = useRef<HTMLButtonElement>(null);
  const changed = savedPending !== includePending;
  const wasSaved = useRef(saved);
  useLayoutEffect(() => {
    if (saved && !wasSaved.current) trigger.current?.focus({ preventScroll: true });
    wasSaved.current = saved;
  }, [saved]);

  return <div className="story-stack">
    <Heading level={1}>Saved Activity views</Heading>
    <Card className="ds-form-stack">
      <div className="story-ledger-heading">
        <Heading>Weekly spending</Heading>
        {saved && <ActionMenu ref={trigger} label={label} commands={[
          { id: 'pin', label: pinned ? 'Unpin from Activity' : 'Pin to Activity', icon: <PushPinIcon size={18} />,
            onAction: () => { setPinned((value) => !value); setMessage(pinned ? 'View unpinned.' : 'View pinned to Activity.'); } },
          { id: 'save', label: 'Save filter changes', icon: <FloppyDiskIcon size={18} />, disabled: !changed,
            onAction: () => { setSavedPending(includePending); setMessage('Saved the current filters.'); } },
          { id: 'delete', label: 'Delete saved view…', icon: <TrashIcon size={18} />, destructive: true,
            onAction: () => { requestConfirmation.current = true; } },
        ]} onCloseAutoFocus={(event) => {
          // Wait for the menu (including its exit animation) to release its focus scope.
          if (requestConfirmation.current) { requestConfirmation.current = false; event.preventDefault(); setConfirm(true); }
        }} />}
      </div>
      <p>Expenses from the past seven days.</p>
      <Checkbox label="Include pending receipts" checked={includePending} onChange={(event) => setIncludePending(event.target.checked)} />
      {saved ? <p className="story-caption">{pinned ? 'Pinned to Activity' : 'Not pinned'} · {changed ? 'Unsaved filter changes' : 'Filters saved'}</p>
        : <div className="story-row"><Button ref={save} variant="outline" onClick={() => {
          setSaved(true); setSavedPending(includePending); setMessage('Saved the Weekly spending view.');
        }}>Save current view</Button></div>}
    </Card>
    <p role="status">{message}</p>
    <Confirmation open={confirm} onOpenChange={setConfirm} title="Delete Weekly spending?"
      description="This removes the saved view from Activity. Your receipts and current filters stay unchanged."
      actionLabel="Delete view" destructive returnFocus={() => trigger.current ?? save.current}
      onConfirm={() => { setPinned(false); setSaved(false); setConfirm(false); setMessage('Deleted the saved view.'); }} />
  </div>;
}

export const SavedView: Story = {
  render: () => <SavedViewExample />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const body = within(canvasElement.ownerDocument.body);
    const opener = canvas.getByRole('button', { name: label });
    const status = canvas.getByRole('status');
    opener.focus();
    await userEvent.keyboard('{ArrowDown}');
    const menu = within(await body.findByRole('menu', { name: label }));
    const pin = menu.getByRole('menuitem', { name: 'Pin to Activity' });
    const save = menu.getByRole('menuitem', { name: 'Save filter changes' });
    await waitFor(() => expect(pin).toHaveFocus());
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(menu.getByRole('menuitem', { name: 'Delete saved view…' })).toHaveFocus());
    await userEvent.keyboard('p');
    await waitFor(() => expect(pin).toHaveFocus());
    await userEvent.click(save);
    await expect(pin).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(opener).toHaveFocus());
    await expect(status).toBeEmptyDOMElement();

    await userEvent.keyboard('{ArrowDown}');
    const reopened = within(await body.findByRole('menu', { name: label }));
    await waitFor(() => expect(reopened.getByRole('menuitem', { name: 'Pin to Activity' })).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(opener).toHaveFocus());
    await expect(status).toHaveTextContent('View pinned to Activity.');
    await expect(canvas.getByText('Pinned to Activity · Filters saved')).toBeVisible();

    await userEvent.click(canvas.getByRole('checkbox', { name: 'Include pending receipts' }));
    await userEvent.click(opener);
    const changed = within(await body.findByRole('menu', { name: label }));
    await userEvent.click(changed.getByRole('menuitem', { name: 'Save filter changes' }));
    await waitFor(() => expect(opener).toHaveFocus());
    await expect(status).toHaveTextContent('Saved the current filters.');
    await expect(canvas.getByText('Pinned to Activity · Filters saved')).toBeVisible();
  },
};

export const ConfirmDeletion: Story = {
  render: () => <SavedViewExample />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const body = within(canvasElement.ownerDocument.body);
    const opener = canvas.getByRole('button', { name: label });
    const status = canvas.getByRole('status');
    async function requestDelete() {
      await userEvent.click(opener);
      const menu = within(await body.findByRole('menu', { name: label }));
      await userEvent.click(menu.getByRole('menuitem', { name: 'Delete saved view…' }));
      const dialog = within(await body.findByRole('alertdialog', { name: 'Delete Weekly spending?' }));
      await waitFor(() => expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus());
      return dialog;
    }
    await requestDelete();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(opener).toHaveFocus());
    await expect(status).toBeEmptyDOMElement();
    const dialog = await requestDelete();
    await userEvent.click(dialog.getByRole('button', { name: 'Delete view' }));
    const save = await canvas.findByRole('button', { name: 'Save current view' });
    await waitFor(() => expect(save).toHaveFocus());
    await expect(status).toHaveTextContent('Deleted the saved view.');
    await expect(canvas.queryByRole('button', { name: label })).not.toBeInTheDocument();
    await userEvent.click(save);
    await waitFor(() => expect(canvas.getByRole('button', { name: label })).toHaveFocus());
    await expect(status).toHaveTextContent('Saved the Weekly spending view.');
  },
};
