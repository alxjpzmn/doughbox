import { useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import useSwr from 'swr';
import { useForm } from 'react-hook-form';
import { yupResolver } from '@hookform/resolvers/yup';
import * as yup from 'yup';
import useAuth from '@/hooks/useAuth';
import { BASE_URL, fetcher } from '@/lib/http';
import { ApiTokenScope, type ApiTokensResponse, type CreateApiTokenRequest, type IssuedApiToken, type PasswordChangeRequest, type SessionsResponse } from '@/types/core';
import { Button, Card, EmptyState, Field, Heading, InlineAlert, ManagementRow, OneTimeSecret, Select, TextInput } from '@doughbox/design-system';

const passwordSchema = yup.object({
  password: yup.string().required('Enter a new password.').test('length', 'Use 12–128 characters and at most 512 UTF-8 bytes.', value => !!value && [...value].length >= 12 && [...value].length <= 128 && new TextEncoder().encode(value).length <= 512),
  confirm: yup.string().required('Confirm the new password.').oneOf([yup.ref('password')], 'Passwords must match.'),
}).required();
const tokenSchema = yup.object({
  name: yup.string().trim().required('Give the token a descriptive name.').max(80, 'Use at most 80 characters.'),
  scope: yup.mixed<ApiTokenScope>().oneOf(Object.values(ApiTokenScope)).required(),
}).required();
const dateLabel = (value: Date) => new Date(String(value)).toLocaleString();

export default function Security() {
  const { auth, transition, requestReauthentication, recoveryLogin, dismissRecoveryLoginNotice } = useAuth();
  const sessions = useSwr<SessionsResponse>(`${BASE_URL}/auth/sessions`, fetcher);
  const tokens = useSwr<ApiTokensResponse>(`${BASE_URL}/auth/api-tokens`, fetcher);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string } | null>(null);
  // The one-time token never enters SWR, storage, or the clipboard without a user action.
  const [issuedToken, setIssuedToken] = useState<IssuedApiToken | null>(null);
  const submitting = useRef(false);
  const mounted = useRef(true);
  const passwordForm = useForm<yup.InferType<typeof passwordSchema>>({ resolver: yupResolver(passwordSchema) });
  const tokenForm = useForm<yup.InferType<typeof tokenSchema>>({ resolver: yupResolver(tokenSchema), defaultValues: { name: '', scope: ApiTokenScope.Read } });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const run = async (action: string, operation: () => Promise<void>, success: string) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(action);
    setFeedback(null);
    try {
      await operation();
      if (mounted.current) setFeedback({ error: false, message: success });
    } catch (failure) {
      if (mounted.current && !(failure instanceof Error && failure.name === 'AbortError')) setFeedback({ error: true, message: failure && typeof failure === 'object' && 'message' in failure ? String(failure.message) : 'The request could not be completed. Refresh before retrying.' });
    } finally { submitting.current = false; if (mounted.current) setBusy(null); }
  };
  const changePassword = (fields: yup.InferType<typeof passwordSchema>) => run('password', async () => {
    await transition('/password/change', { new_password: fields.password } satisfies PasswordChangeRequest);
    passwordForm.reset();
  }, 'Password changed. Other sessions and automation tokens have been revoked.');
  const createToken = (fields: yup.InferType<typeof tokenSchema>) => run('token-create', async () => {
    const issued = await transition<IssuedApiToken>('/api-tokens', fields satisfies CreateApiTokenRequest);
    if (!mounted.current) return;
    setIssuedToken(issued);
    tokenForm.reset({ name: '', scope: ApiTokenScope.Read });
    await tokens.mutate();
  }, 'Personal token created. Copy it now; it cannot be retrieved later.');
  return <div className="space-y-6">
    <header className="space-y-2"><p className="text-sm text-muted-foreground">Signed in as <strong>{auth?.user?.username}</strong>. Sensitive changes require your password and an authenticator or unused recovery code within the last five minutes.</p><Button type="button" tone="secondary" variant="outline" disabled={!!busy} onClick={requestReauthentication}>Verify identity for sensitive changes</Button><p className="text-xs text-muted-foreground">Verification keeps your drafts. Retry your intended action yourself after verifying; requests are never automatically replayed.</p></header>
    {recoveryLogin && <InlineAlert title="Recovery code used" tone="warning"><div className="space-y-2"><p className="text-sm">You signed in with a recovery code. If your authenticator is lost, replace it now and save the new recovery codes.</p><Button type="button" tone="secondary" variant="outline" onClick={dismissRecoveryLoginNotice}>Dismiss reminder</Button></div></InlineAlert>}
    {feedback && <InlineAlert title={feedback.error ? 'Security action not completed' : 'Security update'} tone={feedback.error ? 'danger' : 'success'} live={feedback.error ? 'assertive' : 'polite'}>{feedback.message}</InlineAlert>}
    <Card className="space-y-4 border border-[var(--ds-border-muted)]"><header className="space-y-2"><Heading>Change password</Heading><p className="text-sm text-[var(--ds-text-muted)]">Your current session is replaced; other sessions and automation tokens are revoked.</p></header><div>
      <form className="space-y-4" onSubmit={passwordForm.handleSubmit(changePassword)}>
        <Field id="security-password" label="New password" hint="12–128 characters and at most 512 UTF-8 bytes. Paste and password managers are supported." error={passwordForm.formState.errors.password?.message}><TextInput type="password" autoComplete="new-password" {...passwordForm.register('password')} disabled={!!busy} /></Field>
        <Field id="security-confirm" label="Confirm new password" error={passwordForm.formState.errors.confirm?.message}><TextInput type="password" autoComplete="new-password" {...passwordForm.register('confirm')} disabled={!!busy} /></Field>
        <Button type="submit" disabled={!!busy}>{busy === 'password' ? 'Changing password…' : 'Change password'}</Button>
      </form>
    </div></Card>
    <Card className="space-y-4 border border-[var(--ds-border-muted)]"><header className="space-y-2"><Heading>Authenticator and recovery codes</Heading><p className="text-sm text-[var(--ds-text-muted)]">Two-factor authentication is mandatory and cannot be disabled.</p></header><div className="space-y-4">
      <p className="text-sm">Replacing your authenticator keeps the old one active until you confirm the new setup. Successful replacement invalidates the old authenticator, recovery codes, other sessions, and automation tokens.</p>
      {busy ? <span aria-disabled="true" role="link" className="text-sm text-[var(--ds-text-muted)]">Replace authenticator</span> : <Link href="~/enroll?next=%2Fdashboard%2Fsecurity" className="text-sm underline underline-offset-4">Replace authenticator</Link>}
      <p className="text-sm">Regeneration replaces every recovery code. Save the new set on the next screen before continuing.</p>
      <Button type="button" tone="secondary" variant="outline" disabled={!!busy} onClick={() => void run('codes', async () => {
        // AuthProvider retains the one-time response and renders the save screen.
        await transition('/recovery-codes/regenerate', {});
      }, 'Recovery codes regenerated.')}>{busy === 'codes' ? 'Regenerating…' : 'Regenerate recovery codes'}</Button>
    </div></Card>
    <Card className="space-y-4 border border-[var(--ds-border-muted)]"><header className="space-y-2"><Heading>Your browser sessions</Heading><p className="text-sm text-[var(--ds-text-muted)]">Only your unexpired fully authenticated sessions are listed. Revoking this session signs you out immediately.</p></header><div className="space-y-3">
      {!sessions.data && !sessions.error && <p role="status">Loading sessions…</p>}
      {sessions.error && <InlineAlert title="Session list unavailable" tone="danger" live="assertive">Session information could not be refreshed. Refresh before revoking a session.</InlineAlert>}
      <Button type="button" size="sm" tone="secondary" variant="outline" disabled={!!busy || sessions.isValidating} onClick={() => void run('sessions-refresh', async () => { await sessions.mutate(); }, 'Sessions refreshed.')}>Refresh sessions</Button>
      {sessions.data && (sessions.data.sessions.length ? <ul className="ds-management-list" role="list" aria-label="Active browser sessions">
        {sessions.data.sessions.map(session => <ManagementRow key={session.id}
          name={session.current ? 'This browser' : 'Other browser session'}
          meta={`Created ${dateLabel(session.created_at)}`}
          detail={<><p>Last active {dateLabel(session.last_seen_at)}</p><p>Expires {dateLabel(session.expires_at)}</p></>}
          actions={<Button type="button" size="sm" aria-label={session.current ? undefined : `Revoke session created ${dateLabel(session.created_at)}`} tone="secondary" variant="outline" disabled={!!busy || !!sessions.error} onClick={() => void run(`session:${session.id}`, async () => { await transition(`/sessions/${encodeURIComponent(session.id)}`, undefined, 'DELETE'); if (mounted.current && !session.current) await sessions.mutate(); }, 'Session revoked.')}>{busy === `session:${session.id}` ? 'Revoking…' : session.current ? 'Sign out' : 'Revoke'}</Button>} />)}
      </ul> : <EmptyState title="No active browser sessions." />)}
    </div></Card>
    <Card className="space-y-4 border border-[var(--ds-border-muted)]"><header className="space-y-2"><Heading>Personal API tokens</Heading><p className="text-sm text-[var(--ds-text-muted)]">Use a separate token for REST API clients and agents. Read permission covers your own holdings and other financial reads; write also permits portfolio changes. Tokens expire after 90 days and cannot manage accounts, use trading MCP or approve broker orders.</p></header><div className="space-y-4">
      <p className="text-sm text-[var(--ds-text-muted)]">For portfolio access, keep Read selected, give the token a name, then create it after verifying your password and second factor. Copy the token once into your client’s secret configuration; leaving this page clears its display. No broker connection is required.</p>
      <p className="text-xs text-[var(--ds-text-muted)]">Send <code>Authorization: Bearer &lt;personal API token&gt;</code> on each request. Never put tokens in URLs or send browser cookies alongside them. Store the secret securely, and revoke it below when no longer needed. To replace a token, create a new one, update your client, then revoke the old one.</p>
      <pre className="overflow-x-auto rounded-md border border-[var(--ds-border-muted)] p-3 text-xs"><code>{`curl -H "Authorization: Bearer $DOUGHBOX_API_TOKEN" \\\n  "${window.location.origin}/api/portfolio"`}</code></pre>
      <p className="text-xs text-[var(--ds-text-muted)]">Set <code>DOUGHBOX_API_TOKEN</code> through your client’s secret manager or a private environment variable, not a literal secret in shell history. <code>GET /api/positions</code> reads security quantities; <code>GET /api/portfolio</code> includes cash and manual assets with stored EUR valuations.</p>
      <form className="space-y-3" onSubmit={tokenForm.handleSubmit(createToken)}>
        <Field id="token-name" label="Token name" error={tokenForm.formState.errors.name?.message}><TextInput {...tokenForm.register('name')} disabled={!!busy || !!tokens.error} /></Field>
        <Field id="token-scope" label="Permission" hint="Use read permission unless automation must change your portfolio, import statements, or change your private schedules.">
          <Select value={tokenForm.watch('scope')} onValueChange={value => tokenForm.setValue('scope', value as ApiTokenScope)} disabled={!!busy || !!tokens.error}
            options={[{ value: ApiTokenScope.Read, label: 'Read — view own financial data' }, { value: ApiTokenScope.Write, label: 'Write — also change own portfolio' }]} />
        </Field>
        <Button type="submit" disabled={!!busy || !!tokens.error}>{busy === 'token-create' ? 'Creating…' : 'Create personal token'}</Button>
      </form>
      {issuedToken && <div className="space-y-2"><p className="text-sm">{issuedToken.scope} token · expires {dateLabel(issuedToken.expires_at)}. Copy it now; it is shown only here.</p><OneTimeSecret key={issuedToken.id} title="Personal API token" secret={issuedToken.token} onHide={() => setIssuedToken(null)} /></div>}
      {!tokens.data && !tokens.error && <p role="status">Loading personal tokens…</p>}
      {tokens.error && <InlineAlert title="Token list unavailable" tone="danger" live="assertive">Personal tokens could not be refreshed. Refresh before changing tokens.</InlineAlert>}
      <Button type="button" size="sm" tone="secondary" variant="outline" disabled={!!busy || tokens.isValidating} onClick={() => void run('tokens-refresh', async () => { await tokens.mutate(); }, 'Tokens refreshed.')}>Refresh tokens</Button>
      {tokens.data && (tokens.data.tokens.length ? <ul className="ds-management-list" role="list" aria-label="Active personal tokens">
        {tokens.data.tokens.map(token => <ManagementRow key={token.id} name={token.name}
          meta={`${token.scope} · created ${dateLabel(token.created_at)}`}
          detail={`Expires ${dateLabel(token.expires_at)}`}
          actions={<Button type="button" size="sm" aria-label={`Revoke token ${token.name}`} tone="secondary" variant="outline" disabled={!!busy || !!tokens.error} onClick={() => void run(`token:${token.id}`, async () => { await transition(`/api-tokens/${encodeURIComponent(token.id)}`, undefined, 'DELETE'); if (mounted.current) { setIssuedToken(current => current?.id === token.id ? null : current); await tokens.mutate(); } }, 'Personal token revoked.')}>{busy === `token:${token.id}` ? 'Revoking…' : 'Revoke'}</Button>} />)}
      </ul> : <EmptyState title="No active personal tokens." />)}
    </div></Card>
  </div>;
}
