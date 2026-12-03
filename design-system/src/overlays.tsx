import { useRef } from 'react';
import type { ReactElement, ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { XIcon } from '@phosphor-icons/react';
import { Button, IconButton } from './actions.js';
import { ScrollArea, useDesignPortal } from './foundations.js';

export type OverlayProps = {
  title: string;
  description: string;
  trigger?: ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
  footer?: ReactNode;
  dismissible?: boolean;
  initialFocus?: () => HTMLElement | null;
  returnFocus?: () => HTMLElement | null;
  role?: 'dialog' | 'alertdialog';
};

/** Pin the chrome only while the body can display four lines (or all of a shorter body). */
function fitReadingArea(panel: HTMLDivElement | null) {
  const body = panel?.querySelector<HTMLElement>(':scope > .ds-overlay-body');
  if (!panel || !body || typeof ResizeObserver === 'undefined') return;
  const measure = () => {
    const chrome = panel.scrollHeight - body.offsetHeight;
    const line = parseFloat(getComputedStyle(body).lineHeight);
    panel.toggleAttribute('data-pin-actions', panel.clientHeight - chrome + 1 >= Math.min(body.scrollHeight, 4 * line));
  };
  measure();
  const observer = new ResizeObserver(measure);
  for (const part of [panel, ...panel.children]) observer.observe(part);
  return () => observer.disconnect();
}

/** One interaction model: bottom sheet at touch widths, centered dialog on wide screens. */
export function Overlay({ title, description, trigger, open, onOpenChange, children, footer, dismissible = true, initialFocus, returnFocus, role = 'dialog' }: OverlayProps) {
  const portal = useDesignPortal();
  const previous = useRef<HTMLElement | null>(null);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>}
      {portal !== null && <Dialog.Portal container={portal}>
        <Dialog.Overlay className="ds-overlay-backdrop" />
        <Dialog.Content ref={fitReadingArea} className="ds-overlay-panel" role={role}
          onEscapeKeyDown={(event) => { if (!dismissible) event.preventDefault(); }}
          onInteractOutside={(event) => { if (!dismissible) event.preventDefault(); }}
          onOpenAutoFocus={(event) => {
            const active = (event.target as HTMLElement).ownerDocument.activeElement;
            previous.current = active instanceof HTMLElement ? active : null;
            const element = initialFocus?.();
            if (element?.isConnected && !element.matches(':disabled')) { event.preventDefault(); element.focus(); }
          }}
          onCloseAutoFocus={(event) => {
            const destination = returnFocus?.() ?? (!trigger ? previous.current : null);
            if (destination?.isConnected && !destination.matches(':disabled')) {
              event.preventDefault(); destination.focus({ preventScroll: true });
            }
          }}>
          <header className="ds-overlay-header">
            <div>
              <Dialog.Title className="ds-overlay-title" tabIndex={-1}>{title}</Dialog.Title>
              <Dialog.Description className="ds-overlay-description">{description}</Dialog.Description>
            </div>
            {dismissible && <Dialog.Close asChild><IconButton label="Close" icon={<XIcon size={20} />} /></Dialog.Close>}
          </header>
          {children && <ScrollArea className="ds-overlay-body" label={`${title} content`}>{children}</ScrollArea>}
          {footer && <footer className="ds-overlay-footer">{footer}</footer>}
        </Dialog.Content>
      </Dialog.Portal>}
    </Dialog.Root>
  );
}

export function Confirmation({ actionLabel, destructive = false, busy = false, onConfirm, ...props }:
  Omit<OverlayProps, 'footer' | 'dismissible' | 'initialFocus'> & {
    actionLabel: string; destructive?: boolean; busy?: boolean; onConfirm: () => void;
  }) {
  const cancel = useRef<HTMLButtonElement>(null);
  function initialFocus() {
    const button = cancel.current;
    const panel = button?.closest<HTMLElement>('.ds-overlay-panel');
    if (button && panel && panel.scrollHeight > panel.clientHeight + 1 &&
      button.getBoundingClientRect().bottom > panel.getBoundingClientRect().bottom) {
      // Scrolling straight to Cancel would skip the consequence of this decision.
      return panel.querySelector<HTMLElement>('.ds-overlay-title');
    }
    return button;
  }
  return (
    <Overlay {...props} role={destructive ? 'alertdialog' : 'dialog'} dismissible={!busy} initialFocus={initialFocus}
      footer={<>
        <Dialog.Close asChild><Button ref={cancel} variant="outline" tone="secondary" disabled={busy}>Cancel</Button></Dialog.Close>
        <Button tone={destructive ? 'destructive' : 'primary'} busy={busy} onClick={onConfirm}>{actionLabel}</Button>
      </>} />
  );
}
