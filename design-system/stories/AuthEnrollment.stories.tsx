import { useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { exercisePreview } from './exercise-preview.js';
import { Button } from '../src/actions.js';
import { AuthenticatorSetup, OneTimeSecret, RecoveryCodes } from '../src/auth-enrollment.js';
import { denySpecimenCopy, EnrollmentProvider, EnrollmentWorkspace, specimenCodes } from './enrollment-workspace.js';

const meta = {
  title: 'Identity/Authenticator and secrets', component: AuthenticatorSetup,
  parameters: { docs: { description: { component: 'Enrollment, one-time tokens, and recovery kits use openly invalid specimen material. The hosts run only in memory. No accounts, verification service, QR service, or system clipboard are used by these stories.' } } },
} satisfies Meta<typeof AuthenticatorSetup>;
export default meta;
type Story = StoryObj;

function EnrollmentRoutes() {
  const [open, setOpen] = useState(true);
  return <EnrollmentProvider><div className="story-stack">
    <div className="story-row"><Button variant="plain" onClick={() => setOpen(!open)}>{open ? 'Leave authenticator' : 'Return to authenticator'}</Button></div>
    {open && <EnrollmentWorkspace />}
  </div></EnrollmentProvider>;
}

export const Enrollment: Story = {
  render: () => <EnrollmentRoutes />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const code = canvas.getByRole('textbox', { name: 'Six-digit authenticator code' });
    await userEvent.type(code, '123{Enter}');
    await expect(canvas.getByRole('alert')).toHaveTextContent('exactly six digits');
    await userEvent.clear(code);
    await userEvent.type(code, '111111{Enter}');
    await expect(await canvas.findByRole('alert')).toHaveTextContent('Code not accepted');
    await expect(code).toHaveFocus();
    await userEvent.paste('012345');
    await expect(code).toHaveValue('012345');
    await userEvent.keyboard('{Enter}');
    await expect(await canvas.findByRole('region', { name: 'Recovery kit issued' })).toHaveFocus();
    await expect(canvas.queryByLabelText('Manual setup key')).not.toBeInTheDocument();
    await expect(canvas.getByText(/DEMO-RECOVERY-01/)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Leave authenticator' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Return to authenticator' }));
    await expect(canvas.getByText('Secret hidden. It cannot be shown again here.')).toBeVisible();
    await expect(canvas.queryByText(/DEMO-RECOVERY/)).not.toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await userEvent.click(canvas.getByLabelText('Saved safely'));
    await userEvent.click(canvas.getByRole('button', { name: 'Continue' }));
    await expect(await canvas.findByRole('heading', { name: 'Specimen enrollment complete' })).toBeVisible();
    await expect(canvas.queryByText(/DEMO-RECOVERY/)).not.toBeInTheDocument();
  }),
};

const token = 'dbx_demo_not_a_real_token';
function TokenDesk() {
  const [secret, setSecret] = useState<string | null>(token);
  const [clipboard, setClipboard] = useState<string | null>(null);
  const denied = useRef(false);
  return <div className="story-stack">
    <p className="ds-muted">Synthetic example · never valid. The first copy is denied. Retrying writes only to an in-memory specimen clipboard.</p>
    <OneTimeSecret secret={secret} copy={async value => {
      if (!denied.current) { denied.current = true; return denySpecimenCopy(); }
      setClipboard(value);
    }} onHide={() => { setSecret(null); setClipboard(null); }} />
    <p className="ds-muted">{clipboard === null ? 'Specimen clipboard empty.' : 'One item in the specimen clipboard.'}</p>
  </div>;
}

export const OneTimeToken: Story = {
  render: () => <TokenDesk />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const copy = canvas.getByRole('button', { name: 'Copy' });
    await userEvent.click(copy);
    await userEvent.click(await canvas.findByRole('button', { name: 'Select text to copy' }));
    const manual = canvas.getByRole('textbox', { name: 'Text to copy' }) as HTMLTextAreaElement;
    await expect(manual).toHaveFocus();
    await expect(manual.selectionStart).toBe(0);
    await expect(manual.selectionEnd).toBe(token.length);
    await userEvent.click(copy);
    await expect(await canvas.findByText('One item in the specimen clipboard.')).toBeVisible();
    await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('Copied'));
    await userEvent.click(canvas.getByRole('button', { name: 'Hide' }));
    await expect(canvas.getByText('Secret hidden. It cannot be shown again here.')).toHaveFocus();
    await expect(canvas.queryByText(token)).not.toBeInTheDocument();
    await expect(canvas.queryByDisplayValue(token)).not.toBeInTheDocument();
    await expect(within(canvas.getByRole('region', { name: 'Personal API token' })).queryByRole('button')).not.toBeInTheDocument();
    await expect(canvas.getByText('Specimen clipboard empty.')).toBeVisible();
  }),
};

function KitDesk({ beforeContinue }: { beforeContinue?: () => Promise<void> }) {
  const [codes, setCodes] = useState<readonly string[]>(specimenCodes);
  const [received, setReceived] = useState(false);
  return <div className="story-stack">
    <p className="ds-muted">Synthetic recovery kit · never valid. Download creates a local text file only when requested.</p>
    <RecoveryCodes codes={codes} copy={denySpecimenCopy} onDiscard={() => setCodes([])} onContinue={async () => {
      await beforeContinue?.();
      setReceived(true);
    }} />
    {received && <p>Specimen host received the acknowledgement.</p>}
  </div>;
}

export const RecoveryKit: Story = {
  render: () => <KitDesk />,
  play: async ({ mount, userEvent }) => {
    let interrupt!: (error: Error) => void;
    const first = new Promise<void>((_, reject) => { interrupt = reject; });
    let attempts = 0;
    const canvas = await mount(<KitDesk beforeContinue={async () => { if (++attempts === 1) await first; }} />);
    const next = canvas.getByRole('button', { name: 'Continue' });
    const saved = canvas.getByRole('checkbox', { name: 'Saved safely' });
    await expect(next).toBeDisabled();
    await expect(canvas.getByRole('button', { name: 'Download codes' })).toBeEnabled();
    await userEvent.click(canvas.getByRole('button', { name: 'Copy' }));
    await userEvent.click(await canvas.findByRole('button', { name: 'Select text to copy' }));
    await expect(canvas.getByRole('textbox', { name: 'Text to copy' })).toHaveValue(specimenCodes.join('\n'));
    await userEvent.click(canvas.getByRole('button', { name: 'Hide' }));
    await expect(canvas.getByText('Secret hidden. It cannot be shown again here.')).toHaveFocus();
    await expect(canvas.queryByRole('button', { name: 'Download codes' })).not.toBeInTheDocument();
    await expect(canvas.queryByText(/DEMO-RECOVERY/)).not.toBeInTheDocument();
    await expect(canvas.queryByRole('textbox')).not.toBeInTheDocument();
    await expect(next).toBeDisabled();
    saved.focus();
    await userEvent.keyboard('[Space]');
    await userEvent.click(next);
    await expect(next).toHaveAttribute('aria-busy', 'true');
    await expect(saved).toBeDisabled();
    interrupt(new Error('Specimen acknowledgement interrupted'));
    await expect(await canvas.findByRole('alert')).toHaveTextContent('Could not continue');
    await waitFor(() => expect(next).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    await expect(await canvas.findByText('Recovery code acknowledgement complete.')).toHaveFocus();
    await expect(canvas.getByText('Specimen host received the acknowledgement.')).toBeVisible();
    await expect(attempts).toBe(2);
    await mount(<KitDesk />);
  },
};
