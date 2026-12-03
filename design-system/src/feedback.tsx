import type { ComponentPropsWithoutRef, ReactNode, Ref } from 'react';
import { CaretDownIcon, XIcon } from '@phosphor-icons/react';
import { classes } from './foundations.js';

export type StatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'running' | 'unknown';
export function StatusBadge({ tone = 'neutral', size = 'regular', icon, children }: {
  tone?: StatusTone; size?: 'regular' | 'compact'; icon?: ReactNode; children: ReactNode;
}) {
  return <span className="ds-badge" data-badge-tone={tone} data-size={size}>
    {icon && <span aria-hidden="true">{icon}</span>}{children}
  </span>;
}

export function FilterChip({ label, onRemove, disabled, ref }: { label: string; onRemove: () => void; disabled?: boolean; ref?: Ref<HTMLButtonElement> }) {
  return <button ref={ref} disabled={disabled} type="button" className="ds-filter-chip" onClick={onRemove} aria-label={`Remove filter: ${label}`}>
    <span>{label}<XIcon size={14} aria-hidden="true" /></span>
  </button>;
}

export function InlineAlert({ title, tone = 'info', children, live = 'off' }: {
  title: string; tone?: 'info' | 'success' | 'warning' | 'danger'; children?: ReactNode;
  live?: 'off' | 'polite' | 'assertive';
}) {
  return <div className="ds-alert" data-badge-tone={tone} role={live === 'assertive' ? 'alert' : live === 'polite' ? 'status' : undefined}>
    <strong>{title}</strong>{children && <div>{children}</div>}
  </div>;
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="ds-empty"><strong>{title}</strong>{children && <p>{children}</p>}{action}</div>;
}

export function Disclosure({ label, children, className, ...props }: ComponentPropsWithoutRef<'details'> & { label: ReactNode }) {
  return <details {...props} className={classes('ds-disclosure', className)}>
    <summary><span>{label}</span><CaretDownIcon size={16} aria-hidden="true" /></summary><div>{children}</div>
  </details>;
}

export function Skeleton({ className, ...props }: ComponentPropsWithoutRef<'span'>) {
  return <span {...props} aria-hidden="true" className={classes('ds-skeleton', className)} />;
}

/** Omit value when the denominator is unknown. */
export function Progress({ label, value, max = 100, valueLabel }: { label: string; value?: number; max?: number; valueLabel?: string }) {
  const clamped = value != null && Number.isFinite(value) && Number.isFinite(max) && max > 0 ? Math.min(max, Math.max(0, value)) : undefined;
  return <label className="ds-progress"><span className="ds-progress-label">{label}
    {clamped != null && <span aria-hidden="true">{valueLabel ?? `${Math.round(clamped / max * 100)}%`}</span>}</span>
    <progress max={Number.isFinite(max) && max > 0 ? max : 100} value={clamped} aria-valuetext={clamped != null ? valueLabel : undefined} />
  </label>;
}

export function Stepper({ label, steps, current, compact = false }: {
  label: string; steps: readonly string[]; current: number; compact?: boolean;
}) {
  const index = Math.max(0, Math.min(steps.length - 1, Number.isFinite(current) ? Math.trunc(current) : 0));
  if (!steps.length) return null;
  if (compact) return <p role="status" aria-label={label} className="ds-step-summary">
    <span>Step {index + 1} of {steps.length}</span>{' '}<span>{steps[index]}</span>
  </p>;
  return <ol className="ds-stepper" aria-label={label}>
    {steps.map((step, i) => <li key={`${i}-${step}`} aria-current={i === index ? 'step' : undefined}>
      <span aria-hidden="true">{i < index ? '✓' : i + 1}</span>{step}
      {i < index && <span className="ds-sr-only"> (complete)</span>}
    </li>)}
  </ol>;
}

export function MetadataList({ rows, compact }: { rows: readonly { id: string; term: ReactNode; value: ReactNode }[]; compact?: boolean }) {
  return <dl className="ds-metadata" data-compact={compact || undefined}>
    {rows.map((row) => <div key={row.id}><dt>{row.term}</dt><dd>{row.value}</dd></div>)}
  </dl>;
}
