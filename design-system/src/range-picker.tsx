import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { CalendarBlankIcon } from '@phosphor-icons/react';
import { DayPicker } from 'react-day-picker';
import type { DayPickerProps, Matcher } from 'react-day-picker';
import { Button } from './actions.js';
import { CalendarBody, calendarDate, dateValue, focusCalendarDay } from './calendar.js';
import { Field, TextInput } from './fields.js';
import { useDesignPortal } from './foundations.js';
import { usePortalBoundary } from './portal-boundary.js';

/** Both local calendar dates are inclusive. A null value means no period filter. */
export type DateRangeValue = { start: string; end: string };
export type RangePickerProps = {
  label: string;
  value: DateRangeValue | null;
  onValueChange: (value: DateRangeValue | null) => void;
  min?: string;
  max?: string;
  disabled?: boolean;
  locale?: DayPickerProps['locale'];
};

const empty = { start: '', end: '' };

export function RangePicker({ label, value, onValueChange, min, max, disabled, locale }: RangePickerProps) {
  const id = useId();
  const portal = useDesignPortal();
  const boundary = usePortalBoundary();
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const applyButton = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRangeValue>(empty);
  const [clearing, setClearing] = useState(false);
  const [month, setMonth] = useState<Date>();
  const lower = calendarDate(min), upper = calendarDate(max);
  const shortDate = useMemo(() => new Intl.DateTimeFormat(locale?.code ?? 'en-US', { dateStyle: 'medium' }), [locale?.code]);
  const spokenDate = useMemo(() => new Intl.DateTimeFormat(locale?.code ?? 'en-US', { dateStyle: 'full' }), [locale?.code]);
  const committedStart = calendarDate(value?.start), committedEnd = calendarDate(value?.end);
  const from = calendarDate(draft.start), to = calendarDate(draft.end);
  function allowed(day: Date | undefined): day is Date {
    return !!day && (!lower || day >= lower) && (!upper || day <= upper);
  }
  const startInvalid = !!draft.start && !allowed(from);
  const reversed = !!from && !!to && to < from;
  const endInvalid = (!!draft.end && !allowed(to)) || reversed;
  const complete = allowed(from) && allowed(to) && !reversed;
  const selected = allowed(from) ? { from, to: complete ? to : undefined } : undefined;
  const earliest = selected && !selected.to ? selected.from : lower;
  const bounds: Matcher[] = [];
  if (earliest) bounds.push({ before: earliest });
  if (upper) bounds.push({ after: upper });

  function fieldError(name: string, day: Date | undefined) {
    if (!day) return `Enter a valid ${name} date in YYYY-MM-DD format.`;
    if (lower && day < lower) return `The ${name} date must be on or after ${shortDate.format(lower)}.`;
    return `The ${name} date must be on or before ${shortDate.format(upper)}.`;
  }
  const status = clearing ? 'Apply to include all available dates.'
    : startInvalid ? fieldError('start', from)
    : draft.end && !allowed(to) ? fieldError('end', to)
    : reversed ? 'The end date must be on or after the start date.'
    : !from ? 'Choose a start date.'
    : !to ? `Start: ${shortDate.format(from)}. Choose the same day or a later end date.`
    : +from === +to ? `Single day: ${shortDate.format(from)}.`
    : `Start: ${shortDate.format(from)}. End: ${shortDate.format(to)}. Both dates included.`;

  useLayoutEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  useLayoutEffect(() => { if (open && clearing) applyButton.current?.focus({ preventScroll: true }); }, [open, clearing]);
  function changeOpen(next: boolean) {
    if (next) {
      if (disabled || trigger.current?.matches(':disabled')) return;
      setDraft(value ?? empty);
      setClearing(false);
      const anchor = committedStart ?? new Date();
      setMonth(lower && anchor < lower ? lower : upper && anchor > upper ? upper : anchor);
    }
    setOpen(next);
  }
  function edit(bound: keyof DateRangeValue, text: string) {
    setClearing(false);
    setDraft(previous => ({ ...previous, [bound]: text }));
    const day = calendarDate(text);
    if (allowed(day)) setMonth(day);
  }
  function apply() {
    if (disabled || trigger.current?.matches(':disabled')) return;
    if (clearing) {
      if (value) onValueChange(null);
    } else if (complete) {
      const start = dateValue(from), end = dateValue(to);
      if (start !== value?.start || end !== value?.end) onValueChange({ start, end });
    } else return;
    setOpen(false);
  }
  const committedText = committedStart && committedEnd && committedEnd >= committedStart
    ? shortDate.formatRange(committedStart, committedEnd) : 'Pick dates';
  return <Popover.Root open={open && !disabled} onOpenChange={changeOpen}>
    <div className="ds-field ds-range-field">
      <label id={`${id}-label`} htmlFor={id} className="ds-field-label">{label}</label>
      <Popover.Trigger asChild><button type="button" id={id} ref={trigger} disabled={disabled} className="ds-select ds-range-trigger"
        aria-labelledby={`${id}-label ${id}-value`} data-placeholder={!value || undefined}>
        <span id={`${id}-value`}>{committedText}</span>
        <span className="ds-range-indicator" aria-hidden="true"><CalendarBlankIcon size={20} /></span>
      </button></Popover.Trigger>
    </div>
    {portal !== null && <Popover.Portal container={portal}>
      <Popover.Content ref={panel} aria-labelledby={`${id}-title`} className="ds-calendar-panel ds-range-panel" align="start" sideOffset={6}
        collisionBoundary={boundary} collisionPadding={{ top: 8, right: 4, bottom: 8, left: 4 }}
        onOpenAutoFocus={event => focusCalendarDay(event, panel.current)}>
        <CalendarBody className="ds-range-body">
          <header className="ds-range-copy">
            <h2 id={`${id}-title`}>{label}</h2>
            <p id={`${id}-hint`}>Type YYYY-MM-DD or choose two days below.
              {(lower || upper) && <> Available{lower && ` from ${shortDate.format(lower)}`}{upper && ` through ${shortDate.format(upper)}`}.</>}
            </p>
          </header>
          <div className="ds-range-inputs">{(['start', 'end'] as const).map(bound => <Field label={bound === 'start' ? 'Start date' : 'End date'} key={bound}>
            <TextInput value={draft[bound]} onChange={event => edit(bound, event.target.value)} autoComplete="off" spellCheck={false}
              placeholder="YYYY-MM-DD" aria-invalid={(bound === 'start' ? startInvalid : endInvalid) || undefined}
              aria-describedby={`${id}-hint ${id}-status`} onKeyDown={event => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); apply(); }
              }} />
          </Field>)}</div>
          <DayPicker mode="range" required resetOnSelect month={month} onMonthChange={setMonth} selected={selected}
            startMonth={earliest} endMonth={upper} disabled={bounds} locale={locale} navLayout="around" showOutsideDays
            modifiers={{ anchor: selected && !selected.to ? selected.from : [] }} modifiersClassNames={{ anchor: 'ds-range-anchor' }}
            labels={{ labelDayButton: (day, state) => [spokenDate.format(day), state.today && 'today',
              state.range_start && state.range_end ? 'single-day range' : state.range_start || state.anchor ? 'start date'
                : state.range_end ? 'end date' : state.range_middle ? 'in range' : null].filter(Boolean).join(', ') }}
            onSelect={range => {
              setClearing(false);
              setDraft({ start: range.from ? dateValue(range.from) : '', end: range.to ? dateValue(range.to) : '' });
            }} />
          <p id={`${id}-status`} className="ds-range-status" data-invalid={startInvalid || endInvalid || undefined} role="status" aria-label="Date range selection">{status}</p>
        </CalendarBody>
        <div className="ds-calendar-footer ds-range-footer">
          {value && <Button className="ds-range-clear" tone="secondary" variant="plain" disabled={clearing}
            onClick={() => { setDraft(empty); setClearing(true); }}>Clear</Button>}
          <Popover.Close asChild><Button tone="secondary" variant="outline">Cancel</Button></Popover.Close>
          <Button ref={applyButton} disabled={!clearing && !complete} onClick={apply}>Apply</Button>
        </div>
      </Popover.Content>
    </Popover.Portal>}
  </Popover.Root>;
}
