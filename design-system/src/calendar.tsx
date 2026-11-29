import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { CalendarBlankIcon } from '@phosphor-icons/react';
import { DayPicker } from 'react-day-picker';
import type { DayPickerProps, Matcher } from 'react-day-picker';
import { Button, IconButton } from './actions.js';
import { classes, useDesignPortal } from './foundations.js';
import { usePortalBoundary } from './portal-boundary.js';

// Local calendar dates, never UTC timestamps. Noon also avoids midnight DST transitions.
export function calendarDate(value?: string) {
  const parts = /^(\d{4,})-(\d\d)-(\d\d)$/.exec(value ?? '');
  if (!parts) return undefined;
  const [year, month, day] = parts.slice(1).map(Number);
  const date = new Date(2000, 0, 1, 12);
  date.setFullYear(year, month - 1, day);
  return year > 0 && date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : undefined;
}
export function dateValue(day: Date) {
  return [String(day.getFullYear()).padStart(4, '0'), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-');
}

export function focusCalendarDay(event: Event, panel: HTMLElement | null) {
  const day = panel?.querySelector<HTMLButtonElement>('.rdp-day_button[tabindex="0"]:enabled');
  if (!day) return;
  event.preventDefault();
  day.focus({ preventScroll: true });
  // The popper receives its available height after autofocus. Reveal the focused
  // cell in the sized scrollport, not in the unpositioned month.
  requestAnimationFrame(() => {
    if (day === day.ownerDocument.activeElement) day.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}

/** WebKit can move focus on an arrow key without matching :focus-visible after a tap. */
export function CalendarBody({ className, children }: { className?: string; children: ReactNode }) {
  const [keyboard, setKeyboard] = useState(false);
  return <div className={classes('ds-calendar-body', className)} data-grid-keys={keyboard || undefined}
    onKeyDownCapture={() => setKeyboard(true)} onPointerDownCapture={() => setKeyboard(false)}>
    {children}
  </div>;
}

export function CalendarAction({ label, value, min, max, required, disabled, locale, onValueChange }: {
  label: string; value: string; min?: string; max?: string; required?: boolean; disabled?: boolean;
  locale?: DayPickerProps['locale']; onValueChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  const portal = useDesignPortal();
  const boundary = usePortalBoundary();
  const selectionId = useId();
  const selected = calendarDate(value), start = calendarDate(min), end = calendarDate(max);
  const anchor = selected ?? new Date();
  const month = start && anchor < start ? start : end && anchor > end ? end : anchor;
  const spokenDate = new Intl.DateTimeFormat(locale?.code ?? 'en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const bounds: Matcher[] = [];
  if (start) bounds.push({ before: start });
  if (end) bounds.push({ after: end });
  function commit(next: string) {
    if (disabled || trigger.current?.matches(':disabled')) return;
    if (value !== next) onValueChange(next);
    setOpen(false);
  }
  return <Popover.Root open={open && !disabled} onOpenChange={setOpen}>
    <Popover.Trigger asChild><IconButton ref={trigger} label={label} disabled={disabled} aria-describedby={selectionId}
      icon={<CalendarBlankIcon size={20} />} /></Popover.Trigger>
    <span id={selectionId} className="ds-sr-only">{value ? `Selected: ${value}` : 'No date selected'}</span>
    {portal !== null && <Popover.Portal container={portal}>
      <Popover.Content ref={content} aria-label={label} className="ds-calendar-panel" align="end" sideOffset={6}
        collisionBoundary={boundary} collisionPadding={{ top: 8, right: 4, bottom: 8, left: 4 }}
        onOpenAutoFocus={event => focusCalendarDay(event, content.current)}>
        <CalendarBody>
          <DayPicker mode="single" required selected={selected} defaultMonth={month} startMonth={start} endMonth={end}
            labels={{ labelDayButton: (day, state) => [spokenDate.format(day), state.today && 'today', state.selected && 'selected'].filter(Boolean).join(', ') }}
            disabled={bounds} locale={locale} showOutsideDays navLayout="around" onSelect={day => commit(dateValue(day))} />
        </CalendarBody>
        <div className="ds-calendar-footer">
          {!required && value && <Button tone="secondary" variant="plain" onClick={() => commit('')}>Clear date</Button>}
          <Popover.Close asChild><Button tone="secondary" variant="outline">Close calendar</Button></Popover.Close>
        </div>
      </Popover.Content>
    </Popover.Portal>}
  </Popover.Root>;
}
