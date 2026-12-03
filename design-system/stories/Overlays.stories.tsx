import { useEffect, useId, useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, waitFor, within } from 'storybook/test';
import { Button, Confirmation, DatePicker, Field, Overlay, TextInput } from '../src/index.js';

const meta = { title: 'Overlays/Dialog and sheet', component: Overlay } satisfies Meta<typeof Overlay>;
export default meta;
type Story = StoryObj;

function AccountForm() {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [added, setAdded] = useState('');
  return <div className="story-stack">
    <div className="story-row">
      <Overlay title="Add account" description="Give the account a name you’ll recognize on receipts."
        open={open} onOpenChange={(next) => { setInvalid(false); setOpen(next); }} initialFocus={() => input.current}
        trigger={<Button>Add account</Button>} footer={<>
          <Button tone="secondary" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="submit" form={id}>Add account</Button>
        </>}>
        <form id={id} noValidate onSubmit={(event) => {
          event.preventDefault();
          const name = input.current?.value.trim();
          if (!name) { setInvalid(true); input.current?.focus(); return; }
          setAdded(name);
          setOpen(false);
        }}>
          <Field label="Account name" required error={invalid ? 'Enter an account name.' : undefined}>
            <TextInput ref={input} placeholder="Savings" onChange={(event) => { if (event.currentTarget.value.trim()) setInvalid(false); }} />
          </Field>
        </form>
      </Overlay>
    </div>
    <p role="status">{added && `Added account: ${added}.`}</p>
  </div>;
}

export const FormOverlay: Story = { render: () => <AccountForm /> };

function DateEditor() {
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState('2026-11-18');
  const [draft, setDraft] = useState(saved);
  return <div className="story-stack">
    <p role="status">Settlement: {saved || 'Not set'}</p>
    <div><Button ref={opener} aria-haspopup="dialog" aria-expanded={open} onClick={() => { setDraft(saved); setOpen(true); }}>Edit settlement</Button></div>
    <Overlay title="Edit settlement" description="Choose a date, or clear it if settlement is still pending."
      open={open} onOpenChange={setOpen} returnFocus={() => opener.current} footer={<>
        <Button variant="outline" tone="secondary" onClick={() => setOpen(false)}>Cancel</Button>
        <Button onClick={() => { setSaved(draft); setOpen(false); }}>Save date</Button>
      </>}>
      <Field label="Settlement date"><DatePicker value={draft} onValueChange={setDraft} calendarLabel="Open settlement calendar" /></Field>
    </Overlay>
  </div>;
}
export const CalendarInSheet: Story = {
  render: () => <DateEditor />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const opener = canvas.getByRole('button', { name: 'Edit settlement' });
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(opener);
    const sheet = within(await body.findByRole('dialog', { name: 'Edit settlement' }));
    const trigger = sheet.getByRole('button', { name: 'Open settlement calendar' });
    await userEvent.click(trigger);
    const grid = within(await body.findByRole('dialog', { name: 'Open settlement calendar' }));
    await userEvent.click(grid.getByRole('button', { name: 'Clear date' }));
    await expect(sheet.getByLabelText('Settlement date')).toHaveValue('');
    await waitFor(() => expect(trigger).toHaveFocus());
    await userEvent.click(sheet.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(opener).toHaveFocus());
    await expect(canvas.getByRole('status')).toHaveTextContent('Settlement: 2026-11-18');
  },
};

const onConfirm = fn();
function DiscardExample() {
  const [open, setOpen] = useState(false);
  const [discarded, setDiscarded] = useState(false);
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (discarded) result.current?.focus({ preventScroll: true }); }, [discarded]);
  return <div className="story-stack">
    <div className="story-row">
      <Confirmation title="Discard draft?" description="This discards the unsubmitted draft only." open={open} onOpenChange={setOpen}
        actionLabel="Discard draft" destructive onConfirm={() => { onConfirm(); setDiscarded(true); setOpen(false); }}
        trigger={<Button tone="destructive" disabled={discarded}>Discard…</Button>} />
    </div>
    <p role="status" ref={result} tabIndex={-1}>{discarded && 'Draft discarded.'}</p>
  </div>;
}
export const DestructiveConfirmation: Story = {
  render: () => <DiscardExample />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const trigger = canvas.getByRole('button', { name: 'Discard…' });
    onConfirm.mockClear();
    await userEvent.click(trigger);
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('alertdialog', { name: 'Discard draft?' });
    await expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await expect(trigger).toHaveFocus();
    await expect(onConfirm).not.toHaveBeenCalled();
  },
};
