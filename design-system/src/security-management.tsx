import { useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from './actions.js';
import { EmptyState, InlineAlert, MetadataList } from './feedback.js';
import { Field, TextInput } from './fields.js';
import { Heading } from './foundations.js';
import { Confirmation, Overlay } from './overlays.js';

export type ManagementRowProps = {
  name: string; meta: ReactNode; detail: ReactNode; actions?: ReactNode;
};

/** Use in a named list. Repeated action labels must identify their own target. */
export function ManagementRow({ name, meta, detail, actions }: ManagementRowProps) {
  const id = useId();
  return <li className="ds-management-row" aria-labelledby={id}>
    <div className="ds-management-identity"><strong id={id}>{name}</strong><span>{meta}</span></div>
    <div className="ds-management-detail">{detail}</div>
    {actions && <div className="ds-management-actions">{actions}</div>}
  </li>;
}

function useReview<T>() {
  const [target, setTarget] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const submitting = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLElement>(null);
  function open(value: T, trigger: HTMLElement) {
    if (submitting.current) return;
    opener.current = trigger;
    setError(''); setNotice(''); setTarget(value);
  }
  function close() { if (!submitting.current) setTarget(null); }
  async function submit(operation: () => Promise<void>, success: string, failure: string) {
    if (submitting.current || target === null) return;
    submitting.current = true;
    setBusy(true); setError('');
    try {
      await operation();
      setNotice(success); setTarget(null);
    } catch {
      // Host errors may contain sensitive data. Only show the local recovery message.
      setError(failure);
    } finally { submitting.current = false; setBusy(false); }
  }
  const returnFocus = () => opener.current?.isConnected && !opener.current.matches(':disabled') ? opener.current : panel.current;
  return { target, busy, error, notice, panel, open, close, submit, returnFocus };
}

function ReviewError({ message }: { message: string }) {
  return message ? <InlineAlert title="Change not confirmed" tone="danger" live="assertive">{message}</InlineAlert> : null;
}

export type SecuritySession = {
  /** A non-secret management identifier, never a cookie or access credential. */
  id: string; name: string; device: string; lastActive: string; current: boolean;
};
export type SecuritySessionsProps = {
  sessions: readonly SecuritySession[];
  /** Authorize and revoke only this ID, publish the updated list, and handle current-device sign-out. */
  onRevokeSession: (id: string) => Promise<void>;
};

export function SecuritySessions({ sessions, onRevokeSession }: SecuritySessionsProps) {
  const title = useId();
  const review = useReview<SecuritySession>();
  const session = review.target;
  return <section className="ds-security-panel" ref={review.panel} tabIndex={-1} aria-labelledby={title}>
    <header><Heading id={title}>Your browser sessions</Heading>
      <p>Review a session before revoking. Revoking this session signs you out.</p></header>
    {sessions.length ? <ul className="ds-management-list" role="list" aria-label="Active browser sessions">
      {sessions.map(item => <ManagementRow key={item.id} name={item.name} meta={item.device} detail={item.lastActive}
        actions={<Button tone="secondary" variant="outline" aria-haspopup="dialog" aria-label={`Manage session: ${item.name}`}
          onClick={event => review.open(item, event.currentTarget)}>Manage</Button>} />)}
    </ul> : <EmptyState title="No active browser sessions">No sessions are available to revoke.</EmptyState>}
    <footer>Revoking a browser session does not revoke personal API tokens.</footer>
    <p role="status" className="ds-security-notice">{review.notice}</p>
    {session && <Confirmation open onOpenChange={open => { if (!open) review.close(); }} returnFocus={review.returnFocus}
      title={`Revoke ${session.name}?`} destructive busy={review.busy}
      description={session.current ? 'This is your current session. Revoking it signs you out of this browser immediately. Your other sessions stay active.' : 'Only this browser session will be signed out. Your current session and other devices stay active.'}
      actionLabel={session.current ? 'Revoke and sign out' : 'Revoke session'} onConfirm={() => void review.submit(
        () => onRevokeSession(session.id), `Revoked session: ${session.name}.`, 'Review the selected device and try again, or cancel to check the session list.')}>
      <div className="ds-security-review"><MetadataList compact rows={[
        { id: 'device', term: 'Browser and device', value: session.device },
        { id: 'activity', term: 'Last active', value: session.lastActive },
      ]} /><ReviewError message={review.error} /></div>
    </Confirmation>}
  </section>;
}

export type AdministrationUser = {
  id: string; name: string; role: 'Member' | 'Administrator'; access: 'active' | 'disabled';
  current: boolean; canChangeAccess: boolean;
};
export type AdministrationInvitation = { id: string; recipient: string; expiry: string };
export type SecurityAdministrationProps = { role: 'member' } | {
  role: 'administrator'; users: readonly AdministrationUser[]; invitations: readonly AdministrationInvitation[];
  /** Each host action must independently authorize the request before changing the target and publishing fresh rows. */
  onSetUserAccess: (id: string, access: AdministrationUser['access']) => Promise<void>;
  onRevokeInvitation: (id: string) => Promise<void>;
  onCreateInvitation: (recipient: string) => Promise<void>;
};

type AccessReview = { kind: 'user'; user: AdministrationUser } | { kind: 'invitation'; invitation: AdministrationInvitation } | { kind: 'create' };

/** Fail closed before mounting the directory, dialogs, or action handlers. This is not host authorization. */
export function SecurityAdministration(props: SecurityAdministrationProps) {
  if (props.role !== 'administrator') return <InlineAlert title="Administrator access required">Only authorized administrators can manage users and invitations.</InlineAlert>;
  return <AdministratorDirectory {...props} />;
}

function AdministratorDirectory({ users, invitations, onSetUserAccess, onRevokeInvitation, onCreateInvitation }: Extract<SecurityAdministrationProps, { role: 'administrator' }>) {
  const title = useId();
  const formId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [recipient, setRecipient] = useState('');
  const [invalid, setInvalid] = useState(false);
  const review = useReview<AccessReview>();
  const user = review.target?.kind === 'user' ? review.target.user : null;
  const invite = review.target?.kind === 'invitation' ? review.target.invitation : null;
  const disable = user?.access === 'active';
  return <section className="ds-security-panel" ref={review.panel} tabIndex={-1} aria-labelledby={title}>
    <header><Heading id={title}>Users &amp; invitations</Heading>
      <p>Administrators manage access, not another user’s private portfolio.</p></header>
    {users.length > 0 || invitations.length > 0 ? <ul className="ds-management-list" role="list" aria-label="Users and pending invitations">
      {users.map(item => <ManagementRow key={`user:${item.id}`} name={item.name} meta={`${item.role} · ${item.access}${item.current ? ' · you' : ''}`} detail="Private portfolio"
        actions={item.canChangeAccess ? <Button tone="secondary" variant="outline" aria-haspopup="dialog" aria-label={`Manage user: ${item.name}`}
          onClick={event => review.open({ kind: 'user', user: item }, event.currentTarget)}>Manage</Button> : <span>View only</span>} />)}
      {invitations.map(item => <ManagementRow key={`invitation:${item.id}`} name={`Member invitation for ${item.recipient}`} meta="Single use · shared manually" detail={item.expiry}
        actions={<Button tone="secondary" variant="outline" aria-haspopup="dialog" aria-label={`Manage invitation for ${item.recipient}`}
          onClick={event => review.open({ kind: 'invitation', invitation: item }, event.currentTarget)}>Manage</Button>} />)}
    </ul> : <EmptyState title="No users or pending invitations" />}
    <footer><Button aria-haspopup="dialog" onClick={event => {
      setRecipient(''); setInvalid(false); review.open({ kind: 'create' }, event.currentTarget);
    }}>Create invitation</Button></footer>
    <p className="ds-security-notice" role="status">{review.notice}</p>
    {user && <Confirmation open onOpenChange={open => { if (!open) review.close(); }} returnFocus={review.returnFocus}
      title={`${disable ? 'Disable' : 'Re-enable'} ${user.name}?`} destructive={disable} busy={review.busy}
      description={disable ? `Disabling ${user.name} blocks sign-in and revokes this account’s sessions and automation credentials.${user.current ? ' This is your account; you will be signed out.' : ''}` : `Allow ${user.name} to sign in again. Prior sessions and credentials are not restored. Required authenticator enrollment still applies.`}
      actionLabel={disable ? 'Disable account' : 'Re-enable account'} onConfirm={() => void review.submit(
        () => onSetUserAccess(user.id, disable ? 'disabled' : 'active'), `${disable ? 'Disabled' : 'Re-enabled'} ${user.name}.`, 'Check your permissions and the account’s current access before trying again.')}>
      <ReviewError message={review.error} />
    </Confirmation>}
    {invite && <Confirmation open onOpenChange={open => { if (!open) review.close(); }} returnFocus={review.returnFocus}
      title={`Revoke invitation for ${invite.recipient}?`} destructive busy={review.busy}
      description={`This single-use member invitation will no longer be accepted. Other invitations and existing users are unaffected. ${invite.expiry}.`}
      actionLabel="Revoke invitation" onConfirm={() => void review.submit(() => onRevokeInvitation(invite.id),
        `Revoked invitation for ${invite.recipient}.`, 'Check whether this invitation is still pending before trying again.')}>
      <ReviewError message={review.error} />
    </Confirmation>}
    {review.target?.kind === 'create' && <Overlay open onOpenChange={open => { if (!open) review.close(); }} dismissible={!review.busy}
      title="Create member invitation" description="Create a single-use invitation to share manually. The recipient label identifies the invitation; it does not verify the person redeeming it."
      initialFocus={() => input.current} returnFocus={review.returnFocus} footer={<>
        <Button tone="secondary" variant="outline" disabled={review.busy} onClick={review.close}>Cancel</Button>
        <Button type="submit" form={formId} busy={review.busy} busyLabel="Creating invitation…">Create invitation</Button>
      </>}>
      <form id={formId} noValidate className="ds-security-review" onSubmit={event => {
        event.preventDefault();
        const label = recipient.trim();
        if (!label) { setInvalid(true); input.current?.focus(); return; }
        void review.submit(() => onCreateInvitation(label), `Created invitation for ${label}.`, 'Check for an existing invitation for this recipient or try again.');
      }}><Field required label="Recipient label" error={invalid ? 'Enter a recipient label.' : undefined}>
        <TextInput ref={input} value={recipient} autoComplete="off" disabled={review.busy}
          onChange={event => { setRecipient(event.currentTarget.value); setInvalid(false); }} />
      </Field><ReviewError message={review.error} /></form>
    </Overlay>}
  </section>;
}
