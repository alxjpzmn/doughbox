import { useState } from 'react';
import type { ReactNode, Ref } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { DotsThreeIcon } from '@phosphor-icons/react';
import { IconButton } from './actions.js';
import { useDesignPortal } from './foundations.js';
import { usePortalBoundary } from './portal-boundary.js';

export type ActionMenuCommand = {
  id: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  destructive?: boolean;
  onAction: () => void;
};

export type ActionMenuProps = {
  /** Names the icon trigger and appears as the menu heading. */
  label: string;
  commands: readonly ActionMenuCommand[];
  ref?: Ref<HTMLButtonElement>;
  /** Override Radix's trigger focus return only when handing focus to another surface. */
  onCloseAutoFocus?: (event: Event) => void;
};

export function ActionMenu({ label, commands, ref, onCloseAutoFocus }: ActionMenuProps) {
  const portal = useDesignPortal();
  const boundary = usePortalBoundary();
  const [open, setOpen] = useState(false);
  return <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
    <DropdownMenu.Trigger asChild disabled={!commands.length}
      // Open after a completed press, not on touch-down: a scroll is not an activation.
      onPointerDown={event => event.preventDefault()} onClick={() => setOpen(value => !value)}>
      <IconButton ref={ref} label={label} icon={<DotsThreeIcon size={24} weight="bold" />} />
    </DropdownMenu.Trigger>
    {portal !== null && <DropdownMenu.Portal container={portal}>
      <DropdownMenu.Content className="ds-action-menu" align="end" sideOffset={6} loop
        collisionBoundary={boundary} collisionPadding={8} onCloseAutoFocus={onCloseAutoFocus}>
        <DropdownMenu.Label className="ds-action-menu-title">{label}</DropdownMenu.Label>
        {commands.map((command) => <DropdownMenu.Item key={command.id} textValue={command.label}
          className="ds-action-menu-item" data-destructive={command.destructive || undefined} disabled={command.disabled}
          onSelect={() => { if (open) command.onAction(); }}>
          {command.icon && <span aria-hidden="true">{command.icon}</span>}
          <span>{command.label}</span>
        </DropdownMenu.Item>)}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>}
  </DropdownMenu.Root>;
}
