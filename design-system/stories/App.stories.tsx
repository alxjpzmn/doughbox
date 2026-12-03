import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { CaretLeftIcon, PlusIcon } from '@phosphor-icons/react';
import {
  AccountBalance, ActivityTimeline, ADMIN_DESTINATION, AllocationChart, AppShell, Button, Card, EmptyState,
  Heading, HoldingsRankChart, IconButton, MORE_DESTINATIONS, Overlay, PnlHistoryChart, PortfolioMetric, Receipt, Tabs, ToastProvider, useNotify,
} from '../src/index.js';
import { desktopMonths, months } from './activity-fixture.js';
import type { InstrumentOption, TimelineMonth } from '../src/index.js';
import { accounts, accountAllocation, totalNetWorth } from './account-fixture.js';
import { DraftEditor } from './draft-editor.js';
import type { Draft } from './draft-editor.js';
import { returns } from './chart-fixture.js';
import { PurchaseReport } from './purchase-report.js';
import { TaxPreparation, taxPeriods } from './tax-preparation.js';
import { HoldingsDirectory } from './holdings-directory.js';
import { recordedPortfolioValue } from './holding-fixture.js';
import { StatementWorkspace, useStatementFiles, useStatementLedger } from './statement-inbox.js';
import { TradeWorkspace, TradeWorkspaceProvider } from './trade-workspace.js';
import { OperationsWorkspace, OperationsWorkspaceProvider } from './operations-workspace.js';
import { AdministrationWorkspace, SecurityWorkspace, SecurityWorkspaceProvider } from './security-workspace.js';
import { EnrollmentProvider, EnrollmentWorkspace } from './enrollment-workspace.js';
import { SignInExample } from './auth-access-fixture.js';
import { WorkspaceTabs } from './workspace-tabs.js';
import { exercisePreview } from './exercise-preview.js';

const meta = {
  title: 'App/Unified PWA', component: AppShell,
  parameters: {
    pwa: true,
    safeArea: { '--story-inset-top': '48px', '--story-inset-bottom': '34px' },
    docs: { description: { component: 'Standalone-size fixtures. Insets and keyboard state are simulated; install and test on physical devices before release.' } },
  },
} satisfies Meta<typeof AppShell>;
export default meta;
type Story = StoryObj;
const accountLinks = (id: string) => `a[href="/accounts/${id}"]`;

type DemoProps = {
  start?: string; investTab?: 'summary' | 'performance' | 'holdings'; reportTab?: 'spending' | 'tax';
  importTab?: 'statements' | 'jobs'; securityTab?: 'sessions' | 'authenticator';
  filesOpen?: boolean; opaque?: boolean; offline?: boolean; keyboard?: boolean; history?: readonly TimelineMonth[];
};
const adminDestinations = [...MORE_DESTINATIONS, ADMIN_DESTINATION];

function Demo({ signIn = false, administrator = false, ...props }: DemoProps & { signIn?: boolean; administrator?: boolean }) {
  const [session, setSession] = useState<'guest' | 'member' | 'administrator'>(signIn ? 'guest' : administrator ? 'administrator' : 'member');
  const surface = useRef<HTMLDivElement>(null);
  const previousSession = useRef(session);
  useLayoutEffect(() => {
    if (previousSession.current !== session) surface.current?.querySelector<HTMLElement>('main h1')?.focus();
    previousSession.current = session;
  }, [session]);
  const admin = session === 'administrator';
  return <div ref={surface}>{session === 'guest'
    ? <main className="story-auth-page"><SignInExample onVerified={() => setSession('member')} /></main>
    : <SecurityWorkspaceProvider administrator={admin}>
      <OperationsWorkspaceProvider><TradeWorkspaceProvider><EnrollmentProvider><ToastProvider>
        <Workspace {...props} start={props.start === 'administration' && !admin ? 'activity' : props.start}
          administrator={admin} onSignOut={() => setSession('guest')} />
      </ToastProvider></EnrollmentProvider></TradeWorkspaceProvider></OperationsWorkspaceProvider>
    </SecurityWorkspaceProvider>}
  </div>;
}

function Workspace({ start = 'activity', investTab = 'summary', reportTab = 'spending', importTab = 'statements',
  securityTab = 'sessions', filesOpen = false, opaque = false, offline = false, keyboard = false, history = months, administrator, onSignOut
}: DemoProps & { administrator: boolean; onSignOut: () => void }) {
  const [page, setPage] = useState(start);
  const [detail, setDetail] = useState<{ id: string; from: string; returnSelector: string; returnIndex: number }>();
  const accountId = detail?.id;
  const [section, setSection] = useState('history');
  const [investSection, setInvestSection] = useState<string>(investTab);
  const [reportSection, setReportSection] = useState<string>(reportTab);
  const [importSection, setImportSection] = useState<string>(importTab);
  const [securitySection, setSecuritySection] = useState<string>(securityTab);
  const notify = useNotify();
  const [taxPeriod, setTaxPeriod] = useState(taxPeriods[0]);
  const [holding, setHolding] = useState<InstrumentOption | null>(null);
  const statement = useStatementLedger();
  const statementFiles = useStatementFiles();
  const [compose, setCompose] = useState(false);
  const [keyboardEditing, setKeyboardEditing] = useState(keyboard);
  const [drafts, setDrafts] = useState<Array<Draft & { id: number }>>([]);
  const nextDraftId = useRef(0);
  const formId = useId();
  const merchant = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const nextFocus = useRef<(() => HTMLElement | null) | null>(null);
  const selectedAccount = accounts.find((account) => account.value === accountId);
  useLayoutEffect(() => {
    nextFocus.current?.()?.focus({ preventScroll: true });
    nextFocus.current = null;
  }, [page, accountId, keyboardEditing]);
  function closeEditor() {
    nextFocus.current = () => launcher.current;
    setKeyboardEditing(false);
  }
  function saveDraft(draft: Draft) {
    const item = { ...draft, id: ++nextDraftId.current };
    setDrafts((items) => [item, ...items]);
    setSection('drafts');
    notify(`Draft saved: ${item.title}.`, 'success');
    setCompose(false);
    if (keyboardEditing) closeEditor();
  }
  function navigate(target: string) {
    setDetail(undefined);
    setKeyboardEditing(false);
    setPage(target);
  }
  function backToList() {
    if (!detail) return;
    nextFocus.current = () => root.current?.querySelectorAll<HTMLElement>(detail.returnSelector)[detail.returnIndex]
      ?? root.current?.querySelector<HTMLElement>('main h1') ?? null;
    navigate(detail.from);
  }
  // Only intercept fixture destinations; modified clicks still follow real links.
  function followLink(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (link?.getAttribute('href') === '/settings/security') { event.preventDefault(); navigate('security'); return; }
    const target = link && accounts.find((account) => link.getAttribute('href') === `/accounts/${account.value}`);
    if (!link || !target) return;
    event.preventDefault();
    // A portalled link disappears on Back. Restore its controlling transaction button instead.
    const dialog = link.closest('[role="dialog"]');
    const returnSelector = dialog ? '.ds-receipt-view' : accountLinks(target.value);
    const origin = dialog ? event.currentTarget.querySelector(`[aria-controls="${CSS.escape(dialog.id)}"]`) : link;
    const origins = Array.from(event.currentTarget.querySelectorAll(returnSelector));
    nextFocus.current = () => root.current?.querySelector<HTMLElement>('main h1') ?? null;
    setDetail({ id: target.value, from: page, returnSelector, returnIndex: origin ? origins.indexOf(origin) : -1 });
    setPage('accounts');
  }
  const add = page === 'activity' && !keyboardEditing && !offline ? (
    <Overlay title="Add transaction" description="Save an expense draft to review before it enters your history."
      open={compose} onOpenChange={setCompose} initialFocus={() => merchant.current}
      footer={<>
        <Button variant="outline" tone="secondary" onClick={() => setCompose(false)}>Cancel</Button>
        <Button type="submit" form={formId}>Save draft</Button>
      </>}
      trigger={<IconButton ref={launcher} label="Add transaction" kind="floating" wideLabel icon={<PlusIcon size={24} />} />}>
      <DraftEditor id={formId} onSave={saveDraft} merchantRef={merchant} />
    </Overlay>
  ) : undefined;
  return <div ref={root} onClick={followLink}>
    <AppShell title={selectedAccount?.label ?? (keyboardEditing && page === 'activity' ? 'New draft' : page[0].toUpperCase() + page.slice(1))}
      current={page} more={administrator ? adminDestinations : MORE_DESTINATIONS} onNavigate={(target) => navigate(target.id)}
      scrollKey={keyboardEditing ? 'activity/new-draft' : page === 'activity' ? `activity/${section}` : page === 'invest' ? `invest/${investSection}`
        : page === 'reports' ? `reports/${reportSection}` : page === 'imports' ? `imports/${importSection}`
        : page === 'security' ? `security/${securitySection}` : accountId ? `accounts/${accountId}` : page}
      back={detail ? { label: `Back to ${detail.from}`, icon: <CaretLeftIcon size={20} />, onClick: backToList } : undefined}
      opaque={opaque} offline={offline} keyboardOpen={keyboardEditing} action={add}>
      {offline && page === 'activity' && <EmptyState title="Activity unavailable offline">No transaction history is cached on this device.</EmptyState>}
      {offline && page === 'accounts' && <EmptyState title="Balances unavailable offline">No account balances are cached on this device.</EmptyState>}
      {page === 'activity' && !offline && !keyboardEditing && <Tabs label="Activity sections" value={section} onValueChange={setSection} items={[
        { id: 'history', label: 'History', content: <ActivityTimeline months={history} /> },
        { id: 'scheduled', label: 'Scheduled', content: <EmptyState title="No scheduled transactions">Set a repeat schedule to see it here.</EmptyState> },
        { id: 'drafts', label: drafts.length ? `Drafts (${drafts.length})` : 'Drafts', content: drafts.length
          ? <div className="story-stack">{drafts.map((draft) => (
            <Receipt key={draft.id} title={draft.title} time={draft.time} amount={draft.amount} />
          ))}</div>
          : <EmptyState title="No drafts">Add a transaction to save your first draft.</EmptyState> },
      ]} />}
      {page === 'activity' && !offline && keyboardEditing && <div className="story-stack">
        <DraftEditor id={formId} onSave={saveDraft} />
        <div className="story-row">
          <Button variant="outline" tone="secondary" onClick={closeEditor}>Cancel</Button>
          <Button form={formId} type="submit">Save draft</Button>
        </div>
      </div>}
      {page === 'accounts' && !offline && selectedAccount && <AccountBalance label={selectedAccount.label} amount={selectedAccount.balance}
        category={selectedAccount.category} categoryRole={selectedAccount.categoryRole} asOf={selectedAccount.asOf} />}
      {page === 'accounts' && !offline && !selectedAccount && <div className="story-stack">
        <Heading>Account balances</Heading>
        <PortfolioMetric label="Total net worth" result={{ state: 'complete', value: totalNetWorth }} />
        <AllocationChart title="Allocation by account category" unit="EUR" description="Signed account balances" items={accountAllocation} />
        <div className="story-grid">
          {accounts.map((account) => <AccountBalance key={account.value} label={account.label} amount={account.balance}
            category={account.category} categoryRole={account.categoryRole} asOf={account.asOf} href={`/accounts/${account.value}`} />)}
        </div>
      </div>}
      {page === 'invest' && <Tabs label="Invest sections" value={investSection} onValueChange={setInvestSection} items={[
        { id: 'summary', label: 'Summary', content: <PortfolioMetric label="Recorded portfolio value" result={offline
          ? { state: 'unavailable' } : { state: 'partial', value: recordedPortfolioValue }} /> },
        { id: 'performance', label: 'Performance', content: <PnlHistoryChart unit="EUR" points={offline ? [] : returns('amount')}
          description="Recorded income included" state={offline ? 'unavailable' : 'ready'} stateMessage={offline ? 'No return history cached on this device.' : undefined} /> },
        { id: 'holdings', label: 'Holdings', content: offline
          ? <HoldingsRankChart unit="EUR" items={[]} state="unavailable" stateMessage="No holdings cached on this device." />
          : <HoldingsDirectory value={holding} onValueChange={setHolding} /> },
      ]} />}
      <WorkspaceTabs active={page === 'reports'} label="Report sections" value={reportSection} onValueChange={setReportSection} items={[
        { id: 'spending', label: 'Spending', content: offline
          ? <EmptyState title="Report unavailable offline">No purchases are cached on this device.</EmptyState> : <PurchaseReport initial={null} /> },
        { id: 'tax', label: 'Tax preparation', content: offline
          ? <EmptyState title="Tax report unavailable offline">No saved tax report is cached on this device.</EmptyState>
          : <TaxPreparation selected={taxPeriod} onChange={setTaxPeriod} /> },
      ]} />
      {offline && page === 'imports' && <EmptyState title="Import review unavailable offline">Reconnect to review the statement against current ledger records.</EmptyState>}
      {!offline && <WorkspaceTabs active={page === 'imports'} label="Import sections" value={importSection} onValueChange={setImportSection} items={[
        { id: 'statements', label: 'Statements', content: <StatementWorkspace ledger={statement} queue={statementFiles} initiallyOpen={filesOpen} /> },
        { id: 'jobs', label: 'Background jobs', content: <OperationsWorkspace /> },
      ]} />}
      {page === 'settings' && <Card className="story-stack"><Heading>Account access</Heading>
        <p className="story-caption">Review browser sessions or set up an authenticator.</p>
        <a className="ds-more-link" href="/settings/security">Manage security</a>
      </Card>}
      {offline && ['trade', 'security', 'administration'].includes(page)
        ? <EmptyState title="Connection required">Reconnect to verify access and load the current records.</EmptyState>
        : <>
          {page === 'trade' && <TradeWorkspace />}
          {page === 'security' && <Tabs label="Security sections" value={securitySection} onValueChange={setSecuritySection} items={[
            { id: 'sessions', label: 'Sessions', content: <SecurityWorkspace onSignOut={onSignOut} /> },
            { id: 'authenticator', label: 'Authenticator', content: <EnrollmentWorkspace /> },
          ]} />}
          {page === 'administration' && administrator && <AdministrationWorkspace />}
        </>}
    </AppShell>
  </div>;
}

export const IOSActivity: Story = {
  globals: { viewport: { value: 'ios', isRotated: false } },
  render: () => <Demo />,
  play: exercisePreview(async ({ canvas, canvasElement, userEvent }) => {
    const view = { name: 'View details for Dinner' };
    await userEvent.click(canvas.getByRole('button', view));
    const dialog = within(await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'Dinner' }));
    await userEvent.click(dialog.getByRole('link', { name: 'via Main account' }));
    await waitFor(() => expect(canvas.getByRole('heading', { name: 'Main account' })).toHaveFocus());
    await userEvent.click(canvas.getByRole('button', { name: 'Back to activity' }));
    await waitFor(() => expect(canvas.getByRole('button', view)).toHaveFocus());
  }),
};
export const DesktopActivity: Story = {
  globals: { viewport: { value: 'desktop', isRotated: false } },
  render: () => <Demo history={desktopMonths} />,
};
export const AndroidOffline: Story = {
  globals: { viewport: { value: 'android', isRotated: false } },
  parameters: { safeArea: { '--story-inset-top': '24px', '--story-inset-bottom': '24px' } },
  render: () => <Demo start="invest" offline opaque />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    const nav = within(canvas.getByRole('navigation', { name: 'Main navigation' }));
    await userEvent.click(nav.getByRole('link', { name: 'Activity' }));
    await expect(canvas.getByText('Activity unavailable offline')).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'Add transaction' })).not.toBeInTheDocument();
    await userEvent.click(nav.getByRole('link', { name: 'Accounts' }));
    await expect(canvas.getByText('Balances unavailable offline')).toBeVisible();
    await expect(canvas.queryByText('Total net worth')).not.toBeInTheDocument();
  }),
};
export const SpendingReport: Story = {
  globals: { viewport: { value: 'ios', isRotated: false } },
  render: () => <Demo start="reports" />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Purchase report actions' }));
    await userEvent.click(await canvas.findByRole('menuitem', { name: 'Hide amounts' }));
    await userEvent.click(canvas.getByRole('tab', { name: 'Tax preparation' }));
    await userEvent.click(canvas.getByRole('tab', { name: 'Spending' }));
    const report = within(canvas.getByRole('tabpanel', { name: 'Spending' }));
    await expect(report.getByText(/Amounts hidden/)).toBeVisible();
    await expect(report.queryByText('€24.00')).not.toBeInTheDocument();
  }),
};
export const TaxPreparationReport: Story = {
  globals: { viewport: { value: 'ios', isRotated: false } },
  render: () => <Demo start="reports" reportTab="tax" />,
};
export const ImportInbox: Story = {
  globals: { viewport: { value: 'ios', isRotated: false } },
  render: () => <Demo start="imports" />,
  play: exercisePreview(async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Review European bond coupon' }));
    const record = within(await canvas.findByRole('dialog', { name: 'Review European bond coupon' }));
    await userEvent.click(record.getByRole('button', { name: 'Keep separate' }));
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Select European bond coupon' }));
    await userEvent.click(canvas.getByRole('tab', { name: 'Background jobs' }));
    await userEvent.click(canvas.getByRole('link', { name: 'Accounts' }));
    await userEvent.click(canvas.getByRole('button', { name: 'More' }));
    await userEvent.click(within(await canvas.findByRole('dialog', { name: 'More' })).getByRole('link', { name: 'Imports' }));
    await userEvent.click(canvas.getByRole('tab', { name: 'Statements' }));
    const row = within(canvas.getByRole('row', { name: /European bond coupon/ }));
    await expect(row.getByRole('checkbox')).toBeChecked();
    await expect(row.getByText('Keep separate')).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Review decisions' })).toBeEnabled();
  }),
};
export const StatementFiles: Story = {
  globals: { viewport: { value: 'ios', isRotated: false } },
  render: () => <Demo start="imports" filesOpen />,
};
export const TradeReview: Story = { render: () => <Demo start="trade" /> };
export const BackgroundJobs: Story = { render: () => <Demo start="imports" importTab="jobs" /> };
export const DeviceSecurity: Story = { render: () => <Demo start="security" /> };
export const SecurityEnrollment: Story = { render: () => <Demo start="security" securityTab="authenticator" /> };
export const AdministratorAccess: Story = { render: () => <Demo start="administration" administrator /> };
export const VerifiedEntry: Story = { render: () => <Demo signIn /> };
export const HoldingsDirectoryView: Story = {
  name: 'Holdings directory',
  globals: { viewport: { value: 'ios', isRotated: false } },
  render: () => <Demo start="invest" investTab="holdings" />,
  play: async ({ canvas }) => {
    const strip = canvas.getByRole('tablist', { name: 'Invest sections' });
    const holdings = within(strip).getByRole('tab', { name: 'Holdings', selected: true });
    await waitFor(() => {
      const tab = holdings.getBoundingClientRect(), bar = strip.getBoundingClientRect();
      expect(tab.left).toBeGreaterThanOrEqual(bar.left - 1);
      expect(tab.right).toBeLessThanOrEqual(bar.right + 1);
    });
  },
};
export const KeyboardEditing: Story = {
  globals: { viewport: { value: 'ios', isRotated: false } },
  render: () => <Demo keyboard />,
};
export const SaveExpenseDraft: Story = {
  globals: { viewport: { value: 'ios', isRotated: false } },
  render: () => <Demo />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Add transaction' }));
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Add transaction' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Save draft' }));
    await expect(dialog.getByText('Enter a merchant name.')).toBeVisible();
    await userEvent.type(dialog.getByRole('textbox', { name: 'Merchant' }), 'Station café');
    await userEvent.type(dialog.getByRole('textbox', { name: 'Amount' }), '12,40');
    await userEvent.click(dialog.getByRole('combobox', { name: 'Account' }));
    await userEvent.click(await body.findByRole('option', { name: 'Emergency fund' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Save draft' }));
    await expect(canvas.getByRole('tab', { name: 'Drafts (1)' })).toHaveAttribute('aria-selected', 'true');
    const draft = within(canvas.getByRole('article', { name: 'Station café' }));
    await expect(draft.getByText('€12.40')).toBeVisible();
    await expect(draft.queryByText(/Emergency fund/)).not.toBeInTheDocument();
  },
};
export const DesktopRailAndMore: Story = {
  globals: { viewport: { value: 'desktop', isRotated: false } },
  render: () => <Demo start="accounts" />,
  play: exercisePreview(async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'More' }));
    const more = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'More' });
    await userEvent.click(within(more).getByRole('link', { name: 'Imports' }));
    await expect(canvas.getByRole('heading', { name: /^Imports$/ })).toBeVisible();
    await expect(canvas.getByRole('table', { name: 'Import records' })).toBeVisible();
    await userEvent.click(canvas.getByRole('link', { name: 'Accounts' }));
    await expect(canvas.getByRole('heading', { name: /^Accounts$/ })).toBeVisible();
    await expect(canvas.getByText('Total net worth')).toBeVisible();
    await expect(canvas.getByText('€24,580.00')).toBeVisible();
    const allocation = within(canvas.getByRole('figure', { name: 'Allocation by account category' }));
    await userEvent.click(allocation.getByText('View exact data'));
    const table = within(allocation.getByRole('table', { name: 'Allocation by account category exact data' }));
    for (const row of ['Cash €4,200.00', 'Savings €7,200.00', 'Investments €13,180.00']) {
      await expect(table.getByRole('row', { name: row })).toBeVisible();
    }
    await userEvent.click(allocation.getByText('View exact data'));
    await userEvent.click(canvas.getByRole('link', { name: /^Main account\b/ }));
    await expect(canvas.getByRole('heading', { name: 'Main account' })).toHaveFocus();
    await userEvent.click(canvas.getByRole('button', { name: 'Back to accounts' }));
    await expect(canvas.getByRole('link', { name: /^Main account\b/ })).toHaveFocus();
  }),
};
