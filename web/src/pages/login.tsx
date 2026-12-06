import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { useForm } from 'react-hook-form';
import { yupResolver } from '@hookform/resolvers/yup';
import * as yup from 'yup';
import useAuth, { focusedProposalId, safeDashboardPath } from '@/hooks/useAuth';
import { CodeType, SessionStage, type LoginRequest, type VerificationRequest } from '@/types/core';
import { Button, Card, Checkbox, Field, Heading, InlineAlert, TextInput } from '@doughbox/design-system';

const passwordSchema = yup.object({
  username: yup.string().required('Enter your username.'),
  password: yup.string().required('Enter your password.'),
}).required();
const codeSchema = yup.object({ code: yup.string().required('Enter your verification code.') }).required();

export default function Login() {
  const { auth, status, error: authError, transition, refresh, logout } = useAuth();
  const [, navigate] = useLocation();
  const [codeType, setCodeType] = useState(CodeType.Totp);
  const [rememberDevice, setRememberDevice] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const mounted = useRef(true);
  const proposalId = focusedProposalId();
  const next = safeDashboardPath(new URLSearchParams(window.location.search).get('next'))
    ?? (proposalId ? `/dashboard/trading?proposal=${encodeURIComponent(proposalId)}` : null)
    ?? '/dashboard/overview';
  const passwordForm = useForm<yup.InferType<typeof passwordSchema>>({ resolver: yupResolver(passwordSchema) });
  const codeForm = useForm<yup.InferType<typeof codeSchema>>({ resolver: yupResolver(codeSchema) });
  const challenge = auth?.stage === SessionStage.MfaRequired;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (status !== 'ready') return;
    if (auth?.stage === SessionStage.Authenticated) navigate(next, { replace: true });
    if (auth?.stage === SessionStage.EnrollmentRequired) navigate(`/enroll?next=${encodeURIComponent(next)}`, { replace: true });
  }, [auth?.stage, status, navigate, next]);
  useEffect(() => { setError(''); codeForm.reset(); }, [auth?.stage, codeForm.reset]);
  const run = async (operation: () => Promise<unknown>) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try { await operation(); }
    catch (failure) {
      if (mounted.current && !(failure instanceof Error && failure.name === 'AbortError')) setError(failure && typeof failure === 'object' && 'message' in failure ? String(failure.message) : 'Sign in is unavailable. Please try again.');
    } finally { submitting.current = false; if (mounted.current) setBusy(false); }
  };
  return <Card className="max-w-sm space-y-4">
      <header className="space-y-2"><Heading level={1}>{challenge ? 'Two-factor verification' : 'Sign in to Doughbox'}</Heading><p className="text-sm text-[var(--ds-text-muted)]">{challenge ? `Enter a code for ${auth?.user?.username ?? 'your account'}.` : 'Use your username, password, and authenticator app.'}</p></header>
      <div className="space-y-4">
        {status === 'loading' && <p role="status">Checking your session…</p>}
        {status === 'error' && <InlineAlert title="Session unavailable" tone="danger" live="assertive"><div className="space-y-2"><p>{authError?.message ?? 'Your session could not be checked.'}</p><Button type="button" tone="secondary" variant="outline" onClick={() => void refresh()}>Retry session</Button></div></InlineAlert>}
        {status === 'ready' && auth?.setup_required && <p className="text-sm text-[var(--ds-text-muted)]">This installation needs its first administrator. Ask the server operator for the console-generated bootstrap link. This page cannot create an account without a valid link.</p>}
        {status === 'ready' && !challenge && auth?.stage === SessionStage.Anonymous && <form className="space-y-4" onSubmit={passwordForm.handleSubmit(fields => run(async () => {
          await transition('/login', fields satisfies LoginRequest);
          passwordForm.reset({ username: fields.username, password: '' });
        }))}>
          <Field id="login-username" label="Username" error={passwordForm.formState.errors.username?.message}><TextInput autoComplete="username" autoCapitalize="none" spellCheck={false} {...passwordForm.register('username')} disabled={busy} /></Field>
          <Field id="login-password" label="Password" error={passwordForm.formState.errors.password?.message}><TextInput type="password" autoComplete="current-password" {...passwordForm.register('password')} disabled={busy} /></Field>
          <Button className="w-full" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
          <p className="text-xs text-[var(--ds-text-muted)]">New accounts require an administrator-issued invitation. If you have lost both factors, contact your server operator for recovery.</p>
        </form>}
        {status === 'ready' && challenge && <form className="space-y-4" onSubmit={codeForm.handleSubmit(fields => run(async () => {
          if (codeType === CodeType.Totp && !/^\d{6}$/.test(fields.code)) { setError('Enter the six-digit code from your authenticator.'); return; }
          await transition('/mfa/verify', { code: fields.code, code_type: codeType, ...(rememberDevice && { remember_device: true }) } satisfies VerificationRequest);
          codeForm.reset();
        }))}>
          <Field id="login-code" label={codeType === CodeType.Totp ? 'Six-digit authenticator code' : 'Unused recovery code'} error={codeForm.formState.errors.code?.message}><TextInput type="text" inputMode={codeType === CodeType.Totp ? 'numeric' : 'text'} autoComplete="one-time-code" {...codeForm.register('code')} disabled={busy} /></Field>
          <p className="text-xs text-[var(--ds-text-muted)]">This password challenge expires at {new Date(String(auth?.expires_at)).toLocaleTimeString()}. If it expires, sign in again with your password.</p>
          <Button type="button" tone="secondary" variant="plain" disabled={busy} onClick={() => { setCodeType(codeType === CodeType.Totp ? CodeType.Recovery : CodeType.Totp); codeForm.reset(); setError(''); }}>{codeType === CodeType.Totp ? 'Use a recovery code' : 'Use an authenticator code'}</Button>
          <Checkbox label="Keep me signed in on this device" description="For up to 30 days. Leave unchecked on shared computers."
            checked={rememberDevice} disabled={busy} onChange={event => setRememberDevice(event.currentTarget.checked)} />
          <Button className="w-full" type="submit" disabled={busy}>{busy ? 'Verifying…' : 'Verify and sign in'}</Button>
          <Button className="w-full" type="button" tone="secondary" variant="outline" disabled={busy} onClick={() => void run(logout)}>Back to password sign in</Button>
        </form>}
        {error && <InlineAlert title="Request not completed" tone="danger" live="assertive">{error}</InlineAlert>}
      </div>
  </Card>;
}
