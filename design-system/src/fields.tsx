import { createContext, useContext, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentPropsWithRef, ComponentPropsWithoutRef, ReactNode } from 'react';
import * as RadixSelect from '@radix-ui/react-select';
import { CaretDownIcon, CaretUpIcon, CheckIcon } from '@phosphor-icons/react';
import { classes, useDesignPortal } from './foundations.js';
import type { ControlSize } from './foundations.js';
import { usePortalBoundary } from './portal-boundary.js';
import { CalendarAction } from './calendar.js';
import type { DayPickerProps } from 'react-day-picker';

type FieldContext = { id: string; describedBy?: string; invalid?: boolean; required?: boolean };
const FieldIds = createContext<FieldContext | null>(null);
const FieldsetDisabled = createContext(false);
const descriptionIds = (...ids: (string | undefined)[]) => ids.filter(Boolean).join(' ') || undefined;

export function Field({ id, label, hint, error, required, children }: {
  id?: string; label: ReactNode; hint?: ReactNode; error?: ReactNode; required?: boolean; children: ReactNode;
}) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const hintId = `${controlId}-hint`;
  const errorId = `${controlId}-error`;
  const describedBy = descriptionIds(hint ? hintId : undefined, error ? errorId : undefined);
  return (
    <FieldIds.Provider value={{ id: controlId, describedBy, invalid: !!error, required }}>
      <div className="ds-field">
        <label className="ds-field-label" htmlFor={controlId}>{label}{required && <span aria-hidden="true"> *</span>}</label>
        {children}
        {hint && <p id={hintId} className="ds-field-hint">{hint}</p>}
        {error && <p id={errorId} className="ds-field-error" role="alert">{error}</p>}
      </div>
    </FieldIds.Provider>
  );
}

function useField() {
  const field = useContext(FieldIds);
  if (!field) return {};
  return { id: field.id, 'aria-describedby': field.describedBy, 'aria-invalid': field.invalid || undefined, required: field.required };
}

export function Fieldset({ legend, className, children, disabled, ...props }: ComponentPropsWithoutRef<'fieldset'> & { legend: ReactNode }) {
  const inherited = useContext(FieldsetDisabled);
  return <fieldset {...props} disabled={disabled} className={classes('ds-fieldset', className)}><legend>{legend}</legend>
    <FieldsetDisabled.Provider value={inherited || !!disabled}>{children}</FieldsetDisabled.Provider>
  </fieldset>;
}

// A numeric `size` still means the native input's character width.
type SizedInputProps = Omit<ComponentPropsWithRef<'input'>, 'size'> & { size?: ControlSize | number };
export function TextInput({ leading, trailing, className, size = 'default', ...props }: SizedInputProps & {
  leading?: ReactNode; trailing?: ReactNode;
}) {
  const field = useField();
  const invalid = props['aria-invalid'] ?? field['aria-invalid'];
  return (
    <div className={classes('ds-input-group', className)} data-size={typeof size === 'number' ? 'default' : size} data-invalid={invalid && invalid !== 'false' ? true : undefined}
      onClick={(event) => {
        // Tapping the unit or the padding focuses the editor. An adornment action keeps its own click.
        if (event.defaultPrevented || !(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
        const action = event.target.closest('input,textarea,button,a[href],label,select,summary,[tabindex],[role="button"],[contenteditable="true"]');
        if (action && event.currentTarget.contains(action)) return;
        event.currentTarget.querySelector<HTMLInputElement>(':scope > input:enabled')?.focus();
      }}>
      {leading && <span className="ds-adornment">{leading}</span>}
      <input {...field} {...props} size={typeof size === 'number' ? size : undefined} id={field.id ?? props.id} aria-describedby={descriptionIds(props['aria-describedby'], field['aria-describedby'])} className="ds-control" />
      {trailing && <span className="ds-adornment">{trailing}</span>}
    </div>
  );
}

export function Textarea({ className, size = 'default', ...props }: ComponentPropsWithRef<'textarea'> & { size?: ControlSize }) {
  const field = useField();
  return <textarea {...field} {...props} id={field.id ?? props.id} aria-describedby={descriptionIds(props['aria-describedby'], field['aria-describedby'])}
    rows={props.rows ?? 3} data-size={size} className={classes('ds-control', 'ds-textarea', className)} />;
}

/**
 * Preserve the exact value and interim edits. The caller owns decimal validation,
 * locale and normalization at submit. No number coercion, exponent, or rounding.
 */
export function DecimalInput({ value, onValueChange, unit, className, ...props }: Omit<SizedInputProps, 'value' | 'onChange' | 'type' | 'inputMode'> & {
  value: string; onValueChange: (text: string) => void; unit?: string;
}) {
  const unitId = useId();
  return <TextInput {...props} className={classes(unit && 'ds-decimal-with-unit', className)} type="text" inputMode="decimal" value={value}
    aria-describedby={descriptionIds(unit ? unitId : undefined, props['aria-describedby'])}
    onChange={(event) => onValueChange(event.currentTarget.value)} trailing={unit && <span id={unitId}>{unit}</span>} />;
}

/** Platform date editing and picker, including native form validation. */
export function DateField(props: Omit<SizedInputProps, 'type'>) {
  return <TextInput {...props} type="date" />;
}

/** A local wall-clock value. The host supplies its date and time zone, if known. */
export function TimeField(props: Omit<SizedInputProps, 'type'>) {
  return <TextInput {...props} type="time" />;
}

/** Direct entry and a keyboard-navigable calendar share one date-only value and one form control. */
export function DatePicker({ value, onValueChange, calendarLabel = 'Choose date', calendarLocale, min, max, className, ...props }:
  Omit<SizedInputProps, 'type' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max'> & {
    value: string; onValueChange: (value: string) => void; min?: string; max?: string;
    calendarLabel?: string; calendarLocale?: DayPickerProps['locale'];
  }) {
  const field = useField();
  const groupDisabled = useContext(FieldsetDisabled);
  return <TextInput {...props} type="date" className={classes('ds-date-picker', className)} min={min} max={max} value={value}
    onChange={event => onValueChange(event.currentTarget.value)}
    trailing={<CalendarAction label={calendarLabel} locale={calendarLocale} value={value} min={min} max={max}
      required={props.required ?? field.required} disabled={groupDisabled || props.disabled || props.readOnly} onValueChange={onValueChange} />} />;
}

export type SelectOption = { value: string; label: string; disabled?: boolean };
export function Select({
  options, value, defaultValue, onValueChange, placeholder = 'Choose…', emptyLabel = 'No options available', id, label, disabled, name, required, form, ref, size = 'default',
  'aria-describedby': describedBy, 'aria-invalid': invalid, 'aria-labelledby': labelledBy,
}: Pick<ComponentPropsWithRef<'button'>, 'ref' | 'form' | 'aria-describedby' | 'aria-invalid' | 'aria-labelledby'> & {
  options: readonly SelectOption[]; value?: string; defaultValue?: string;
  onValueChange?: (value: string) => void; placeholder?: string; emptyLabel?: string;
  id?: string; label?: string; disabled?: boolean; name?: string; required?: boolean; size?: ControlSize;
}) {
  const field = useField();
  const portal = useDesignPortal();
  const boundary = usePortalBoundary();
  const groupDisabled = useContext(FieldsetDisabled);
  const unavailable = groupDisabled || !!disabled || !options.length;
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => { if (unavailable) setOpen(false); }, [unavailable]);
  return (
    <RadixSelect.Root open={open && !unavailable} onOpenChange={setOpen}
      value={value} defaultValue={defaultValue} onValueChange={onValueChange} disabled={unavailable}
      required={required ?? field.required} name={name} form={form}>
      <RadixSelect.Trigger ref={ref} className="ds-select" data-size={size} id={field.id ?? id} aria-label={label} aria-labelledby={labelledBy}
        aria-describedby={descriptionIds(describedBy, field['aria-describedby'])} aria-invalid={invalid ?? field['aria-invalid']}>
        <RadixSelect.Value placeholder={options.length ? placeholder : emptyLabel}>{options.length ? undefined : emptyLabel}</RadixSelect.Value>
        <RadixSelect.Icon asChild><CaretDownIcon aria-hidden="true" size={16} /></RadixSelect.Icon>
      </RadixSelect.Trigger>
      {portal !== null && <RadixSelect.Portal container={portal}>
        <RadixSelect.Content className="ds-select-panel" position="popper" sideOffset={8} collisionBoundary={boundary} collisionPadding={12}>
          <RadixSelect.ScrollUpButton className="ds-select-scroll" aria-hidden="true"><CaretUpIcon size={16} /></RadixSelect.ScrollUpButton>
          <RadixSelect.Viewport className="ds-select-viewport">
            {options.map((option) => (
              <RadixSelect.Item key={option.value} value={option.value} disabled={option.disabled} className="ds-select-option">
                <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator className="ds-select-check"><CheckIcon aria-hidden="true" size={18} weight="bold" /></RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
          <RadixSelect.ScrollDownButton className="ds-select-scroll" aria-hidden="true"><CaretDownIcon size={16} /></RadixSelect.ScrollDownButton>
        </RadixSelect.Content>
      </RadixSelect.Portal>}
    </RadixSelect.Root>
  );
}

type ChoiceProps = Omit<ComponentPropsWithRef<'input'>, 'type' | 'role' | 'children'> & { label: ReactNode; description?: ReactNode };
function Choice({ label, description, kind, className, ref, indeterminate = false, ...props }:
  ChoiceProps & { kind: 'checkbox' | 'radio' | 'switch'; indeterminate?: boolean }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current!, []);
  useLayoutEffect(() => { if (kind === 'checkbox' && input.current) input.current.indeterminate = indeterminate; }, [kind, indeterminate]);
  return (
    <label className={classes('ds-choice', className)} data-kind={kind}>
      <input {...props} ref={input} type={kind === 'radio' ? 'radio' : 'checkbox'} role={kind === 'switch' ? 'switch' : undefined}
        aria-labelledby={props['aria-labelledby'] ?? (description && !props['aria-label'] ? `${id}-name` : undefined)}
        aria-describedby={descriptionIds(props['aria-describedby'], description ? `${id}-description` : undefined)} />
      <span className="ds-choice-copy"><span id={`${id}-name`}>{label}</span>
        {description && <span className="ds-choice-description" id={`${id}-description`}>{description}</span>}
      </span>
    </label>
  );
}
export const Checkbox = (props: ChoiceProps & { indeterminate?: boolean }) => <Choice {...props} kind="checkbox" />;
export const Radio = (props: ChoiceProps) => <Choice {...props} kind="radio" />;
export const Switch = (props: ChoiceProps) => <Choice {...props} kind="switch" />;
