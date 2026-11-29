import { useRef, useState } from 'react';
import { Button } from '../src/actions.js';
import { SignIn } from '../src/auth-access.js';
import type { AccessFactor } from '../src/auth-access.js';

// Public practice strings only. All challenge, session, and code-use state belongs to one mounted fixture.
export const demo = { username: 'demo-user', password: 'practice-only', authenticator: '012345', recovery: 'DEMO-ONCE-07' } as const;
export async function reply(signal: AbortSignal) {
  await new Promise<void>(resolve => setTimeout(resolve, 80));
  signal.throwIfAborted();
}
export function PracticeDetails({ signIn = false }: { signIn?: boolean }) {
  return <aside aria-label="Practice details" className="story-caption">In-memory practice only. {signIn && <>Username: <code>{demo.username}</code>. </>}
    Password: <code>{demo.password}</code>. Authenticator: <code>{demo.authenticator}</code>. One-use recovery code: <code>{demo.recovery}</code>.</aside>;
}
export function acceptFactor(factor: AccessFactor, recovery: { current: boolean }) {
  if (factor.method === 'authenticator' && factor.code === demo.authenticator) return;
  if (factor.method === 'recovery' && recovery.current && factor.code === demo.recovery) { recovery.current = false; return; }
  throw new Error('Rejected practice factor');
}

export function SignInExample({ onVerified }: { onVerified?: () => void }) {
  const [signedIn, setSignedIn] = useState(false);
  const challenge = useRef(false);
  const recovery = useRef(true);
  return <div className="story-stack">
    {signedIn ? <section className="ds-card ds-access-card" aria-label="Practice portfolio">
      <h2 className="ds-access-title">Practice portfolio</h2><p role="status">Session verified. Cash balance: $1,042.08.</p>
      <div className="ds-access-actions"><Button onClick={() => setSignedIn(false)}>End demo session</Button></div>
    </section> : <SignIn onPassword={async ({ username, password }, signal) => {
      await reply(signal);
      if (username !== demo.username || password !== demo.password) throw new Error('Rejected practice sign-in');
      challenge.current = true;
    }} onFactor={async (factor, signal) => {
      await reply(signal);
      if (!challenge.current) throw new Error('No practice challenge');
      acceptFactor(factor, recovery); challenge.current = false;
    }} onVerified={() => { setSignedIn(true); onVerified?.(); }} onCancel={async signal => { challenge.current = false; await reply(signal); }} />}
    <PracticeDetails signIn />
  </div>;
}
