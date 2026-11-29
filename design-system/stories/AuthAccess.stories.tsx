import { useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { exercisePreview } from './exercise-preview.js';
import { Button } from '../src/actions.js';
import { AuthUnavailable, Reauthenticate, SignIn } from '../src/auth-access.js';
import { acceptFactor, demo, PracticeDetails, reply, SignInExample } from './auth-access-fixture.js';
import { Checkbox } from '../src/fields.js';

const meta = { title: 'Identity/Access gates', component: SignIn } satisfies Meta<typeof SignIn>;
export default meta;
type Story = StoryObj;

export const SignInFlow: Story = {
  render: () => <SignInExample />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const passwordStep = async () => {
      await userEvent.type(canvas.getByRole('textbox', { name: 'Username' }), demo.username);
      await userEvent.type(canvas.getByLabelText(/^Password/), demo.password);
      await userEvent.click(canvas.getByRole('button', { name: 'Continue' }));
      return canvas.findByRole('textbox', { name: 'Six-digit authenticator code' });
    };
    await userEvent.type(canvas.getByRole('textbox', { name: 'Username' }), demo.username);
    await userEvent.type(canvas.getByLabelText(/^Password/), 'incorrect-practice-value');
    await userEvent.click(canvas.getByRole('button', { name: 'Continue' }));
    await expect(await canvas.findByRole('alert')).toHaveTextContent('Could not continue sign-in');
    await expect(canvas.getByLabelText(/^Password/)).toHaveValue('');
    await userEvent.type(canvas.getByLabelText(/^Password/), demo.password);
    await userEvent.keyboard('{Enter}');
    const first = await canvas.findByRole('textbox', { name: 'Six-digit authenticator code' });
    await expect(first).toHaveFocus();
    await expect(canvas.queryByRole('region', { name: 'Practice portfolio' })).not.toBeInTheDocument();
    await userEvent.type(first, '111111');
    await userEvent.click(canvas.getByRole('button', { name: 'Verify and sign in' }));
    await expect(await canvas.findByRole('alert')).toHaveTextContent('Could not verify this code');
    await userEvent.click(canvas.getByRole('button', { name: 'Cancel' }));
    await expect(await canvas.findByRole('textbox', { name: 'Username' })).toHaveFocus();
    const second = await passwordStep();
    await userEvent.click(second);
    await userEvent.paste(demo.authenticator);
    await expect(second).toHaveValue('012345');
    await userEvent.keyboard('{Enter}');
    await expect(await canvas.findByRole('region', { name: 'Practice portfolio' })).toHaveTextContent('$1,042.08');
    await userEvent.click(canvas.getByRole('button', { name: 'End demo session' }));
    await passwordStep();
    await userEvent.click(canvas.getByRole('button', { name: 'Use a recovery code' }));
    const backup = canvas.getByRole('textbox', { name: 'Unused recovery code' });
    await expect(backup).toHaveFocus();
    await userEvent.paste(demo.recovery);
    await userEvent.click(canvas.getByRole('button', { name: 'Verify and sign in' }));
    await expect(await canvas.findByRole('region', { name: 'Practice portfolio' })).toBeInTheDocument();
  }),
};

const scope = 'Review recovery settings';
function ScopedExample() {
  const [open, setOpen] = useState(false);
  const [verifiedScope, setVerifiedScope] = useState('');
  const [viewing, setViewing] = useState(false);
  const recovery = useRef(true);
  return <div className="story-stack">
    <section className="ds-card ds-access-card" aria-label="Account protection"><h2 className="ds-access-title">Account protection</h2>
      <p className="ds-access-description">Recovery settings require fresh verification in your existing session.</p>
      <p role="status">{viewing ? 'Recovery settings open. No codes have been changed.' : verifiedScope === scope ? 'Scope verified. Recovery settings are still closed.' : 'Recovery settings locked.'}</p>
      <div className="ds-access-actions"><Reauthenticate open={open} onOpenChange={setOpen} scope={scope}
        trigger={<Button variant="outline" tone="secondary">Verify for recovery settings</Button>}
        onVerify={async (input, signal) => {
          await reply(signal);
          if (input.scope !== scope || input.password !== demo.password) throw new Error('Rejected practice verification');
          acceptFactor(input, recovery);
        }} onVerified={setVerifiedScope} />
        <Button disabled={verifiedScope !== scope || viewing} onClick={() => setViewing(true)}>Open recovery settings</Button></div>
    </section><PracticeDetails />
  </div>;
}
export const ScopedVerification: Story = {
  render: () => <ScopedExample />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const trigger = canvas.getByRole('button', { name: 'Verify for recovery settings' });
    const settings = canvas.getByRole('button', { name: 'Open recovery settings' });
    await userEvent.click(trigger);
    let dialog = within(await canvas.findByRole('dialog', { name: 'Verify your identity' }));
    await expect(dialog.getByLabelText(/^Current password/)).toHaveFocus();
    await userEvent.type(dialog.getByLabelText(/^Current password/), 'discard-this');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(trigger).toHaveFocus());
    await expect(settings).toBeDisabled();
    await userEvent.keyboard('{Enter}');
    dialog = within(await canvas.findByRole('dialog', { name: 'Verify your identity' }));
    const password = dialog.getByLabelText(/^Current password/);
    await expect(password).toHaveValue('');
    await userEvent.type(password, demo.password);
    await userEvent.type(dialog.getByRole('textbox', { name: 'Six-digit authenticator code' }), '111111');
    await userEvent.click(dialog.getByRole('button', { name: 'Verify identity' }));
    await expect(await dialog.findByRole('alert')).toHaveTextContent('Could not verify your identity');
    await userEvent.type(password, demo.password);
    await userEvent.type(dialog.getByRole('textbox', { name: 'Six-digit authenticator code' }), demo.authenticator);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(trigger).toHaveFocus());
    await expect(canvas.getByRole('status')).toHaveTextContent('Recovery settings are still closed.');
    await userEvent.click(settings);
    await expect(canvas.getByRole('status')).toHaveTextContent('Recovery settings open.');
  }),
};

function UnavailableExample() {
  const [session, setSession] = useState<'unverified' | 'verified' | 'signed-out'>('unverified');
  const [online, setOnline] = useState(false);
  const [deliver, setDeliver] = useState<(() => void) | null>(null);
  return <div className="story-stack">
    {session === 'unverified' ? <AuthUnavailable onRetry={async signal => {
      if (!online) { await reply(signal); throw new Error('Practice service offline'); }
      // Model a non-abortable in-flight verification response. It must not reopen a signed-out session.
      await new Promise<void>(resolve => setDeliver(() => resolve));
    }} onSignOut={reply} onVerified={() => setSession('verified')} onSignedOut={() => setSession('signed-out')} />
      : session === 'verified' ? <section className="ds-card ds-access-card" aria-label="Practice portfolio">
        <h2 className="ds-access-title">Practice portfolio</h2><p role="status">Session verified. Cash balance: $1,042.08.</p>
        <div className="ds-access-actions"><Button variant="outline" tone="secondary" onClick={() => setSession('unverified')}>Require another session check</Button></div>
      </section> : <section className="ds-card ds-access-card" aria-label="Signed out"><h2 className="ds-access-title">Signed out</h2><p role="status">No portfolio is mounted.</p></section>}
    <aside className="ds-card ds-access-card" aria-label="Practice service"><h3 className="ds-heading">Practice service</h3>
      <p className="ds-access-note">Switch the in-memory service online and deliver its reply to verify the session. Signing out does not require a verification reply.</p>
      <Checkbox label="Verification service online" checked={online} onChange={event => setOnline(event.currentTarget.checked)} />
      <div className="ds-access-actions"><Button disabled={!deliver} variant="outline" tone="secondary" onClick={() => { deliver?.(); setDeliver(null); }}>Deliver verification reply</Button></div>
    </aside>
  </div>;
}
export const UnverifiedSession: Story = {
  render: () => <UnavailableExample />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const portfolio = () => canvas.queryByRole('region', { name: 'Practice portfolio' });
    await expect(portfolio()).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Retry session' }));
    await expect(await canvas.findByRole('alert')).toHaveTextContent('Session still unverified.');
    await expect(portfolio()).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Verification service online' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Retry session' }));
    await expect(canvas.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    await expect(portfolio()).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Deliver verification reply' }));
    await expect(await canvas.findByRole('region', { name: 'Practice portfolio' })).toHaveTextContent('$1,042.08');
    await userEvent.click(canvas.getByRole('button', { name: 'Require another session check' }));
    await expect(portfolio()).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Retry session' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Sign out' }));
    await expect(await canvas.findByRole('heading', { name: 'Signed out' })).toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Deliver verification reply' }));
    await expect(canvas.getByRole('heading', { name: 'Signed out' })).toBeInTheDocument();
    await expect(portfolio()).not.toBeInTheDocument();
  }),
};
