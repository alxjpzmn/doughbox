import { useRef, useState, type ReactNode } from 'react';
import { AppShell, Button, InlineAlert, type Destination } from '@doughbox/design-system';
import { useLocation } from 'wouter';
import { ArrowsLeftRightIcon, ChartBarIcon, GearSixIcon, NotepadIcon, ShieldCheckIcon, TrayArrowDownIcon, UsersIcon } from '@phosphor-icons/react';
import useAuth from '@/hooks/useAuth';
import { Role } from '@/types/core';

const primary = [
  { id: 'overview', label: 'Portfolio', href: '/dashboard/overview', icon: <ChartBarIcon /> },
  { id: 'instruments', label: 'Data', href: '/dashboard/instruments', icon: <TrayArrowDownIcon /> },
  { id: 'trading', label: 'Trading', href: '/dashboard/trading', icon: <ArrowsLeftRightIcon /> },
] satisfies Destination[];
const more = [
  { id: 'taxation', label: 'Taxation', href: '/dashboard/taxation', icon: <NotepadIcon /> },
  { id: 'settings', label: 'Settings', href: '/dashboard/settings', icon: <GearSixIcon /> },
  { id: 'security', label: 'Security', href: '/dashboard/security', icon: <ShieldCheckIcon /> },
] satisfies Destination[];
const admin = [...more, { id: 'users', label: 'Users & instance', href: '/dashboard/users', icon: <UsersIcon /> }];

const AccountActions = () => {
  const { auth, logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const submitting = useRef(false);
  if (!auth?.user) return null;
  return <div className="flex min-w-0 max-w-[60%] flex-wrap items-center justify-end gap-x-3 gap-y-1 text-right text-sm">
    <span className="max-w-full break-words" aria-label="Current account"><span className="font-medium">{auth.user.username}</span> <span className="text-muted-foreground">· {auth.user.role}</span></span>
    <Button variant="outline" tone="secondary" size="sm" busy={busy} busyLabel="Logging out…" onClick={async () => {
      if (submitting.current) return;
      submitting.current = true;
      setBusy(true);
      setFailure(null);
      try { await logout(); }
      catch (error) {
        if (!(error instanceof Error && error.name === 'AbortError')) setFailure(error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
          ? error.message : 'Logout could not be completed. Please retry.');
      } finally { submitting.current = false; setBusy(false); }
    }}>Logout</Button>
    {failure && <InlineAlert title="Logout failed" tone="danger" live="assertive">{failure}</InlineAlert>}
  </div>;
};

export function DashboardShell({ children }: { children: ReactNode }) {
  const [location, navigate] = useLocation();
  const { auth } = useAuth();
  const destinations = auth?.user?.role === Role.Admin ? admin : more;
  const section = location === '/performance' ? 'overview' : location === '/data' ? 'instruments' : location.slice(1);
  const current = primary.find(item => item.id === section) ?? destinations.find(item => item.id === section);
  return (
    <AppShell title={section === 'security' ? 'Account security' : current?.label ?? 'Doughbox'} current={current?.id ?? ''} scrollKey={location}
      primary={primary} more={destinations} action={<AccountActions />}
      onNavigate={destination => navigate(`~${destination.href}`)}>
      {children}
    </AppShell>
  );
}
