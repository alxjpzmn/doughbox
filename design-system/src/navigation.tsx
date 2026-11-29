import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent, ReactNode, Ref } from 'react';
import * as RadixTabs from '@radix-ui/react-tabs';
import {
  ArrowsDownUpIcon, ArrowsLeftRightIcon, ChartLineUpIcon, ChartPieSliceIcon,
  GearIcon, ListIcon, ShieldCheckIcon, SquaresFourIcon, UploadSimpleIcon, UsersIcon,
} from '@phosphor-icons/react';
import { IconButton } from './actions.js';
import { classes, useDesignPortal } from './foundations.js';
import { Overlay } from './overlays.js';

export type Destination = { id: string; label: string; href: string; icon: ReactNode };

/** Proposed unified paths. The host owns route aliases, guards and persistence. */
export const PRIMARY_DESTINATIONS: readonly Destination[] = [
  { id: 'activity', label: 'Activity', href: '/activity', icon: <ArrowsLeftRightIcon /> },
  { id: 'accounts', label: 'Accounts', href: '/accounts', icon: <SquaresFourIcon /> },
  { id: 'invest', label: 'Invest', href: '/invest', icon: <ChartLineUpIcon /> },
];
export const MORE_DESTINATIONS: readonly Destination[] = [
  { id: 'trade', label: 'Trade', href: '/trade', icon: <ArrowsDownUpIcon /> },
  { id: 'reports', label: 'Reports', href: '/reports', icon: <ChartPieSliceIcon /> },
  { id: 'imports', label: 'Imports', href: '/imports', icon: <UploadSimpleIcon /> },
  { id: 'settings', label: 'Settings', href: '/settings', icon: <GearIcon /> },
  { id: 'security', label: 'Security', href: '/settings/security', icon: <ShieldCheckIcon /> },
];
export const ADMIN_DESTINATION: Destination = { id: 'administration', label: 'Administration', href: '/settings/admin', icon: <UsersIcon /> };

type NavProps = {
  current: string;
  primary?: readonly Destination[];
  more?: readonly Destination[];
  onNavigate?: (destination: Destination) => void;
};

export function Navigation({ current, primary = PRIMARY_DESTINATIONS, more = MORE_DESTINATIONS, onNavigate, opaque = false, ref, destinationFocus }:
  NavProps & { opaque?: boolean; ref?: Ref<HTMLElement>; destinationFocus?: () => HTMLElement | null }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const routed = useRef(false);
  const activation = (event: MouseEvent<HTMLAnchorElement>) =>
    !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
  const onLink = (event: MouseEvent<HTMLAnchorElement>, destination: Destination) => {
    if (!onNavigate || !activation(event)) return;
    event.preventDefault();
    onNavigate(destination);
  };
  const inMore = more.some(({ id }) => id === current);
  return (
    <nav ref={ref} aria-label="Main navigation" className="ds-navigation" data-opaque={opaque || undefined}>
      {primary.map((destination) => (
        <a key={destination.id} href={destination.href} className="ds-nav-item"
          aria-current={current === destination.id ? 'page' : undefined} onClick={(event) => onLink(event, destination)}>
          <span aria-hidden="true">{destination.icon}</span>{destination.label}
        </a>
      ))}
      <Overlay title="More" description="Choose a destination."
        open={moreOpen} onOpenChange={next => { if (next) routed.current = false; setMoreOpen(next); }}
        returnFocus={() => routed.current ? destinationFocus?.() ?? null : null}
        trigger={<button type="button" className="ds-nav-item" aria-current={inMore || undefined}>
          <span aria-hidden="true"><ListIcon /></span>More
        </button>}>
        <nav className="ds-more" aria-label="More destinations">
          {more.map((destination) => <a key={destination.id} href={destination.href} className="ds-more-link"
            aria-current={current === destination.id ? 'page' : undefined}
            onClick={(event) => {
              if (activation(event)) { routed.current = !!onNavigate && destination.id !== current; setMoreOpen(false); }
              onLink(event, destination);
            }}>
            <span aria-hidden="true">{destination.icon}</span>{destination.label}
          </a>)}
        </nav>
      </Overlay>
    </nav>
  );
}

/** Native back is a host route action, not a second history stack. */
export function AppShell({ title, children, action, back, keyboardOpen = false, offline = false, opaque, className, scrollKey, ...nav }: NavProps & {
  title: string; children: ReactNode;
  action?: ReactNode; back?: { icon: ReactNode; label: string; onClick: () => void };
  keyboardOpen?: boolean; offline?: boolean; opaque?: boolean; className?: string;
  /** Defaults to the primary destination. Pass a stable route/section key to restore nested views independently. */
  scrollKey?: string;
}) {
  const scroller = useRef<HTMLElement>(null);
  const layout = useRef<HTMLDivElement>(null);
  const navElement = useRef<HTMLElement>(null);
  const portal = useDesignPortal();
  const positions = useRef(new Map<string, number>());
  const view = scrollKey ?? nav.current;
  const mainId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const lastPage = useRef(nav.current);
  const destinationFocus = () => scroller.current?.scrollTop ? scroller.current : heading.current;
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = positions.current.get(view) ?? 0;
  }, [view]);
  useLayoutEffect(() => {
    if (lastPage.current !== nav.current) destinationFocus()?.focus({ preventScroll: true });
    lastPage.current = nav.current;
  }, [nav.current]);
  useLayoutEffect(() => {
    const bar = navElement.current;
    const shell = layout.current;
    if (!bar || !shell) return;
    // Localized or enlarged dock labels may wrap beyond the regular 68px.
    const reserveDock = () => {
      const height = bar.offsetHeight;
      shell.style.setProperty('--ds-dock-clearance', `${height}px`);
      if (height && getComputedStyle(bar).position === 'absolute') {
        portal?.style.setProperty('--ds-portal-dock-inset', `calc(${height}px + var(--dock-gap))`);
      } else portal?.style.removeProperty('--ds-portal-dock-inset');
    };
    reserveDock();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reserveDock);
    observer?.observe(bar);
    return () => { observer?.disconnect(); portal?.style.removeProperty('--ds-portal-dock-inset'); };
  }, [portal]);
  return (
    <div className={classes('ds-shell', className)} data-keyboard={keyboardOpen || undefined}>
      <div className="ds-shell-layout" ref={layout}>
        <a className="ds-skip-link" href={`#${mainId}`} onClick={event => {
          event.preventDefault(); scroller.current?.focus({ preventScroll: true });
        }}>Skip to content</a>
        <Navigation {...nav} opaque={opaque} ref={navElement} destinationFocus={destinationFocus} />
        <main id={mainId} aria-labelledby={`${mainId}-title`} className="ds-shell-scroll" tabIndex={-1} ref={scroller}
          onScroll={(event) => positions.current.set(view, event.currentTarget.scrollTop)}>
          <div className="ds-shell-content">
            <header className="ds-page-header">
              {back && <IconButton {...back} />}
              <h1 id={`${mainId}-title`} ref={heading} className="ds-heading" data-level="1" tabIndex={-1}>{title}</h1>
              {action}
            </header>
            {offline && <p role="status" className="ds-offline-note">Offline. Live balances and actions may be unavailable.</p>}
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}

export function Tabs({ label, items, defaultValue, value, onValueChange, activationMode, keepMounted }: {
  label: string;
  items: readonly { id: string; label: string; content: ReactNode; disabled?: boolean }[];
  defaultValue?: string; value?: string; onValueChange?: (value: string) => void; activationMode?: 'automatic' | 'manual';
  /** Keep inactive panel content in the tree. Leave off for transient or sensitive views. */
  keepMounted?: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = list.current;
    if (!bar) return;
    // A deep-linked tab can start offscreen without ever receiving focus.
    // Scroll only the strip; preserve the shell's independent vertical position.
    const reveal = () => {
      if (bar.scrollWidth <= bar.clientWidth) return;
      const tab = bar.querySelector<HTMLElement>('[role="tab"]:focus') ?? bar.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!tab) return;
      const item = tab.getBoundingClientRect(), view = bar.getBoundingClientRect();
      if (item.left < view.left) bar.scrollLeft += item.left - view.left - 4;
      else if (item.right > view.right) bar.scrollLeft += item.right - view.right + 4;
    };
    reveal();
    if (typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(reveal);
    resize.observe(bar);
    for (const tab of bar.children) resize.observe(tab);
    return () => resize.disconnect();
  }, [value, items.length]);
  return (
    <RadixTabs.Root className="ds-tabs" activationMode={activationMode} defaultValue={defaultValue ?? items.find((t) => !t.disabled)?.id} value={value} onValueChange={onValueChange}>
      <RadixTabs.List ref={list} aria-label={label} className="ds-tab-list">
        {items.map((item) => <RadixTabs.Trigger className="ds-tab" key={item.id} value={item.id} disabled={item.disabled}>{item.label}</RadixTabs.Trigger>)}
      </RadixTabs.List>
      {items.map((item) => <RadixTabs.Content key={item.id} value={item.id} forceMount={keepMounted || undefined} className="ds-tab-panel">{item.content}</RadixTabs.Content>)}
    </RadixTabs.Root>
  );
}
