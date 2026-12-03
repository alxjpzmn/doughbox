import { createContext, useCallback, useContext, useRef, useState } from 'react';
import type { ReactElement, ReactNode, Ref } from 'react';
import { createPortal } from 'react-dom';
import * as Notice from '@radix-ui/react-toast';
import * as Hint from '@radix-ui/react-tooltip';
import { CheckCircleIcon, XCircleIcon, XIcon } from '@phosphor-icons/react';
import { IconButton } from './actions.js';
import { useDesignPortal } from './foundations.js';
import { usePortalBoundary } from './portal-boundary.js';
import { PHONE_TOAST_QUERY, useToastSwipe } from './toast-swipe.js';

// Radix focuses its viewport when a focused toast closes, even when the list is now empty.
function trackToastViewport(list: HTMLOListElement | null) {
  if (!list) return;
  let origin: HTMLElement | null = null;
  const restoreIfEmpty = () => {
    if (list.childElementCount) return;
    if (list.ownerDocument.activeElement === list) {
      if (origin?.isConnected && !origin.matches(':disabled')) origin.focus({ preventScroll: true });
      if (list.ownerDocument.activeElement === list) list.blur();
    }
    origin = null;
  };
  const onFocus = ({ relatedTarget }: FocusEvent) => {
    if (!(relatedTarget instanceof HTMLElement) || !list.contains(relatedTarget)) {
      origin = relatedTarget instanceof HTMLElement ? relatedTarget : null;
    }
    restoreIfEmpty();
  };
  // Touch browsers can leave the viewport focused when the next tap lands on plain text.
  const onOutsidePress = ({ target }: PointerEvent) => {
    const active = list.ownerDocument.activeElement;
    if (active instanceof HTMLElement && list.contains(active) && target instanceof Node && !list.contains(target)
      && list.ownerDocument.defaultView?.matchMedia(PHONE_TOAST_QUERY).matches) active.blur();
  };
  let lastOverflow = 0;
  const measure = () => {
    const overflow = Math.max(0, list.scrollHeight - list.clientHeight);
    list.toggleAttribute('data-scrollable', overflow > 1);
    const active = list.ownerDocument.activeElement;
    // Keep the newest notice under the finger as the stack expands, unless the reader scrolled back.
    if (overflow > lastOverflow && list.scrollTop >= lastOverflow - 1
      && (active === list || list.lastElementChild?.contains(active))
      && list.ownerDocument.defaultView?.matchMedia(PHONE_TOAST_QUERY).matches) list.scrollTop = overflow;
    lastOverflow = overflow;
  };
  const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
  size?.observe(list);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.removedNodes) if (node instanceof Element) size?.unobserve(node);
      for (const node of record.addedNodes) if (node instanceof Element) size?.observe(node);
    }
    measure();
    restoreIfEmpty();
  });
  observer.observe(list, { childList: true });
  list.addEventListener('focusin', onFocus);
  list.ownerDocument.addEventListener('pointerdown', onOutsidePress, true);
  return () => {
    size?.disconnect();
    observer.disconnect();
    list.removeEventListener('focusin', onFocus);
    list.ownerDocument.removeEventListener('pointerdown', onOutsidePress, true);
  };
}

export type ToastTone = 'neutral' | 'success' | 'error';
type Delivery = { id: number; tone: ToastTone; message: string };
type Notify = (message: string, tone?: ToastTone) => void;
const DeliveryContext = createContext<Notify | null>(null);

/** Enqueue an independent notice in this provider, without a process-wide notification history. */
export function useNotify(): Notify {
  const notify = useContext(DeliveryContext);
  if (!notify) throw new Error('useNotify requires ToastProvider');
  return notify;
}

function DeliveredToast({ entry, remove }: { entry: Delivery; remove: (id: number) => void }) {
  const [open, setOpen] = useState(true);
  const closing = useRef(false);
  // Release the queue entry after Radix Presence has finished the exit (immediately with reduced motion).
  const released = useCallback((node: HTMLLIElement | null) => {
    if (!node && closing.current) remove(entry.id);
  }, [entry.id, remove]);
  return <Toast ref={released} tone={entry.tone} message={entry.message} open={open}
    onOpenChange={next => { closing.current = !next; setOpen(next); }} />;
}

/** One announcement viewport per application. F8 moves focus into its notifications. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const portal = useDesignPortal();
  const sequence = useRef(0);
  const [entries, setEntries] = useState<Delivery[]>([]);
  const notify = useCallback<Notify>((message, tone = 'neutral') => {
    const entry = { message, tone, id: ++sequence.current };
    setEntries(previous => [...previous, entry]);
  }, []);
  const remove = useCallback((id: number) => setEntries(previous => previous.filter(entry => entry.id !== id)), []);
  const viewport = <Notice.Viewport ref={trackToastViewport} className="ds-toast-viewport" label="Notifications ({hotkey})"
    onPointerEnter={event => event.currentTarget.toggleAttribute('data-hovered', event.pointerType === 'mouse' && matchMedia('(any-hover: hover)').matches)}
    onPointerLeave={event => event.currentTarget.removeAttribute('data-hovered')} />;
  return <Notice.Provider duration={6500} swipeDirection="right">
    <DeliveryContext.Provider value={notify}>{children}</DeliveryContext.Provider>
    {entries.map(entry => <DeliveredToast key={entry.id} entry={entry} remove={remove} />)}
    {portal ? createPortal(viewport, portal) : portal === undefined ? viewport : null}
  </Notice.Provider>;
}
// Radix sets touch-action inline. Delegate it to CSS so long phone stacks can scroll natively.
const toastTouchStyle = { touchAction: 'var(--toast-touch-action)' };

export function Toast({ message, tone = 'neutral', open, onOpenChange, ref }: {
  message: string; tone?: ToastTone; open: boolean; onOpenChange: (open: boolean) => void; ref?: Ref<HTMLLIElement>;
}) {
  const swipe = useToastSwipe(() => onOpenChange(false));
  const phone = typeof window !== 'undefined' && window.matchMedia(PHONE_TOAST_QUERY).matches;
  const duration = tone === 'error' ? Infinity : phone ? 4000 : undefined;
  return <Notice.Root ref={ref} {...swipe} style={toastTouchStyle} className="ds-toast" data-tone={tone} type={tone === 'error' ? 'foreground' : 'background'}
    duration={duration} open={open} onOpenChange={onOpenChange}>
    <div className="ds-toast-clip"><div className="ds-toast-content">
      {tone === 'success' && <CheckCircleIcon aria-hidden="true" size={20} weight="bold" />}
      {tone === 'error' && <XCircleIcon aria-hidden="true" size={20} weight="bold" />}
      <Notice.Description className="ds-toast-message">{message}</Notice.Description>
      <Notice.Close asChild><IconButton label="Dismiss notification" icon={<XIcon size={16} />}
        onPointerDown={event => event.stopPropagation()} /></Notice.Close>
    </div></div>
  </Notice.Root>;
}

/** A non-interactive description. The trigger must already have a name and a touch-accessible action. */
export function Tooltip({ content, children, side = 'top' }: {
  content: string; children: ReactElement; side?: 'top' | 'right' | 'bottom' | 'left';
}) {
  const portal = useDesignPortal();
  const boundary = usePortalBoundary();
  return <Hint.Root>
    <Hint.Trigger asChild title="">{children}</Hint.Trigger>
    {portal !== null && <Hint.Portal container={portal}>
      <Hint.Content className="ds-tooltip" side={side} sideOffset={6} collisionPadding={12} collisionBoundary={boundary} hideWhenDetached>
        {content}<Hint.Arrow className="ds-tooltip-arrow" width={10} height={5} />
      </Hint.Content>
    </Hint.Portal>}
  </Hint.Root>;
}
