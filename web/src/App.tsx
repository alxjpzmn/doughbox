import './index.css';
import { useEffect, useMemo } from 'react';
import { Link, Route, Switch, useLocation, useSearch } from 'wouter';
import { Button, Card, EmptyState, Heading, InlineAlert, Theme } from '@doughbox/design-system';
import { SWRConfig } from 'swr';
import Login from '@/pages/login';
import Register from '@/pages/register';
import Recover from '@/pages/recover';
import Enroll from '@/pages/enroll';
import Overview from '@/pages/dashboard/overview';
import Taxation from '@/pages/dashboard/taxation';
import Instruments from '@/pages/dashboard/instruments';
import Trading from '@/pages/dashboard/trading';
import Security from '@/pages/dashboard/security';
import Users from '@/pages/dashboard/users';
import { DashboardShell } from '@/components/composite/dashboard-shell';
import useAuth, { AuthProvider, focusedProposalId, safeDashboardPath } from '@/hooks/useAuth';
import { ApplicationSettingsPanel } from '@/components/composite/application-settings';
import { Role, SessionStage } from '@/types/core';
import { fetcher, isAbortError } from '@/lib/http';

function PrivateDashboard() {
  const { auth, recoveryLogin, dismissRecoveryLoginNotice } = useAuth();
  const cache = useMemo(() => new Map(), []);

  return (
    <SWRConfig value={{
      provider: () => cache,
      fetcher,
      shouldRetryOnError: error => !isAbortError(error) && error.status !== 401 && error.status !== 403,
    }}>
      <DashboardShell>
        {recoveryLogin && (
          <div className="mb-6">
            <InlineAlert title="Recovery sign-in" tone="warning" live="polite">
              <p>You signed in with a recovery code. If your authenticator is lost, replace it in <Link href="/security" className="underline">Security</Link>.</p>
              <Button variant="plain" className="mt-2" onClick={dismissRecoveryLoginNotice}>Dismiss</Button>
            </InlineAlert>
          </div>
        )}
        <Switch>
          <Route path="/overview" component={Overview} />
          <Route path="/performance" component={Overview} />
          <Route path="/instruments" component={Instruments} />
          <Route path="/data" component={Instruments} />
          <Route path="/taxation" component={Taxation} />
          <Route path="/trading" component={Trading} />
          <Route path="/settings" component={ApplicationSettingsPanel} />
          <Route path="/security" component={Security} />
          <Route path="/users">
            {auth?.user?.role === Role.Admin ? <Users /> : <InlineAlert title="Access restricted" tone="warning" live="assertive">Only administrators can manage users and instance controls.</InlineAlert>}
          </Route>
          <Route><EmptyState title="Page not found"><Link href="/overview" className="underline">Return to your portfolio</Link>.</EmptyState></Route>
        </Switch>
      </DashboardShell>
    </SWRConfig>
  );
}

function ApplicationRoutes() {
  const { auth, status, error, refresh, logout, authenticationEpoch } = useAuth();
  const [location, navigate] = useLocation();
  const search = useSearch();
  const fullyAuthenticated = status === 'ready' && auth?.stage === SessionStage.Authenticated && !!auth.user;
  const accountFlowKey = `${auth?.user?.id ?? 'anonymous'}:${authenticationEpoch}`;

  useEffect(() => {
    if (status !== 'ready' || !auth) return;
    const params = new URLSearchParams(search);
    const proposal = focusedProposalId(search);
    const destination = safeDashboardPath(params.get('next'))
      ?? (proposal ? `/dashboard/trading?proposal=${encodeURIComponent(proposal)}` : null)
      ?? safeDashboardPath(`${location}${search ? `?${search}` : ''}`)
      ?? '/dashboard/overview';
    const withNext = (path: string) => `${path}?next=${encodeURIComponent(destination)}`;
    const dashboard = location === '/dashboard' || location.startsWith('/dashboard/');

    if (auth.stage === SessionStage.EnrollmentRequired && location !== '/enroll') {
      navigate(withNext('/enroll'), { replace: true });
    } else if (auth.stage === SessionStage.MfaRequired && location !== '/login') {
      navigate(withNext('/login'), { replace: true });
    } else if (auth.stage === SessionStage.Anonymous && (dashboard || location === '/enroll' || location === '/')) {
      navigate(withNext('/login'), { replace: true });
    } else if (auth.stage === SessionStage.Authenticated && (location === '/' || location === '/login' || location === '/register' || location === '/recover' || location === '/dashboard')) {
      navigate(destination, { replace: true });
    }
  }, [auth, location, navigate, search, status]);

  if (status === 'loading') {
    return <main className="auth-layout"><p role="status">Checking your session…</p></main>;
  }
  if (status === 'error') {
    return (
      <main className="auth-layout">
        <Card className="max-w-md space-y-4">
          <Heading level={1}>Your session could not be verified</Heading>
          <InlineAlert title="Portfolio hidden" tone="warning" live="assertive">
            {error?.message ?? 'Authentication is temporarily unavailable. Your portfolio is hidden until your session is verified.'}
          </InlineAlert>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => { void refresh(); }}>Try again</Button>
            <Button variant="outline" tone="secondary" onClick={() => { void logout(); }}>Sign out</Button>
          </div>
        </Card>
      </main>
    );
  }

  return (
    <Switch>
      <Route path="/login"><main className="auth-layout"><Login key={accountFlowKey} /></main></Route>
      <Route path="/register"><main className="auth-layout"><Register key={accountFlowKey} /></main></Route>
      <Route path="/recover"><main className="auth-layout"><Recover key={accountFlowKey} /></main></Route>
      <Route path="/enroll"><main className="auth-layout">{auth?.stage === SessionStage.EnrollmentRequired || fullyAuthenticated ? <Enroll key={accountFlowKey} /> : <p role="status">Returning to sign in…</p>}</main></Route>
      <Route path="/dashboard" nest>
        {fullyAuthenticated && auth?.user
          ? <PrivateDashboard key={`${auth.user.id}:${authenticationEpoch}`} />
          : <main className="auth-layout"><p role="status">Returning to sign in…</p></main>}
      </Route>
      <Route path="/"><main className="auth-layout"><p role="status">Opening Doughbox…</p></main></Route>
      <Route><main className="auth-layout"><EmptyState title="Page not found"><Link href="/login" className="underline">Sign in</Link>.</EmptyState></main></Route>
    </Switch>
  );
}

export default function App() {
  const preference = localStorage.getItem('vite-ui-theme');
  const mode = preference === 'dark' || preference === 'light' ? preference : 'system';
  return (
    <Theme mode={mode} className="doughbox min-h-dvh">
      <AuthProvider><ApplicationRoutes /></AuthProvider>
    </Theme>
  );
}
