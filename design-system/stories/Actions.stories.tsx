import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn } from 'storybook/test';
import { DotsThreeIcon, PlusIcon } from '@phosphor-icons/react';
import { Button, CopyAction, IconButton } from '../src/index.js';

const meta = {
  title: 'Actions/Button',
  component: Button,
  args: { children: 'Add transaction', size: 'default', onClick: fn() },
  argTypes: { size: { options: ['sm', 'default', 'lg'], control: { type: 'inline-radio', labels: { sm: 'Small', default: 'Default', lg: 'Large' } } } },
} satisfies Meta<typeof Button>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas, userEvent, args }) => {
    const button = canvas.getByRole('button');
    if (args.disabled || args.busy) {
      await expect(button).toBeDisabled();
      return;
    }
    await userEvent.click(button);
    await expect(args.onClick).toHaveBeenCalled();
  },
};
export const Sizes: Story = {
  render: () => <div className="story-row">{([['sm', 'Small'], ['default', 'Default'], ['lg', 'Large']] as const).map(([size, label]) =>
    <div className="story-size-example" key={size}><span className="story-caption">{label}</span>
      <Button size={size === 'default' ? undefined : size}>Add transaction</Button></div>)}</div>,
};
export const Variants: Story = {
  render: () => <div className="story-stack">
    {(['primary', 'secondary', 'success', 'destructive'] as const).map((tone) => <div className="story-row" key={tone}>
      {(['solid', 'outline', 'plain'] as const).map((variant) => <Button key={variant} tone={tone} variant={variant}>{tone} {variant}</Button>)}
    </div>)}
  </div>,
};
export const DisabledAndBusy: Story = {
  render: () => <div className="story-row">
    <Button disabled>Unavailable</Button>
    <Button variant="outline" disabled>Add transaction</Button>
    <Button variant="outline" tone="destructive" disabled>Delete transaction</Button>
    <Button busy>Saving</Button>
  </div>,
};
export const IconActions: Story = {
  render: () => <div className="story-row">
    <IconButton label="More actions" icon={<DotsThreeIcon size={24} />} />
    <IconButton label="Add transaction" kind="floating" icon={<PlusIcon size={24} />} />
    <IconButton label="Unavailable" disabled icon={<PlusIcon size={24} />} />
    <IconButton label="Adding is unavailable" kind="floating" disabled icon={<PlusIcon size={24} />} />
  </div>,
};
export const Clipboard: Story = {
  render: () => <div className="story-stack">
    <p>Reference: <code>DEMO-003</code></p>
    <CopyAction label="Copy reference" value="DEMO-003" />
  </div>,
};
export const ClipboardRecovery: Story = {
  render: () => <div className="story-stack">
    <p>Clipboard access is denied in this example. The reference is still available to copy manually.</p>
    <CopyAction label="Copy manually instead" value="DEMO-003" copy={async () => { throw new Error('Demo permission denial'); }} />
  </div>,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Copy manually instead' }));
    await expect(await canvas.findByText(/Could not copy/)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Select text to copy' }));
    const fallback = canvas.getByRole('textbox', { name: 'Text to copy' }) as HTMLTextAreaElement;
    await expect(fallback).toHaveFocus();
    await expect(fallback.value.slice(fallback.selectionStart, fallback.selectionEnd)).toBe('DEMO-003');
  },
};
