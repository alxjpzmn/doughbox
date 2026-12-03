import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Button, CopyAction } from './actions.js';
import { Checkbox, Field, TextInput } from './fields.js';
import { Heading } from './foundations.js';

// A non-interactive destination when the control that initiated a transition disappears.
function Notice({ children, focus = true }: { children: string; focus?: boolean }) {
  const message = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => { if (focus) message.current?.focus(); }, [focus]);
  return <p role="status" tabIndex={-1} ref={message}>{children}</p>;
}

export type AuthenticatorSetupProps = {
  manualKey: string;
  /** Optional inline PNG supplied by the trusted enrollment host. No URL is fetched. */
  qrPng?: `data:image/png;base64,${string}`;
  /** Verify with the issuing host. Reject if verification could not be completed. */
  onVerify: (code: string) => Promise<'confirmed' | 'invalid-code'>;
};

export function AuthenticatorSetup({ manualKey, qrPng, onVerify }: AuthenticatorSetupProps) {
  const titleId = useId();
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const [code, setCode] = useState('');
  const [state, setState] = useState<'editing' | 'verifying' | 'confirmed'>('editing');
  const [error, setError] = useState('');
  const [unreadableQr, setUnreadableQr] = useState(false);
  const hasQr = qrPng?.startsWith('data:image/png;base64,') && !unreadableQr;
  async function verify() {
    if (pending.current || state === 'confirmed') return;
    if (!/^[0-9]{6}$/.test(code)) {
      setError('Enter exactly six digits, including any leading zeroes.');
      input.current?.focus();
      return;
    }
    pending.current = true;
    setState('verifying');
    setError('');
    try {
      const result = await onVerify(code);
      setCode('');
      if (result === 'confirmed') { setState('confirmed'); return; }
      setError('Code not accepted. Enter the current six-digit code from your authenticator.');
    } catch {
      setError('Could not verify the code. Check your connection, then retry with the current code.');
    } finally {
      pending.current = false;
    }
    setState('editing');
    input.current?.focus();
    input.current?.select();
  }
  return <section className="ds-enrollment" aria-labelledby={titleId}>
    <Heading level={2} id={titleId}>Set up your authenticator</Heading>
    {state === 'confirmed' ? <Notice>Authenticator confirmed.</Notice> : <>
      <p className="ds-enrollment-intro">{hasQr ? 'Scan this QR code in your authenticator app, or enter the manual setup key.' : 'Add a time-based account in your authenticator app using the manual setup key.'} No external QR service receives the secret.</p>
      {hasQr && <img className="ds-enrollment-qr" alt="Authenticator setup QR code; manual key below" src={qrPng} onError={() => setUnreadableQr(true)} />}
      <Field label="Manual setup key"><TextInput className="ds-enrollment-key" value={manualKey} readOnly autoComplete="off" spellCheck={false} autoCapitalize="none" /></Field>
      <form className="ds-enrollment-form" noValidate onSubmit={event => { event.preventDefault(); void verify(); }}>
        <Field label="Six-digit authenticator code" hint="Type or paste all six digits, including any leading zeroes." required error={error}>
          <TextInput ref={input} value={code} type="text" inputMode="numeric" autoComplete="one-time-code" spellCheck={false} pattern="[0-9]{6}" readOnly={state === 'verifying'} onChange={event => { setCode(event.currentTarget.value); setError(''); }} />
        </Field>
        <Button type="submit" busy={state === 'verifying'} busyLabel="Verifying…">Confirm authenticator</Button>
      </form>
    </>}
  </section>;
}

export type OneTimeSecretProps = {
  title?: string;
  secret: string | null;
  /** Drop the host's copy too, so remounting cannot reveal a discarded secret. */
  onHide: () => void;
  /** Defaults to the system clipboard, used only on an explicit copy action. */
  copy?: (text: string) => Promise<void>;
  headingLevel?: 2 | 3;
};

export function OneTimeSecret({ title = 'Personal API token', secret, onHide, copy, headingLevel = 2 }: OneTimeSecretProps) {
  const titleId = useId();
  const [discarded, setDiscarded] = useState(false);
  return <section className="ds-enrollment ds-one-time-secret" aria-labelledby={titleId}>
    <Heading id={titleId} level={headingLevel}>{title}</Heading>
    {discarded || !secret ? <Notice focus={discarded}>Secret hidden. It cannot be shown again here.</Notice> : <>
      <pre className="ds-enrollment-secret" spellCheck={false}>{secret}</pre>
      <div className="ds-enrollment-actions">
        <CopyAction value={secret} copy={copy} />
        <Button tone="secondary" variant="plain" onClick={() => { setDiscarded(true); onHide(); }}>Hide</Button>
      </div>
      <p className="ds-enrollment-hint">Shown once. Store it somewhere safe before hiding it or leaving this view.</p>
    </>}
  </section>;
}

export type RecoveryCodesProps = {
  /** Null indicates an already-issued kit whose contents were discarded; [] means no kit was issued. */
  codes: readonly string[] | null;
  /** Remove the codes from host state on hide or successful continuation. */
  onDiscard: () => void;
  onContinue: () => Promise<void>;
  copy?: OneTimeSecretProps['copy'];
};

function downloadCodes(codes: readonly string[]) {
  const url = URL.createObjectURL(new Blob([codes.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  try {
    link.href = url;
    link.download = 'doughbox-recovery-codes.txt';
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    // Allow the browser to consume the local URL before releasing it.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

export function RecoveryCodes({ codes, onDiscard, onContinue, copy }: RecoveryCodesProps) {
  const titleId = useId();
  const [hidden, setHidden] = useState(false);
  const [saved, setSaved] = useState(false);
  const [state, setState] = useState<'ready' | 'pending' | 'done'>('ready');
  const [error, setError] = useState('');
  const [downloaded, setDownloaded] = useState(false);
  const pending = useRef(false);
  const discarded = useRef(false);
  const proceed = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (state === 'ready' && restoreFocus.current) { proceed.current?.focus(); restoreFocus.current = false; }
  }, [state]);
  function discard() {
    if (discarded.current) return;
    discarded.current = true;
    setHidden(true);
    setDownloaded(false);
    onDiscard();
  }
  async function finish() {
    if (!saved || pending.current || state !== 'ready') return;
    pending.current = true;
    setState('pending');
    setError('');
    try {
      await onContinue();
    } catch {
      pending.current = false;
      restoreFocus.current = true;
      setError('Could not continue. Check your connection and try again.');
      setState('ready');
      return;
    }
    discard();
    setState('done');
  }
  const available = codes !== null && codes.length > 0 && !hidden;
  return <section className="ds-enrollment" aria-labelledby={titleId}>
    <Heading id={titleId} level={2}>Save recovery codes</Heading>
    {state === 'done' ? <Notice>Recovery code acknowledgement complete.</Notice> : !available && !hidden && codes !== null ? <p role="status">No recovery codes are available here.</p> : <>
      <p className="ds-enrollment-intro">Shown once. Each code replaces the second factor once; your password is still required.</p>
      <OneTimeSecret title="Recovery codes" headingLevel={3} secret={available ? codes.join('\n') : null} copy={copy} onHide={discard} />
      {available && <Button tone="secondary" variant="outline" disabled={state === 'pending'} onClick={() => {
        setError('');
        try { downloadCodes(codes); setDownloaded(true); }
        catch { setDownloaded(false); setError('Download unavailable. Copy the codes instead.'); }
      }}>Download codes</Button>}
      {downloaded && <p role="status" className="ds-enrollment-hint">Download requested. Check that the file is saved somewhere safe.</p>}
      <Checkbox label="Saved safely" checked={saved} disabled={state === 'pending'} onChange={event => setSaved(event.currentTarget.checked)} />
      {error && <p className="ds-field-error" role="alert">{error}</p>}
      <Button ref={proceed} disabled={!saved} busy={state === 'pending'} busyLabel="Continuing…" onClick={finish}>Continue</Button>
    </>}
  </section>;
}
