import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactElement, RefObject } from 'react';
import { Button } from './actions.js';
import { Field, TextInput } from './fields.js';
import { Overlay } from './overlays.js';

export type AccessCredentials = { username: string; password: string };
export type AccessFactor = { method: 'authenticator' | 'recovery'; code: string };
type HostAction = (signal: AbortSignal) => Promise<void>;

// Ignore late replies even if the host cannot abort an already-sent request.
function useGateAction() {
  const active = useRef<AbortController | null>(null);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  useLayoutEffect(() => () => { active.current?.abort(); }, []);

  async function run(name: string, action: HostAction, success: () => void, failure: string, replace = false) {
    if (active.current && !replace) return;
    active.current?.abort();
    const attempt = new AbortController();
    active.current = attempt;
    setPending(name);
    setError('');
    try { await action(attempt.signal); }
    catch {
      if (!attempt.signal.aborted) { active.current = null; setPending(''); setError(failure); }
      return;
    }
    if (attempt.signal.aborted) return;
    active.current = null;
    setPending('');
    success();
  }
  return { pending, error, clearError: () => setError(''), run };
}

function FactorInput({ method, onSwitch, disabled, input }: {
  method: AccessFactor['method']; onSwitch: () => void; disabled: boolean; input: RefObject<HTMLInputElement | null>;
}) {
  const authenticator = method === 'authenticator';
  return <div className="ds-access-factor">
    <Field label={authenticator ? 'Six-digit authenticator code' : 'Unused recovery code'} required>
      <TextInput key={method} ref={input} name="code" type="text" inputMode={authenticator ? 'numeric' : 'text'}
        pattern={authenticator ? '[0-9]{6}' : undefined} autoComplete="one-time-code" autoCapitalize="none"
        autoCorrect="off" spellCheck={false} readOnly={disabled} />
    </Field>
    <Button variant="plain" disabled={disabled} onClick={onSwitch}>
      {authenticator ? 'Use a recovery code' : 'Use an authenticator code'}
    </Button>
  </div>;
}

export type SignInProps = {
  /** Resolve only after the host establishes a pending second-factor challenge, never a full session. */
  onPassword: (credentials: AccessCredentials, signal: AbortSignal) => Promise<void>;
  /** Resolve only after the host verifies this challenge and factor. */
  onFactor: (factor: AccessFactor, signal: AbortSignal) => Promise<void>;
  /** Discard any pending password challenge. No credentials or challenge tokens are persisted here. */
  onCancel: HostAction;
  onVerified: () => void;
};

export function SignIn({ onPassword, onFactor, onCancel, onVerified }: SignInProps) {
  const title = useId();
  const [step, setStep] = useState<'password' | 'factor' | 'cancel' | 'verified'>('password');
  const [method, setMethod] = useState<AccessFactor['method']>('authenticator');
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const code = useRef<HTMLInputElement>(null);
  const restoreUsername = useRef(false);
  const request = useGateAction();
  const busy = !!request.pending;
  useLayoutEffect(() => {
    if (step === 'factor') code.current?.focus();
    if (step === 'password' && restoreUsername.current) { username.current?.focus(); restoreUsername.current = false; }
  }, [step, method]);
  useLayoutEffect(() => {
    if (request.error) (step === 'factor' ? code.current : password.current)?.focus();
  }, [request.error, step]);

  function cancel() {
    setStep('cancel');
    void request.run('cancel', onCancel, () => {
      restoreUsername.current = true;
      setMethod('authenticator');
      setStep('password');
    }, 'Could not finish canceling sign-in. Retry before starting again.', true);
  }

  return <section className="ds-card ds-access-card" aria-labelledby={title}>
    <h1 className="ds-access-title" id={title} tabIndex={-1}>{step === 'password' ? 'Sign in to Doughbox' : step === 'factor' ? 'Two-factor verification' : step === 'cancel' ? 'Cancel sign-in' : 'Identity verified'}</h1>
    {step === 'password' && <>
      <p className="ds-access-description">Your portfolio stays private. Password success alone does not grant access.</p>
      <form className="ds-access-form" onSubmit={(event) => {
        event.preventDefault();
        if (!username.current || !password.current) return;
        const credentials = { username: username.current.value, password: password.current.value };
        password.current.value = '';
        void request.run('password', signal => onPassword(credentials, signal), () => setStep('factor'), 'Could not continue sign-in. Check your details and try again.');
      }}>
        <Field label="Username" required><TextInput ref={username} name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} readOnly={busy} /></Field>
        <Field label="Password" required><TextInput ref={password} name="password" type="password" autoComplete="current-password" readOnly={busy} /></Field>
        {request.error && <p role="alert" className="ds-field-error">{request.error}</p>}
        <div className="ds-access-actions"><Button type="submit" busy={busy} busyLabel="Checking…">Continue</Button>
          {busy && <Button variant="plain" onClick={cancel}>Cancel</Button>}</div>
      </form>
      <p className="ds-access-note">Next: authenticator or unused recovery code.<br />No open registration; invitations are issued by an administrator.</p>
    </>}
    {step === 'factor' && <>
      <p className="ds-access-description">Enter a code to finish signing in. If your challenge has expired, cancel and start again.</p>
      <form className="ds-access-form" onSubmit={(event) => {
        event.preventDefault();
        if (!code.current) return;
        const factor = { method, code: code.current.value };
        code.current.value = '';
        void request.run('factor', signal => onFactor(factor, signal), () => { setStep('verified'); onVerified(); }, 'Could not verify this code. Try a new authenticator code or an unused recovery code.');
      }}>
        <FactorInput input={code} method={method} disabled={busy} onSwitch={() => { request.clearError(); setMethod(method === 'authenticator' ? 'recovery' : 'authenticator'); }} />
        {request.error && <p role="alert" className="ds-field-error">{request.error}</p>}
        <div className="ds-access-actions"><Button type="submit" busy={busy} busyLabel="Verifying…">Verify and sign in</Button>
          <Button variant="plain" onClick={cancel}>Cancel</Button></div>
      </form>
    </>}
    {step === 'cancel' && <>{request.error && <p role="alert" className="ds-field-error">{request.error}</p>}
      <div className="ds-access-actions"><Button onClick={cancel} busy={busy} busyLabel="Canceling…">Retry cancellation</Button></div></>}
    {step === 'verified' && <p role="status">Sign-in complete.</p>}
  </section>;
}

export type ReauthenticateProps = {
  /** The specific account action being unlocked; changing it invalidates the open form. */
  scope: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger?: ReactElement;
  returnFocus?: () => HTMLElement | null;
  onVerify: (input: AccessFactor & { password: string; scope: string }, signal: AbortSignal) => Promise<void>;
  /** Notify the host of verification only. Do not execute the protected action automatically. */
  onVerified: (scope: string) => void;
};

function ScopedForm({ scope, onVerify, onVerified, onOpenChange, password }: Pick<ReauthenticateProps, 'scope' | 'onVerify' | 'onVerified' | 'onOpenChange'> & { password: RefObject<HTMLInputElement | null> }) {
  const [method, setMethod] = useState<AccessFactor['method']>('authenticator');
  const code = useRef<HTMLInputElement>(null);
  const switched = useRef(false);
  const request = useGateAction();
  useLayoutEffect(() => { if (switched.current) code.current?.focus(); }, [method]);
  useLayoutEffect(() => { if (request.error) password.current?.focus(); }, [request.error, password]);
  return <form className="ds-access-form" onSubmit={(event) => {
    event.preventDefault();
    if (!password.current || !code.current) return;
    const input = { scope, method, password: password.current.value, code: code.current.value };
    password.current.value = ''; code.current.value = '';
    void request.run('verify', signal => onVerify(input, signal), () => { onOpenChange(false); onVerified(scope); }, 'Could not verify your identity. Check your password and code, then try again.');
  }}>
    <Field label="Current password" required><TextInput ref={password} name="password" type="password" autoComplete="current-password" readOnly={!!request.pending} /></Field>
    <FactorInput input={code} method={method} disabled={!!request.pending} onSwitch={() => {
      switched.current = true; request.clearError(); setMethod(method === 'authenticator' ? 'recovery' : 'authenticator');
    }} />
    <p className="ds-access-note">Verification protects this account action only. It does not approve a broker order or start another session.</p>
    {request.error && <p role="alert" className="ds-field-error">{request.error}</p>}
    <div className="ds-access-actions ds-access-dialog-actions"><Button variant="outline" tone="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
      <Button type="submit" busy={!!request.pending} busyLabel="Verifying…">Verify identity</Button></div>
  </form>;
}

export function Reauthenticate({ scope, open, onOpenChange, trigger, returnFocus, onVerify, onVerified }: ReauthenticateProps) {
  const password = useRef<HTMLInputElement>(null);
  return <Overlay title="Verify your identity" description={`Confirm your password and second factor for: ${scope}.`}
    open={open} trigger={trigger} onOpenChange={onOpenChange} initialFocus={() => password.current} returnFocus={returnFocus}>
    {open && <ScopedForm key={scope} scope={scope} password={password} onVerify={onVerify} onVerified={onVerified} onOpenChange={onOpenChange} />}
  </Overlay>;
}

export type AuthUnavailableProps = {
  /** Resolve only for a positively verified session; outages and expired sessions must reject. */
  onRetry: HostAction;
  onSignOut: HostAction;
  onVerified: () => void;
  onSignedOut: () => void;
};

/** Standalone gate, never a visual cover for a mounted private shell. */
export function AuthUnavailable({ onRetry, onSignOut, onVerified, onSignedOut }: AuthUnavailableProps) {
  const title = useId();
  const request = useGateAction();
  return <section className="ds-card ds-access-card" aria-labelledby={title}>
    <h2 className="ds-access-title" id={title}>Session unverified</h2>
    <p className="ds-access-description">Your financial data stays hidden until your session can be verified. Retry the check or sign out.</p>
    {request.error && <p role="alert" className="ds-field-error">{request.error}</p>}
    <div className="ds-access-actions"><Button busy={request.pending === 'retry'} busyLabel="Checking…" disabled={request.pending === 'signout'}
      onClick={() => void request.run('retry', onRetry, onVerified, 'Session still unverified. Try again later or sign out.')}>Retry session</Button>
      <Button variant="plain" busy={request.pending === 'signout'} busyLabel="Signing out…"
        onClick={() => void request.run('signout', onSignOut, onSignedOut, 'Could not finish signing out. Your financial data is still hidden. Retry sign out.', true)}>Sign out</Button></div>
  </section>;
}
