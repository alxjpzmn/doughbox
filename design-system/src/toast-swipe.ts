import { useRef } from 'react';
import type { PointerEvent } from 'react';

export const PHONE_TOAST_QUERY = '(max-width: 600px)';

type Press = { id: number; x: number; y: number; time: number; axis?: 'x' | 'y' };
type Touch = PointerEvent<HTMLLIElement>;

/** The bottom stack can be flicked down or right. Wide viewports retain Radix's right swipe. */
export function useToastSwipe(dismiss: () => void) {
  const press = useRef<Press | null>(null);
  function cancel(event: Touch) {
    if (press.current?.id !== event.pointerId) return;
    press.current = null;
    const item = event.currentTarget;
    delete item.dataset.dragging;
    item.style.removeProperty('--toast-drag-x');
    item.style.removeProperty('--toast-drag-y');
  }
  return {
    onPointerDown(event: Touch) {
      const item = event.currentTarget;
      if (!event.isPrimary || event.button !== 0 || !item.ownerDocument.defaultView?.matchMedia(PHONE_TOAST_QUERY).matches) return;
      // Prevent Radix's horizontal recognizer from claiming the same press.
      event.preventDefault();
      press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp };
      item.setPointerCapture(event.pointerId);
      item.focus({ preventScroll: true });
    },
    onPointerMove(event: Touch) {
      const start = press.current;
      if (!start || start.id !== event.pointerId) return;
      const x = event.clientX - start.x, y = event.clientY - start.y;
      if (!start.axis) {
        if (Math.max(Math.abs(x), Math.abs(y)) < 6) return;
        start.axis = Math.abs(x) > Math.abs(y) ? 'x' : 'y';
        if (start.axis === 'y' && event.currentTarget.closest('[data-scrollable]')) { cancel(event); return; }
      }
      const distance = start.axis === 'x' ? x : y;
      const item = event.currentTarget;
      item.dataset.dragging = '';
      item.style.setProperty(`--toast-drag-${start.axis}`, `${distance < 0 ? distance * .15 : distance}px`);
    },
    onPointerUp(event: Touch) {
      const start = press.current;
      if (!start || start.id !== event.pointerId) return;
      const distance = start.axis === 'x' ? event.clientX - start.x : event.clientY - start.y;
      const speed = distance / Math.max(1, event.timeStamp - start.time);
      if (!start.axis || distance < 6 || (distance < 45 && speed <= .11)) { cancel(event); return; }
      press.current = null;
      const item = event.currentTarget;
      delete item.dataset.dragging;
      item.dataset.exit = start.axis === 'x' ? 'right' : 'down';
      if (item.contains(item.ownerDocument.activeElement)) item.closest('ol')?.focus({ preventScroll: true });
      dismiss();
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
  };
}
