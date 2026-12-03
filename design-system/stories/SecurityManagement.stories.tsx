import { useId, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { exercisePreview } from './exercise-preview.js';
import { Button } from '../src/actions.js';
import { Heading } from '../src/foundations.js';
import { ManagementRow } from '../src/security-management.js';
import { AdministrationWorkspace, SecurityWorkspace, SecurityWorkspaceProvider } from './security-workspace.js';

const meta = {
  title: 'Security/Access management',
  parameters: { docs: { description: { component: 'Named management rows for browser sessions and administrator-only access records. The presenter reviews a specific target; the host authorizes and commits each operation. All examples run locally.' } } },
} satisfies Meta;
export default meta;
type Story = StoryObj;

const devices = [
  { name: 'Current session', meta: 'Firefox · macOS', lastActive: 'Active now', created: '14 Nov, 10:40 UTC' },
  { name: 'NorthCampusAccessibilityTestingWorkstation', meta: 'Firefox Extended Support Release · Linux workstation', lastActive: '15 Nov, 09:12 UTC', created: '08 Nov, 13:20 UTC' },
];
function ManagementExamples() {
  const prefix = useId();
  const [expanded, setExpanded] = useState<string | null>(null);
  return <section className="ds-security-panel"><header><Heading>Device activity</Heading>
    <p>Inspect when a device session started without changing its access.</p></header>
    <ul className="ds-management-list" role="list" aria-label="Example device rows">{devices.map((item, index) => {
      const open = expanded === item.name;
      const detailId = `${prefix}-${index}`;
      return <ManagementRow key={item.name} name={item.name} meta={item.meta}
        detail={<>{item.lastActive}<div id={detailId} hidden={!open}>Created {item.created}</div></>}
        actions={<Button variant="outline" tone="secondary" aria-label={`${open ? 'Hide' : 'Show'} activity for ${item.name}`}
          aria-controls={detailId} aria-expanded={open} onClick={() => setExpanded(open ? null : item.name)}>{open ? 'Hide activity' : 'Show activity'}</Button>} />;
    })}</ul>
  </section>;
}

export const ManagementRows: Story = {
  render: () => <div className="story-stack"><ManagementExamples /></div>,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const long = within(canvas.getByRole('listitem', { name: devices[1].name }));
    const action = long.getByRole('button', { name: `Show activity for ${devices[1].name}` });
    action.focus();
    await userEvent.keyboard('{Enter}');
    await expect(long.getByText(`Created ${devices[1].created}`)).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Show activity for Current session' })).toHaveAttribute('aria-expanded', 'false');
    await userEvent.keyboard(' ');
    await expect(action).toHaveAttribute('aria-expanded', 'false');
  }),
};

export const DeviceSessions: Story = {
  render: () => <div className="story-stack"><SecurityWorkspace /></div>,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const current = canvas.getByRole('button', { name: 'Manage session: Current session' });
    current.focus();
    await userEvent.keyboard('{Enter}');
    const first = within(await canvas.findByRole('alertdialog', { name: 'Revoke Current session?' }));
    await expect(first.getByText(/signs you out of this browser immediately/)).toBeVisible();
    await expect(first.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(current).toHaveFocus());
    await expect(canvas.getAllByRole('listitem')).toHaveLength(2);
    await userEvent.click(canvas.getByRole('button', { name: 'Manage session: Mobile browser' }));
    const other = within(await canvas.findByRole('alertdialog', { name: 'Revoke Mobile browser?' }));
    await expect(other.getByText('Safari · iOS')).toBeVisible();
    await userEvent.click(other.getByRole('button', { name: 'Revoke session' }));
    await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('Revoked session: Mobile browser.'));
    await expect(canvas.queryByRole('listitem', { name: 'Mobile browser' })).not.toBeInTheDocument();
    await expect(current).toBeEnabled();
    await waitFor(() => expect(canvas.getByRole('region', { name: 'Your browser sessions' })).toHaveFocus());
  }),
};

function AccessPreview() {
  const [member, setMember] = useState(false);
  return <div className="story-stack"><div className="story-row"><span>Story preview</span>
    <Button variant="outline" tone="secondary" onClick={() => setMember(!member)}>{member ? 'Preview administrator view' : 'Preview member view'}</Button>
  </div><SecurityWorkspaceProvider administrator={!member}><AdministrationWorkspace /></SecurityWorkspaceProvider></div>;
}

export const AdministratorAccess: Story = {
  render: () => <AccessPreview />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Preview member view' }));
    await expect(canvas.getByText('Administrator access required')).toBeVisible();
    await expect(canvas.queryByText('demo-member')).not.toBeInTheDocument();
    await expect(canvas.queryByText(/demo-colleague/)).not.toBeInTheDocument();
    await expect(canvas.queryByRole('button', { name: 'Create invitation' })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Preview administrator view' }));
    const manage = canvas.getByRole('button', { name: 'Manage user: demo-member' });
    await userEvent.click(manage);
    const account = within(await canvas.findByRole('alertdialog', { name: 'Disable demo-member?' }));
    await userEvent.click(account.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(manage).toHaveFocus());
    await expect(within(canvas.getByRole('listitem', { name: 'demo-member' })).getByText('Member · active')).toBeVisible();
    await userEvent.click(manage);
    await userEvent.click(within(await canvas.findByRole('alertdialog', { name: 'Disable demo-member?' })).getByRole('button', { name: 'Disable account' }));
    await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('Disabled demo-member.'));
    await expect(within(canvas.getByRole('listitem', { name: 'demo-member' })).getByText('Member · disabled')).toBeVisible();
    await expect(within(canvas.getByRole('listitem', { name: 'demo-administrator' })).getByText('Administrator · active · you')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Create invitation' }));
    const create = within(await canvas.findByRole('dialog', { name: 'Create member invitation' }));
    const label = create.getByRole('textbox', { name: 'Recipient label' });
    await userEvent.type(label, 'demo-colleague');
    await userEvent.click(create.getByRole('button', { name: 'Create invitation' }));
    await expect(await create.findByRole('alert')).toHaveTextContent('Check for an existing invitation');
    await expect(label).toHaveValue('demo-colleague');
    await userEvent.clear(label);
    await userEvent.type(label, 'demo-reviewer');
    await userEvent.click(create.getByRole('button', { name: 'Create invitation' }));
    await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('Created invitation for demo-reviewer.'));
    await userEvent.click(canvas.getByRole('button', { name: 'Manage invitation for demo-reviewer' }));
    const revoke = within(await canvas.findByRole('alertdialog', { name: 'Revoke invitation for demo-reviewer?' }));
    await userEvent.click(revoke.getByRole('button', { name: 'Revoke invitation' }));
    await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('Revoked invitation for demo-reviewer.'));
    await expect(canvas.queryByRole('listitem', { name: 'Member invitation for demo-reviewer' })).not.toBeInTheDocument();
    await expect(canvas.getByRole('listitem', { name: 'Member invitation for demo-colleague' })).toBeVisible();
  }),
};
