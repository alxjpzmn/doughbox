import { useRef, useState } from 'react';
import type { FormEvent, RefObject } from 'react';
import { DecimalInput, Field, Select, TextInput, TimeField } from '../src/index.js';
import { accounts } from './account-fixture.js';

export type Draft = { title: string; amount: string; account: string; time?: string };

/** Local Storybook fixture: no network, persistence or changes to historical totals. */
export function DraftEditor({ id, onSave, merchantRef }: {
  id: string; onSave: (draft: Draft) => void; merchantRef?: RefObject<HTMLInputElement | null>;
}) {
  const localMerchant = useRef<HTMLInputElement>(null);
  const merchant = merchantRef ?? localMerchant;
  const amountInput = useRef<HTMLInputElement>(null);
  const timeInput = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [rawAmount, setAmount] = useState('');
  const [account, setAccount] = useState(accounts[0].value);
  const [attempted, setAttempted] = useState(false);
  const [timeInvalid, setTimeInvalid] = useState(false);
  const amount = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(rawAmount.trim().replace(/^[.,]/, '0$&'));
  const validAmount = amount && /[1-9]/.test(amount[0]);

  function submit(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (!title.trim()) { merchant.current?.focus(); return; }
    if (!amount || !validAmount) { amountInput.current?.focus(); return; }
    if (timeInput.current && !timeInput.current.validity.valid) {
      setTimeInvalid(true);
      timeInput.current.focus();
      return;
    }
    onSave({
      title: title.trim(),
      amount: `€${amount[1].replace(/^0+(?=\d)/, '')}.${(amount[2] ?? '').padEnd(2, '0')}`,
      account, time: timeInput.current?.value || undefined,
    });
  }

  return <form id={id} onSubmit={submit} noValidate className="ds-form-stack">
    <Field label="Merchant" required error={attempted && !title.trim() ? 'Enter a merchant name.' : undefined}>
      <TextInput ref={merchant} value={title} onChange={(event) => setTitle(event.currentTarget.value)} autoComplete="off" />
    </Field>
    <Field label="Amount" required error={attempted && !validAmount ? 'Enter a positive amount with up to two decimal places.' : undefined}>
      <DecimalInput ref={amountInput} value={rawAmount} onValueChange={setAmount} unit="EUR" placeholder="0.00" />
    </Field>
    <Field label="Account"><Select value={account} onValueChange={setAccount} options={accounts} /></Field>
    <Field label="Transaction time (optional)" hint="Use the local time on the receipt. Leave blank if it shows only a date."
      error={timeInvalid ? 'Complete the time or clear it.' : undefined}>
      <TimeField ref={timeInput} onInput={event => setTimeInvalid(!event.currentTarget.validity.valid && attempted)} />
    </Field>
  </form>;
}
