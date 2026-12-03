import { useLayoutEffect, useRef, useState } from 'react';
import type { ComponentPropsWithRef, ReactNode } from 'react';
import { CheckIcon, CopyIcon } from '@phosphor-icons/react';
import { classes } from './foundations.js';
import type { ControlSize } from './foundations.js';

export type ActionTone = 'primary' | 'secondary' | 'success' | 'destructive';
export type ButtonProps = ComponentPropsWithRef<'button'> & {
  variant?: 'solid' | 'outline' | 'plain';
  tone?: ActionTone;
  size?: ControlSize;
  busy?: boolean;
  busyLabel?: string;
  startIcon?: ReactNode;
  endIcon?: ReactNode;
};

export function Button({
  variant = 'solid', tone = 'primary', size = 'default', busy, busyLabel,
  startIcon, endIcon, children, disabled, className, type = 'button', ...props
}: ButtonProps) {
  return (
    <button {...props} type={type} className={classes('ds-button', className)}
      data-variant={variant} data-tone={tone} data-size={size}
      disabled={disabled || busy} aria-busy={busy || undefined}>
      <span className="ds-button-content" aria-hidden={busy || undefined}>
        {startIcon && <span aria-hidden="true">{startIcon}</span>}
        {children}
        {endIcon && <span aria-hidden="true">{endIcon}</span>}
      </span>
      {busy !== undefined && <span className="ds-button-pending" aria-hidden={!busy}>
        <span aria-hidden="true" className="ds-spinner" />{busyLabel ?? (typeof children === 'string' ? children : 'Working…')}
      </span>}
    </button>
  );
}

export function IconButton({
  icon, label, kind = 'quiet', wideLabel = false, className, type = 'button', ...props
}: Omit<ComponentPropsWithRef<'button'>, 'children' | 'aria-label'> & {
  icon: ReactNode; label: string; kind?: 'quiet' | 'floating'; wideLabel?: boolean;
}) {
  return (
    <button {...props} type={type} aria-label={label} title={props.title ?? label} className={classes('ds-icon-button', className)} data-kind={kind}>
      <span aria-hidden="true">{icon}</span>
      {wideLabel && <span className="ds-wide-action-label" aria-hidden="true">{label}</span>}
    </button>
  );
}

export function CopyAction({ value, label = 'Copy', copy }: { value: string; label?: string; copy?: (value: string) => Promise<void> }) {
  const [feedback, setFeedback] = useState<{ value: string; state: 'pending' | 'copied' | 'failed' | 'manual' }>();
  const state = feedback?.value === value ? feedback.state : 'idle';
  const attempt = useRef(0);
  const manual = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (state === 'manual') { manual.current?.focus(); manual.current?.select(); }
  }, [state]);
  async function doCopy() {
    const id = ++attempt.current;
    setFeedback({ value, state: 'pending' });
    try {
      if (copy) await copy(value);
      else await navigator.clipboard.writeText(value);
      if (id === attempt.current) setFeedback({ value, state: 'copied' });
    } catch {
      if (id === attempt.current) setFeedback({ value, state: 'failed' });
    }
  }
  return <div className="ds-copy">
    <Button variant="outline" tone="secondary" busy={state === 'pending'} busyLabel="Copying…"
      startIcon={state === 'copied' ? <CheckIcon size={16} weight="bold" /> : <CopyIcon size={16} />} onClick={doCopy}>{label}</Button>
    <span role="status" className={state === 'failed' || state === 'manual' ? undefined : 'ds-sr-only'} data-error={state === 'failed' || undefined}>
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not copy automatically.' : state === 'manual' ? 'Text selected. Use your device’s Copy command.' : ''}
    </span>
    {state === 'failed' && <Button variant="outline" tone="secondary" onClick={() => setFeedback({ value, state: 'manual' })}>Select text to copy</Button>}
    {state === 'manual' && <textarea className="ds-control ds-textarea" aria-label="Text to copy" ref={manual} value={value} readOnly />}
  </div>;
}
