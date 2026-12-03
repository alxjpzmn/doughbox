import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Heading } from '../src/foundations.js';
import { SecurityAdministration, SecuritySessions } from '../src/security-management.js';
import type { AdministrationInvitation, AdministrationUser, SecuritySession } from '../src/security-management.js';

type LocalDirectory<T> = { snapshot: T; commit: (update: (state: T) => T) => Promise<T> };

// A story-only service: commit against the latest snapshot after the asynchronous boundary.
// Unmounting the provider ends its authority; navigating between its children does not.
function useLocalDirectory<T>(initial: T): LocalDirectory<T> {
  const [snapshot, publish] = useState(initial);
  const latest = useRef(initial);
  const authority = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    authority.current = Symbol();
    latest.current = initial; publish(initial);
    return () => { authority.current = null; };
  }, [initial]);
  async function commit(update: (state: T) => T) {
    const grant = authority.current;
    await new Promise(resolve => setTimeout(resolve, 120));
    if (grant === null || grant !== authority.current) throw new Error('Access context changed.');
    latest.current = update(latest.current);
    publish(latest.current);
    return latest.current;
  }
  return { snapshot, commit };
}

type OwnedSession = SecuritySession & { owner: string };
const browserFixture: { viewer: string | null; sessions: readonly OwnedSession[] } = {
  viewer: 'local-viewer', sessions: [
    { id: 'browser-desktop', owner: 'local-viewer', name: 'Current session', device: 'Firefox · macOS', lastActive: 'Active now', current: true },
    { id: 'browser-mobile', owner: 'local-viewer', name: 'Mobile browser', device: 'Safari · iOS', lastActive: '15 Nov, 09:12 UTC', current: false },
  ],
};

const BrowserHost = createContext<LocalDirectory<typeof browserFixture> | null>(null);

/** Standalone or attached to the shell's persistent, in-memory access provider. */
export function SecurityWorkspace({ onSignOut }: { onSignOut?: () => void } = {}) {
  const host = useContext(BrowserHost);
  const viewer = host?.snapshot.viewer;
  const signedOut = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (viewer === null) signedOut.current?.focus(); }, [viewer]);
  if (!host) return <SecurityWorkspaceProvider><SecurityWorkspace onSignOut={onSignOut} /></SecurityWorkspaceProvider>;
  const { snapshot, commit } = host;
  if (snapshot.viewer === null) return <section className="ds-security-panel"><header>
    <h2 className="ds-heading" data-level="2" tabIndex={-1} ref={signedOut}>You’re signed out</h2>
    <p>The current example session has ended. Other browser sessions were not changed.</p>
  </header></section>;
  return <SecuritySessions sessions={snapshot.sessions.filter(s => s.owner === snapshot.viewer)} onRevokeSession={async id => {
    const next = await commit(state => {
      const session = state.sessions.find(s => s.id === id && s.owner === state.viewer);
      if (!state.viewer || !session) throw new Error('Session is not available to this viewer.');
      return { viewer: session.current ? null : state.viewer, sessions: state.sessions.filter(s => s.id !== id) };
    });
    if (next.viewer === null) onSignOut?.();
  }} />;
}

type ExampleDirectory = {
  principalId: string; users: readonly AdministrationUser[]; invitations: readonly AdministrationInvitation[]; nextInvitation: number;
};
const directoryFixture: ExampleDirectory = {
  principalId: 'local-viewer', users: [
    { id: 'local-viewer', name: 'demo-administrator', role: 'Administrator', access: 'active', current: true, canChangeAccess: false },
    { id: 'example-member', name: 'demo-member', role: 'Member', access: 'active', current: false, canChangeAccess: true },
  ], invitations: [{ id: 'initial-invitation', recipient: 'demo-colleague', expiry: 'Expires in 7 days' }], nextInvitation: 1,
};

const AdministrationHost = createContext<LocalDirectory<ExampleDirectory | null> | null | undefined>(undefined);

/** Mount above route switches. Member sessions neither render nor initialize administrator records. */
export function SecurityWorkspaceProvider({ administrator = false, children }: { administrator?: boolean; children: ReactNode }) {
  const browser = useLocalDirectory(browserFixture);
  const authorized = administrator && browser.snapshot.viewer !== null;
  const directory = useLocalDirectory(authorized ? directoryFixture : null);
  return <BrowserHost.Provider value={browser}>
    <AdministrationHost.Provider value={authorized ? directory : null}>{children}</AdministrationHost.Provider>
  </BrowserHost.Provider>;
}

function isAuthorized(state: ExampleDirectory) {
  return state.users.some(user => user.id === state.principalId && user.role === 'Administrator' && user.access === 'active');
}

/** The shell mounts this example only for an explicitly authorized local administrator. */
export function AdministrationWorkspace() {
  const host = useContext(AdministrationHost);
  if (host === undefined) return <SecurityWorkspaceProvider administrator><AdministrationWorkspace /></SecurityWorkspaceProvider>;
  if (!host?.snapshot || !isAuthorized(host.snapshot)) return <SecurityAdministration role="member" />;
  const { snapshot, commit } = host;
  async function authorizedChange(update: (state: ExampleDirectory) => ExampleDirectory) {
    await commit(state => {
      if (!state || !isAuthorized(state)) throw new Error('Administrator access required.');
      return update(state);
    });
  }
  return <div className="story-stack">
    <header><Heading>Local administrator workspace</Heading>
      <p className="story-caption">Authorized example administrator · in-memory access records only. No messages, links or credentials are issued.</p></header>
    <SecurityAdministration role="administrator" users={snapshot.users} invitations={snapshot.invitations}
      onSetUserAccess={(id, access) => authorizedChange(state => {
        const user = state.users.find(item => item.id === id);
        if (!user?.canChangeAccess || user.id === state.principalId || user.access === access) throw new Error('User access cannot be changed.');
        return { ...state, users: state.users.map(item => item.id === id ? { ...item, access } : item) };
      })}
      onRevokeInvitation={id => authorizedChange(state => {
        if (!state.invitations.some(item => item.id === id)) throw new Error('Invitation is no longer pending.');
        return { ...state, invitations: state.invitations.filter(item => item.id !== id) };
      })}
      onCreateInvitation={label => authorizedChange(state => {
        const recipient = label.trim();
        if (!recipient || state.invitations.some(item => item.recipient.toLowerCase() === recipient.toLowerCase())) throw new Error('Choose a new recipient.');
        return { ...state, nextInvitation: state.nextInvitation + 1,
          invitations: [...state.invitations, { id: `local-invitation-${state.nextInvitation}`, recipient, expiry: 'Expires in 7 days' }] };
      })} />
  </div>;
}
