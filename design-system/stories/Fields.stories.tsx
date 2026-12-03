import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { Button, Checkbox, DateField, DatePicker, DecimalInput, Field, Fieldset, Radio, Select, Switch, Tabs, Textarea, TextInput, TimeField } from '../src/index.js';
import type { ControlSize } from '../src/index.js';

const meta = { title: 'Fields/Controls', component: Field } satisfies Meta<typeof Field>;
export default meta;
type Story = StoryObj;

function SizedFields({ size }: { size: ControlSize }) {
  const [query, setQuery] = useState('Groceries'), [value, setValue] = useState('24.0000'), [date, setDate] = useState('2026-11-18');
  return <div className="story-stack" data-control-demo={size}>
    <Field label="Search records"><div className="story-control-pair">
      <TextInput size={size} value={query} onChange={e => setQuery(e.currentTarget.value)} />
      <Button size={size} variant="outline" onClick={() => setQuery('')}>Clear</Button>
    </div></Field>
    <Field label="Amount"><DecimalInput size={size} value={value} onValueChange={setValue} unit="EUR" /></Field>
    <Field label="Account"><Select size={size} defaultValue="main" options={[{ value: 'main', label: 'Main account' }, { value: 'cash', label: 'Cash' }]} /></Field>
    <Field label="Recorded"><DateField size={size} defaultValue="2026-11-18" /></Field>
    <Field label="Settlement"><DatePicker size={size} value={date} onValueChange={setDate} /></Field>
    <Field label="Note"><Textarea size={size} rows={2} defaultValue="Keep the exact amount on the receipt." /></Field>
  </div>;
}
export const ControlSizes: Story = {
  render: () => <div className="story-stack"><Tabs label="Control size" defaultValue="default" items={
    ([['sm', 'Small'], ['default', 'Default'], ['lg', 'Large']] as const).map(([id, label]) => ({ id, label, content: <SizedFields size={id} /> }))
  } /></div>,
};

export const InputStates: Story = {
  render: () => <div className="story-stack">
    <Field label="Account name" required hint="Shown in your account list."><TextInput placeholder="Main account" autoComplete="off" /></Field>
    <Field label="Amount" error="Enter an amount greater than zero."><TextInput defaultValue="0.00" /></Field>
    <Field label="Unavailable"><TextInput disabled defaultValue="A read-only source" /></Field>
    <Field label="Linked account"><Select options={[]} emptyLabel="No linked accounts" /></Field>
    <Field label="Comment"><Textarea placeholder="Add a note about this receipt" /></Field>
  </div>,
};

function ExactQuantity() {
  const [value, setValue] = useState('12.345678');
  return <div className="story-stack">
    <Field label="Quantity" hint="The order keeps the exact decimal string." error={!value && 'Enter a quantity.'}>
      <DecimalInput value={value} onValueChange={setValue} unit="shares" />
    </Field>
    <output aria-label="Exact quantity">{value}</output>
  </div>;
}
export const PreciseDecimal: Story = {
  render: () => <ExactQuantity />,
  play: async ({ canvas, userEvent }) => {
    const input = canvas.getByRole('textbox', { name: 'Quantity' });
    await expect(input).toHaveAccessibleDescription('shares The order keeps the exact decimal string.');
    await userEvent.click(canvas.getByText('shares'));
    await expect(input).toHaveFocus();
    await userEvent.clear(input);
    await expect(input).toHaveAccessibleDescription('shares The order keeps the exact decimal string. Enter a quantity.');
    await userEvent.type(input, '0.00000100');
    await expect(input).toHaveValue('0.00000100');
    await expect(canvas.getByRole('status', { name: 'Exact quantity' })).toHaveTextContent(/^0\.00000100$/);
  },
};
export const ChoiceControls: Story = {
  render: () => <div className="story-stack">
    <Field label="Account"><Select placeholder="Choose an account" options={[
      { label: 'Main account', value: 'main' }, { label: 'Closed account', value: 'closed', disabled: true }, { label: 'Savings', value: 'savings' },
    ]} /></Field>
    <Fieldset legend="Source">
      <Radio label="Manual" description="Entered by you." name="source" defaultChecked />
      <Radio label="Bank feed" description="Connect a bank to enable this source." name="source" disabled />
      <Radio label="Imported" description="From a statement or CSV." name="source" />
    </Fieldset>
    <Checkbox label="Select for review" />
    <Switch label="Include in personal analytics" defaultChecked />
  </div>,
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByText('Imported', { exact: true }));
    await expect(canvas.getByRole('radio', { name: 'Imported' })).toBeChecked();
    await userEvent.keyboard('{ArrowUp}');
    await expect(canvas.getByRole('radio', { name: 'Manual' })).toBeChecked();
    await expect(canvas.getByRole('radio', { name: 'Bank feed' })).toBeDisabled();
    await userEvent.click(canvas.getByText('Include in personal analytics'));
    await expect(canvas.getByRole('switch')).not.toBeChecked();
    const account = canvas.getByRole('combobox', { name: 'Account' });
    await userEvent.click(account);
    const body = within(canvasElement.ownerDocument.body);
    const savings = await body.findByRole('option', { name: 'Savings' });
    await expect(body.getByRole('option', { name: 'Closed account' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.keyboard('s');
    await waitFor(() => expect(savings).toHaveFocus());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(account).toHaveFocus());
    await expect(account).toHaveTextContent('Choose an account');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(body.getByRole('option', { name: 'Main account' })).toHaveFocus());
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(body.getByRole('option', { name: 'Savings' })).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(account).toHaveFocus());
    await expect(account).toHaveTextContent('Savings');
  },
};

function ReviewSelection() {
  const [selected, setSelected] = useState(['a']);
  return <Fieldset legend="Accounts to review" className="story-stack">
    <Checkbox label="Select all accounts" checked={selected.length === 2} indeterminate={selected.length === 1}
      onChange={e => setSelected(e.currentTarget.checked ? ['a', 'b'] : [])} />
    {['a', 'b'].map((id, i) => <Checkbox key={id} label={i ? 'Savings' : 'Main account'} checked={selected.includes(id)}
      onChange={e => setSelected(e.currentTarget.checked ? [...selected, id] : selected.filter(x => x !== id))} />)}
  </Fieldset>;
}
export const MixedSelection: Story = {
  render: () => <ReviewSelection />,
  play: async ({ canvas, userEvent }) => {
    const all = canvas.getByRole('checkbox', { name: 'Select all accounts' });
    await expect(all).toBePartiallyChecked();
    await userEvent.click(canvas.getByText('Select all accounts'));
    await expect(canvas.getByRole('checkbox', { name: 'Savings' })).toBeChecked();
    await userEvent.click(canvas.getByText('Savings'));
    await expect(all).toBePartiallyChecked();
  },
};

export const NativeDate: Story = {
  render: () => <div className="story-stack">
    <Field label="Settlement date" hint="Opens the platform date picker when supported."><DateField defaultValue="2026-11-18" /></Field>
    <Field label="End date (optional)"><DateField /></Field>
    <Field label="Recorded date"><DateField defaultValue="2026-11-12" readOnly /></Field>
  </div>,
};

function RecordTime() {
  const [saved, setSaved] = useState<string | null>(null);
  return <form className="story-stack" onSubmit={event => {
    event.preventDefault();
    setSaved(String(new FormData(event.currentTarget).get('time')));
  }}>
    <Field label="Event time (optional)" hint="Enter the local time printed on the receipt, to the second if known. Leave blank for a date-only record.">
      <TimeField name="time" step={1} />
    </Field>
    <Field label="Import time (UTC)" hint="From the statement import; not the time of the transaction.">
      <TimeField defaultValue="08:10:32" step={1} readOnly />
    </Field>
    <div><Button type="submit">Save event time</Button></div>
    <output>{saved === null ? '' : saved === '' ? 'Saved without a time.' : `Saved local time: ${saved}`}</output>
  </form>;
}
export const LocalTime: Story = {
  render: () => <RecordTime />,
  play: async ({ canvas, userEvent }) => {
    const save = canvas.getByRole('button', { name: 'Save event time' });
    await userEvent.click(save);
    await expect(canvas.getByText('Saved without a time.')).toBeVisible();
    await userEvent.type(canvas.getByLabelText('Event time (optional)'), '00:00:07');
    await userEvent.click(save);
    await expect(canvas.getByText('Saved local time: 00:00:07')).toBeVisible();
  },
};

function SettlementDate() {
  const [date, setDate] = useState('2026-11-18');
  const [saved, setSaved] = useState('');
  return <form className="story-stack" onSubmit={event => {
    event.preventDefault(); setSaved(String(new FormData(event.currentTarget).get('settlement')));
  }}>
    <Field label="Settlement date" required hint="Type a date or choose a day from November 18 through December 31, 2026.">
      <DatePicker name="settlement" calendarLabel="Choose settlement date" value={date} onValueChange={setDate} min="2026-11-18" max="2026-12-31" />
    </Field>
    <div><Button type="submit">Save date</Button></div>
    <output>{saved && `Saved ${saved}`}</output>
  </form>;
}
export const CalendarDate: Story = {
  render: () => <SettlementDate />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const trigger = canvas.getByRole('button', { name: 'Choose settlement date' });
    await userEvent.click(trigger);
    const body = within(canvasElement.ownerDocument.body);
    const picker = within(await body.findByRole('dialog', { name: 'Choose settlement date' }));
    const selected = picker.getByRole('button', { name: /November 18, 2026.*selected/ });
    await expect(selected).toHaveFocus();
    await expect(picker.getByRole('button', { name: /November 17, 2026/ })).toBeDisabled();
    await userEvent.keyboard('{ArrowLeft}');
    await expect(selected).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}{Escape}');
    await waitFor(() => expect(trigger).toHaveFocus());
    await expect(canvas.getByLabelText(/^Settlement date/, { selector: 'input' })).toHaveValue('2026-11-18');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(body.getByRole('button', { name: /November 18, 2026.*selected/ })).toHaveFocus());
    await userEvent.keyboard('{ArrowRight}{Enter}');
    await expect(canvas.getByLabelText(/^Settlement date/, { selector: 'input' })).toHaveValue('2026-11-19');
    await waitFor(() => expect(trigger).toHaveFocus());
    await userEvent.click(canvas.getByRole('button', { name: 'Save date' }));
    await expect(canvas.getByText('Saved 2026-11-19')).toBeVisible();
  },
};
