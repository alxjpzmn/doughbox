import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { PortalBoundaryContext } from './portal-boundary.js';

export function classes(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

// undefined = no Theme; null = the scoped portal has not mounted yet.
const PortalContext = createContext<HTMLElement | null | undefined>(undefined);
export const useDesignPortal = () => useContext(PortalContext);

export type ThemeMode = 'light' | 'dark' | 'system';
export type ControlSize = 'sm' | 'default' | 'lg';
export function Theme({ mode = 'system', children, className, ...props }: ComponentPropsWithoutRef<'div'> & { mode?: ThemeMode; children: ReactNode }) {
  const [portal, setPortal] = useState<HTMLDivElement | null>(null);
  const [boundary, setBoundary] = useState<HTMLDivElement | null>(null);
  return (
    <div {...props} className={classes('ds', className)} data-theme={mode}>
      <PortalContext.Provider value={portal}>
        <PortalBoundaryContext.Provider value={boundary}>
          <TooltipProvider delayDuration={500}>{children}</TooltipProvider>
        </PortalBoundaryContext.Provider>
        <div ref={setPortal} data-ds-portals=""><div ref={setBoundary} className="ds-popover-bounds" aria-hidden="true" /></div>
      </PortalContext.Provider>
    </div>
  );
}

export function Heading({ level = 2, className, ...props }: ComponentPropsWithoutRef<'h2'> & { level?: 1 | 2 | 3 | 4 | 5 | 6 }) {
  const Tag = `h${level}` as const;
  return <Tag {...props} className={classes('ds-heading', className)} data-level={level} />;
}

export function Card({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return <div {...props} className={classes('ds-card', className)} />;
}

export function Divider({ className, ...props }: ComponentPropsWithoutRef<'hr'>) {
  return <hr {...props} className={classes('ds-divider', className)} />;
}

export function ScrollArea({ label, className, children, tabIndex, ...props }: ComponentPropsWithoutRef<'div'> & { label: string }) {
  const area = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState<'horizontal' | 'vertical' | null>(null);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const measure = () => setOverflow(el.scrollWidth > el.clientWidth + 1 ? 'horizontal'
      : el.scrollHeight > el.clientHeight + 1 ? 'vertical' : null);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    return () => observer.disconnect();
  }, [children]);
  return <div {...props} ref={area} className={classes('ds-scroll', className)} tabIndex={tabIndex ?? (overflow ? 0 : undefined)}
    data-overflow-x={overflow === 'horizontal' || undefined} role="region" aria-label={label}>{children}</div>;
}

/** Render an already formatted amount, including currency and sign. Do not round here. */
export function Amount({ value, className, ...props }: Omit<ComponentPropsWithoutRef<'span'>, 'children'> & { value: string }) {
  return <span {...props} className={classes('ds-amount', className)}>{value}</span>;
}

/** Keep signed percentage output distinct from a currency amount. */
export function Percentage({ value }: { value: string }) {
  return <span className="ds-amount">{value}</span>;
}

/** Formatting is supplied by the domain. `dateTime` preserves the absolute date. */
export function RelativeDate({ dateTime, children, absoluteLabel = dateTime }: { dateTime: string; children: ReactNode; absoluteLabel?: string }) {
  return <time className="ds-muted" dateTime={dateTime} title={absoluteLabel}>{children}
    {children !== absoluteLabel && <span className="ds-sr-only"> ({absoluteLabel})</span>}</time>;
}
