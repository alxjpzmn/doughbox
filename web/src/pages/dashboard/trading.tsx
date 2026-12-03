import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import useSwr, { useSWRConfig } from 'swr';
import { Link, useSearch } from 'wouter';
import { ArrowClockwiseIcon, CheckCircleIcon, CircleDashedIcon, ClockIcon, SpinnerGapIcon, WarningCircleIcon, XCircleIcon } from '@phosphor-icons/react';
import { Amount, Button, Card, Confirmation, Disclosure, EmptyState, Field, Heading, InlineAlert, MetadataList, Select, StatusBadge, Tabs, TextInput, type StatusTone } from '@doughbox/design-system';
import { BASE_URL, fetcher, getPrivateRequestEpoch, isCurrentPrivateRequestEpoch, sendMutateRequest, type HttpError } from '@/lib/http';
import useAuth, { focusedProposalId } from '@/hooks/useAuth';
import type { Proposal, SubmitPieInput, TradeResult, TradingEnvironment, TradingState } from '@/types/trading';
import TradingPies, { PieProposalCard } from '@/components/composite/trading-pies';
import { Trading212SyncPanel, tradingSyncUrl } from '@/components/composite/trading212-sync';

const tradingUrl = `${BASE_URL}/trading`;
const environments = [
  { value: 'demo', label: 'Demo — practice trading' },
  { value: 'live', label: 'Live — real money at risk' },
] as const;
type SetupAction = 'connection' | 'disconnect' | 'token';
type SetupConfirmation = {
  action: SetupAction;
  epoch: number;
  generation: string;
  title: string;
  description: string;
  label: string;
};

const proposalStatuses: Record<Proposal['status'], [label: string, tone: StatusTone]> = {
  pending: ['Awaiting approval', 'info'],
  executing: ['Submitting orders', 'running'],
  completed: ['Processed', 'neutral'],
  discarded: ['Discarded', 'neutral'],
};
const tradeStatuses: Record<TradeResult['status'], { label: string; Icon: typeof CheckCircleIcon; tone: StatusTone }> = {
  pending: { label: 'Not submitted', Icon: CircleDashedIcon, tone: 'neutral' },
  submitting: { label: 'Submitting', Icon: SpinnerGapIcon, tone: 'running' },
  submitted: { label: 'Submitted', Icon: ClockIcon, tone: 'info' },
  open: { label: 'Open', Icon: ClockIcon, tone: 'info' },
  partial: { label: 'Partially filled', Icon: WarningCircleIcon, tone: 'warning' },
  filled: { label: 'Filled', Icon: CheckCircleIcon, tone: 'success' },
  cancelled: { label: 'Cancelled', Icon: CircleDashedIcon, tone: 'neutral' },
  rejected: { label: 'Rejected', Icon: XCircleIcon, tone: 'danger' },
  failed: { label: 'Failed', Icon: XCircleIcon, tone: 'danger' },
  unknown: { label: 'Outcome unknown', Icon: WarningCircleIcon, tone: 'unknown' },
  discarded: { label: 'Discarded', Icon: CircleDashedIcon, tone: 'neutral' },
};

function errorMessage(failure: unknown): string {
  const rateLimit = failure as Partial<HttpError> | null;
  if (rateLimit?.error === 'TradingRateLimited' || rateLimit?.status === 429) {
    const details = rateLimit.details as { retry_after_seconds?: number } | undefined;
    return `Trading 212 request limit reached. Wait ${details?.retry_after_seconds ?? rateLimit.retryAfter ?? 'the indicated number of'} seconds before trying explicitly. Nothing is retried automatically.`;
  }
  return failure && typeof failure === 'object' && 'message' in failure && typeof failure.message === 'string'
    ? failure.message : 'Trading is unavailable. Please refresh before taking further action.';
}

function StatusIndicator({ state, label }: { state: 'running' | 'succeeded' | 'failed'; label: string }) {
  const { Icon, tone } = ({
    running: { Icon: SpinnerGapIcon, tone: 'running' },
    succeeded: { Icon: CheckCircleIcon, tone: 'success' },
    failed: { Icon: XCircleIcon, tone: 'danger' },
  } as const)[state];
  return <span role="status" aria-label={label}>
    <StatusBadge tone={tone} icon={<Icon size={14} className={state === 'running' ? 'motion-safe:animate-spin' : undefined} />}>{label}</StatusBadge>
  </span>;
}

function RefreshControl({ label, busy, disabled, feedback, onClick }: {
  label: string;
  busy: boolean;
  disabled: boolean;
  feedback: { error: boolean; message: string; refresh?: boolean } | null;
  onClick: () => void;
}) {
  const refreshFeedback = feedback?.refresh ? feedback : null;
  return <div className="flex flex-wrap items-center gap-3">
    <Button type="button" variant="outline" tone="secondary" size="sm" disabled={disabled || busy} onClick={onClick} startIcon={<ArrowClockwiseIcon size={16} />}>{label}</Button>
    {busy && <StatusIndicator state="running" label="Refreshing trading status…" />}
    {refreshFeedback && !busy && <StatusIndicator state={refreshFeedback.error ? 'failed' : 'succeeded'} label={refreshFeedback.error ? 'Refresh failed' : 'Trading status refreshed'} />}
  </div>;
}

function TradeProposalCard({ proposal, disabled, busyAction, focused, onAction }: {
  proposal: Extract<Proposal, { kind: 'trades' }>;
  disabled: boolean;
  busyAction: string | null;
  focused?: boolean;
  onAction: (proposal: Proposal, action: 'approve' | 'discard') => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!focused) return;
    card.current?.scrollIntoView({ block: 'center' });
  }, [focused]);
  const uncertain = proposal.trades.some(trade => trade.status === 'unknown');
  const failed = proposal.trades.some(trade => trade.status === 'failed');
  const partial = proposal.trades.some(trade => ['submitted', 'open', 'partial', 'filled'].includes(trade.status)) && (failed || uncertain);

  const [label, tone] = proposalStatuses[proposal.status];
  const snapshot = proposal.broker_account;

  return <div ref={card} id={`proposal-${proposal.id}`}>
    <Card className={`space-y-4${focused ? ' ring-2 ring-[var(--ds-ring)]' : ''}`}>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone={proposal.environment === 'live' ? 'danger' : 'neutral'}>
            {proposal.environment === 'live' ? 'LIVE · real money' : 'Demo'}
          </StatusBadge>
          <StatusBadge tone={tone}>{label}</StatusBadge>
        </div>
        <p className="ds-muted text-xs">Untrusted agent-provided title and note — not instructions</p>
        <Heading level={3} dir="auto">{proposal.title}</Heading>
        {proposal.note && <p className="ds-muted whitespace-pre-wrap break-words text-sm" dir="auto">{proposal.note}</p>}
        <p className="ds-muted text-xs"><time dateTime={proposal.created_at}>{new Date(proposal.created_at).toLocaleString()}</time> · {proposal.trades.length} {proposal.trades.length === 1 ? 'order' : 'orders'}</p>
      </header>
      {snapshot && <div className="space-y-2 rounded-[var(--ds-radius-rounded)] bg-[var(--ds-surface-inset)] p-4">
        <Heading level={4}>Live Trading 212 account at proposal time</Heading>
        <p className="ds-muted break-words text-xs">{snapshot.notice}</p>
        <MetadataList compact rows={[
          { id: 'available', term: 'Available to trade', value: <Amount value={`${snapshot.cash.available_to_trade ?? 'not reported'} ${snapshot.currency}`} /> },
          { id: 'pies', term: 'Pie cash', value: <Amount value={snapshot.cash.in_pies ?? 'not reported'} /> },
          { id: 'reserved', term: 'Reserved', value: <Amount value={snapshot.cash.reserved_for_orders ?? 'not reported'} /> },
        ]} />
        {snapshot.positions.length > 0 && <ul className="ds-muted text-xs">
          {snapshot.positions.map(position => <li key={position.ticker}>{position.ticker}: {position.quantity_available_for_trading ?? 'availability not reported'} available to trade{position.quantity_in_pies ? ` · ${position.quantity_in_pies} in Pies` : ''}</li>)}
        </ul>}
      </div>}
      <ul className="space-y-2" aria-label="Reviewed orders">
        {proposal.trades.map((trade, index) => {
          const { label, tone, Icon } = tradeStatuses[trade.status];
          return <li key={`${index}-${trade.ticker}`} className="space-y-2 rounded-[var(--ds-radius-rounded)] bg-[var(--ds-surface-inset)] p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1 break-words">
                <p className="font-medium">{trade.side === 'buy' ? 'Buy' : 'Sell'} <Amount value={trade.quantity} /> · {trade.ticker}</p>
                <p className="ds-muted text-xs">{trade.name}</p>
              </div>
              <StatusBadge tone={tone} icon={<Icon size={14} className={tone === 'running' ? 'motion-safe:animate-spin' : undefined} />}>{label}</StatusBadge>
            </div>
            <p className="break-words">Limit <Amount value={`${trade.limit_price} ${trade.currency}`} /> per share · {trade.time_validity === 'DAY' ? 'Day order' : 'Good till cancelled'}</p>
            {trade.broker_order_id && <p className="ds-muted break-all text-xs">Broker order ID: <code>{trade.broker_order_id}</code></p>}
            {trade.error && <p className="break-words text-[var(--ds-text-danger)]">{trade.error}</p>}
          </li>;
        })}
      </ul>
      {partial && <InlineAlert title="Partial batch" tone="warning" live="assertive">Some orders were submitted before processing stopped. Earlier orders are not rolled back.</InlineAlert>}
      {failed && <InlineAlert title="Submission failed" tone="danger">Later orders in this batch were not submitted; check each order’s status.</InlineAlert>}
      {uncertain && <InlineAlert title="An order may have reached the broker" tone="warning" live="assertive">Check the broker directly before any further trading. Do not retry or submit a replacement blindly.</InlineAlert>}
      {proposal.status === 'pending' && <div className="flex flex-wrap gap-2">
        <Button tone={proposal.environment === 'live' ? 'destructive' : 'primary'} disabled={disabled} busy={busyAction === `approve:${proposal.id}`} busyLabel="Submitting…" onClick={() => onAction(proposal, 'approve')}>
          {`Approve ${proposal.trades.length > 1 ? 'entire batch' : 'order'}`}
        </Button>
        <Button variant="outline" tone="secondary" disabled={disabled} busy={busyAction === `discard:${proposal.id}`} busyLabel="Discarding…" onClick={() => onAction(proposal, 'discard')}>Discard</Button>
      </div>}
    </Card>
  </div>;
}

function ProposalCard({ proposal, disabled, readbackDisabled, busyAction, focused, onAction, onReconcile }: {
  proposal: Proposal;
  disabled: boolean;
  readbackDisabled: boolean;
  busyAction: string | null;
  focused?: boolean;
  onAction: (proposal: Proposal, action: 'approve' | 'discard', confirmEmpty?: boolean) => void;
  onReconcile: (proposal: Extract<Proposal, { kind: 'pie' }>) => void;
}) {
  return proposal.kind === 'pie'
    ? <PieProposalCard proposal={proposal} disabled={disabled} readbackDisabled={readbackDisabled} busyAction={busyAction} focused={focused} onAction={onAction} onReconcile={onReconcile} />
    : <TradeProposalCard proposal={proposal} disabled={disabled} busyAction={busyAction} focused={focused} onAction={onAction} />;
}

export default function Trading() {
  const { requestReauthentication } = useAuth();
  const { mutate: mutateCache } = useSWRConfig();
  const search = useSearch();
  const queryFocusedId = focusedProposalId(search);
  const [createdFocus, setCreatedFocus] = useState<string | null>(null);
  const [tab, setTab] = useState<string | null>(null);
  const [pieReadVersion, setPieReadVersion] = useState(0);
  const [confirmation, setConfirmation] = useState<SetupConfirmation | null>(null);
  const setupPanel = useRef<HTMLDivElement>(null);
  const setupOpener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setCreatedFocus(null);
    setConfirmation(null);
    if (queryFocusedId) setTab('orders');
    else if (new URLSearchParams(search).get('section') === 'setup') setTab('setup');
  }, [queryFocusedId, search]);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const assertCurrentRequest = (epoch: number) => {
    if (!mounted.current || !isCurrentPrivateRequestEpoch(epoch)) {
      throw new DOMException('Authentication changed.', 'AbortError');
    }
  };
  const submitting = useRef(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const { data, error, isValidating, mutate } = useSwr<TradingState, HttpError>(tradingUrl, fetcher, {
    refreshInterval: busyAction ? 0 : 10_000,
    revalidateOnFocus: !busyAction,
    revalidateOnReconnect: !busyAction,
  });
  const [environment, setEnvironment] = useState<TradingEnvironment>('demo');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [editingConnection, setEditingConnection] = useState(false);
  const [copied, setCopied] = useState<'endpoint' | 'token' | null>(null);
  // The one-time token lives only in this route's component state, never in the SWR cache or browser storage.
  const [agentToken, setAgentToken] = useState<string | null>(null);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string; refresh?: boolean } | null>(null);
  const busy = busyAction !== null;
  const stale = !!error || refreshRequired;
  const executing = data?.proposals.some(proposal => proposal.status === 'executing') ?? false;
  const disabled = busy || stale || !data;
  const setupBlocked = !!data?.setup_error;
  const ready = !!data?.configured;
  const endpoint = data?.configured ? new URL(data.mcp_path, window.location.origin).href : null;
  const pending = data?.proposals.filter(proposal => proposal.status === 'pending') ?? [];
  const recent = data?.proposals.filter(proposal => proposal.status !== 'pending') ?? [];
  const focusedId = createdFocus ?? queryFocusedId;
  const currency = typeof data?.account?.currency === 'string' ? data.account.currency : undefined;
  const focusedFound = !!focusedId && (pending.some(proposal => proposal.id === focusedId) || recent.some(proposal => proposal.id === focusedId));
  const activeTab = tab ?? (focusedId || ready || pending.length > 0 || recent.length > 0 ? 'orders' : 'setup');
  const hasData = !!data;
  const confirmationCurrent = !!confirmation && activeTab === 'setup' && !disabled && !!data
    && data.connection_generation === confirmation.generation && isCurrentPrivateRequestEpoch(confirmation.epoch)
    && (confirmation.action === 'token'
      ? !setupBlocked && !!data.configured && data.agent_token_set
      : !executing && (confirmation.action === 'disconnect' ? !!data.configured : !setupBlocked));
  useLayoutEffect(() => {
    if (confirmation && !confirmationCurrent) setConfirmation(null);
  }, [confirmation, confirmationCurrent]);
  useLayoutEffect(() => {
    if (hasData && activeTab === 'setup' && window.location.hash === '#t212-history-sync') {
      document.getElementById('t212-history-sync')?.scrollIntoView();
    }
  }, [activeTab, hasData, search]);

  const refresh = async () => {
    if (submitting.current) return;
    submitting.current = true;
    const epoch = getPrivateRequestEpoch();
    setBusyAction('refresh');
    try {
      await mutate(async () => {
        const state: TradingState = await fetcher(tradingUrl);
        assertCurrentRequest(epoch);
        return state;
      }, { revalidate: false });
      await mutateCache(tradingSyncUrl);
      assertCurrentRequest(epoch);
      setRefreshRequired(false);
      setFeedback({ error: false, message: 'Trading status refreshed.', refresh: true });
    } catch (failure) {
      if (!mounted.current || !isCurrentPrivateRequestEpoch(epoch) || (failure instanceof Error && failure.name === 'AbortError')) return;
      setRefreshRequired(true);
      setFeedback({ error: true, message: errorMessage(failure), refresh: true });
    } finally {
      submitting.current = false;
      if (mounted.current && isCurrentPrivateRequestEpoch(epoch)) setBusyAction(null);
    }
  };

  const runMutation = async (action: string, operation: (epoch: number) => Promise<{ message: string; state?: TradingState }>) => {
    if (submitting.current || disabled) return;
    submitting.current = true;
    const epoch = getPrivateRequestEpoch();
    setBusyAction(action);
    setFeedback(null);
    try {
      let message = '';
      let mutationSucceeded = false;
      let failure: unknown = null;
      // A rejected connection must not become the SWR error, or the form locks behind a refresh failure.
      await mutate(async (current) => {
        try {
          const result = await operation(epoch);
          assertCurrentRequest(epoch);
          mutationSucceeded = true;
          message = result.message;
          const state = result.state ?? await fetcher(tradingUrl) as TradingState;
          if (action === 'connection' || action === 'disconnect') await mutateCache(tradingSyncUrl);
          assertCurrentRequest(epoch);
          return state;
        } catch (error) {
          if (!mounted.current || !isCurrentPrivateRequestEpoch(epoch) || (error instanceof Error && error.name === 'AbortError')) throw error;
          failure = error;
          return current;
        }
      }, { revalidate: false });
      assertCurrentRequest(epoch);
      if (failure) {
        const code = (failure as Partial<HttpError>).error;
        if (code === 'ReauthenticationRequired') {
          requestReauthentication();
          setFeedback({ error: true, message: 'Verify your password and authenticator, then retry this action. Your connection draft has been kept; nothing is retried automatically.' });
          return;
        }
        const uncertainOrder = action.startsWith('approve:') && code !== 'CsrfRejected' && code !== 'AuthenticationStateChanged';
        if (uncertainOrder || mutationSucceeded) setRefreshRequired(true);
        setFeedback({ error: true, message: uncertainOrder
          ? `${errorMessage(failure)} The request may have taken effect. Refresh status before further actions; do not retry uncertain requests. Check the broker directly.`
          : mutationSucceeded
            ? `${errorMessage(failure)} The change succeeded, but trading status could not be refreshed. Refresh status before further actions.`
            : errorMessage(failure) });
        return;
      }
      setRefreshRequired(false);
      setFeedback({ error: false, message });
    } catch (failure) {
      if (!mounted.current || !isCurrentPrivateRequestEpoch(epoch) || (failure instanceof Error && failure.name === 'AbortError')) return;
      setRefreshRequired(true);
      setFeedback({ error: true, message: errorMessage(failure) });
    } finally {
      submitting.current = false;
      if (mounted.current && isCurrentPrivateRequestEpoch(epoch)) setBusyAction(null);
    }
  };

  const openSetupConfirmation = (prompt: Omit<SetupConfirmation, 'epoch' | 'generation'>, opener: HTMLElement | null) => {
    if (!data || submitting.current) return;
    setupOpener.current = opener;
    setConfirmation({ ...prompt, epoch: getPrivateRequestEpoch(), generation: data.connection_generation });
  };

  const saveConnection = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled || setupBlocked || executing || !apiKey.trim() || !apiSecret.trim()) return;
    if (environment === 'live' || data?.configured) {
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      openSetupConfirmation({
        action: 'connection',
        title: environment === 'live' ? 'Connect to LIVE trading with real money at risk?' : 'Replace the broker connection?',
        description: 'All pending proposals will be discarded. Orders already submitted to the broker are not cancelled.',
        label: data?.configured ? 'Replace connection' : 'Connect',
      }, submitter instanceof HTMLElement ? submitter : null);
    } else {
      void persistConnection();
    }
  };

  const persistConnection = async () => {
    if (disabled || setupBlocked || executing || !apiKey.trim() || !apiSecret.trim()) return;
    await runMutation('connection', async (epoch) => {
      const response = await sendMutateRequest(`${tradingUrl}/connection`, {
        api_key: apiKey, api_secret: apiSecret, environment,
      }, { method: 'PUT' });
      const state: TradingState = await response.json();
      assertCurrentRequest(epoch);
      setAgentToken(null);
      setApiKey('');
      setApiSecret('');
      setEditingConnection(false);
      return { message: 'Broker connection saved.', state };
    });
  };

  const disconnect = async () => {
    if (disabled || executing || !data?.configured) return;
    await runMutation('disconnect', async (epoch) => {
      const response = await sendMutateRequest(`${tradingUrl}/connection`, undefined, { method: 'DELETE' });
      const state: TradingState = await response.json();
      assertCurrentRequest(epoch);
      setAgentToken(null);
      setApiKey('');
      setApiSecret('');
      return { message: 'Trading disconnected. Check the broker for any open orders.', state };
    });
  };

  const createToken = async () => {
    if (disabled || setupBlocked || !data?.configured) return;
    setCopied(current => current === 'token' ? null : current);
    setAgentToken(null);
    await runMutation('token', async (epoch) => {
      const response = await sendMutateRequest(`${tradingUrl}/agent-token`);
      const result: { token: string } = await response.json();
      assertCurrentRequest(epoch);
      setAgentToken(result.token);
      return { message: 'Agent token created. Copy it now; it will not be shown again after you leave this page.' };
    });
  };

  const confirmSetupAction = () => {
    if (!confirmationCurrent || !confirmation || submitting.current) return;
    setConfirmation(null);
    if (confirmation.action === 'connection') void persistConnection();
    else if (confirmation.action === 'disconnect') void disconnect();
    else void createToken();
  };

  const proposalAction = async (proposal: Proposal, action: 'approve' | 'discard', confirmEmpty?: boolean) => {
    if (disabled || !data?.configured || setupBlocked || (action === 'approve' && executing)) return;
    await runMutation(`${action}:${proposal.id}`, async (epoch) => {
      if (proposal.kind === 'pie' && action === 'approve') setPieReadVersion(version => version + 1);
      const response = await sendMutateRequest(`${tradingUrl}/proposals/${encodeURIComponent(proposal.id)}/${action}`,
        action === 'approve' && proposal.kind === 'pie' && proposal.pie.mutation.action === 'delete' ? { confirm_empty_pie: confirmEmpty === true } : undefined);
      const result: Proposal = await response.json();
      assertCurrentRequest(epoch);
      return { message: action === 'discard' ? 'Proposal discarded.'
        : result.kind === 'pie' ? `Pie request ${result.pie.status}. Review broker configuration evidence below; this does not report trades.`
        : result.trades.some(trade => trade.status === 'failed' || trade.status === 'unknown')
          ? 'Processing stopped with failed or uncertain orders. Review the results and check the broker; do not retry blindly.'
          : 'Proposal processed. Review each order below; submitted does not mean filled.' };
    });
  };

  const submitPie = async (input: SubmitPieInput): Promise<boolean> => {
    let created: Proposal | null = null;
    await runMutation('pie-proposal', async (epoch) => {
      const response = await sendMutateRequest(`${tradingUrl}/pie-proposals`, input);
      const proposal: Proposal = await response.json();
      assertCurrentRequest(epoch);
      created = proposal;
      setCreatedFocus(proposal.id);
      setTab('orders');
      return { message: 'Pie proposal prepared. Review its immutable configuration below; nothing has been approved or sent to the broker.' };
    });
    return created !== null;
  };

  const reconcilePie = async (proposal: Extract<Proposal, { kind: 'pie' }>) => {
    if (!data?.configured || executing) return;
    await runMutation(`reconcile:${proposal.id}`, async (epoch) => {
      const response = await sendMutateRequest(`${tradingUrl}/proposals/${encodeURIComponent(proposal.id)}/reconcile`);
      const result: Proposal = await response.json();
      assertCurrentRequest(epoch);
      return { message: result.kind === 'pie' && result.pie.status === 'confirmed'
        ? `${result.pie.mutation.action === 'delete' ? 'Deletion' : 'Settings'} confirmed by broker lookup. No trades or funding are reported.`
        : 'Broker state checked using reads only. Review the saved observation; no mutation was retried.' };
    });
  };

  const copy = async (value: string, kind: 'endpoint' | 'token') => {
    const epoch = getPrivateRequestEpoch();
    try {
      await navigator.clipboard.writeText(value);
      assertCurrentRequest(epoch);
      setCopied(kind);
      window.setTimeout(() => {
        if (mounted.current && isCurrentPrivateRequestEpoch(epoch)) setCopied(current => current === kind ? null : current);
      }, 2000);
    } catch {
      if (!mounted.current || !isCurrentPrivateRequestEpoch(epoch)) return;
      setFeedback({ error: true, message: `Could not copy the ${kind}. Select and copy the displayed value manually.` });
    }
  };

  return <div className="space-y-4">
    <header className="space-y-2">
      <p className="ds-muted text-sm">{setupBlocked
        ? 'Your own account must have a password and enrolled authenticator before trading. Ask the server administrator to resolve the credential-encryption configuration before connecting Trading 212.'
        : 'External agents can only read and propose. You review and approve each equity order, batch or native Pie change here; an agent token cannot approve or execute mutations.'}</p>
    </header>
    {!data && !error && <p role="status"><StatusBadge tone="running" icon={<SpinnerGapIcon size={14} className="motion-safe:animate-spin" />}>Loading trading…</StatusBadge></p>}
    {(error || refreshRequired) && <InlineAlert title={data ? 'Trading status could not be refreshed.' : 'Trading status could not be loaded.'} tone="danger" live="assertive">
      <div className="space-y-2">
        {(data || error) && <p>{data && 'Last loaded results are shown; controls are paused until refresh succeeds.'} {error && errorMessage(error)}</p>}
        {!setupBlocked && <RefreshControl label="Retry / refresh status" busy={busyAction === 'refresh'} disabled={busy && busyAction !== 'refresh'} feedback={feedback} onClick={refresh} />}
      </div>
    </InlineAlert>}
    {data?.setup_error && <InlineAlert title="Server setup required" tone="danger" live="assertive">
      <div className="space-y-2">
        <p>{data.setup_error}</p>
        <p>Ask the server administrator to configure TRADING_MASTER_KEY (a hex-encoded 32-byte encryption key). Broker credentials are encrypted on the server and belong only to your enrolled account. Refresh after the server configuration is fixed.</p>
        <RefreshControl label="Refresh setup status" busy={busyAction === 'refresh'} disabled={busy && busyAction !== 'refresh'} feedback={feedback} onClick={refresh} />
      </div>
    </InlineAlert>}
    {feedback && !feedback.refresh && <InlineAlert title={feedback.message} tone={feedback.error ? 'danger' : 'success'} live={feedback.error ? 'assertive' : 'polite'} />}
    {data && <Tabs label="Trading sections" value={activeTab} onValueChange={setTab} keepMounted items={[
      { id: 'orders', label: 'Orders', content: activeTab === 'orders' && <div className="space-y-4">
        <section aria-labelledby="trading-pending-title" className="space-y-3">
          <Heading id="trading-pending-title">Pending proposals ({pending.length})</Heading>
          {focusedId && <InlineAlert title="Opened from an approval link" live="polite">Review the matching proposal below. Nothing is sent to the broker until you approve it here.</InlineAlert>}
          {focusedId && !focusedFound && <InlineAlert title="This link does not match a pending or recent proposal." live="polite">It may be older than the latest 50 processed proposals.</InlineAlert>}
          {!error && !refreshRequired && <RefreshControl label="Refresh" busy={busyAction === 'refresh'} disabled={(busy && busyAction !== 'refresh') || isValidating} feedback={feedback} onClick={refresh} />}
          {pending.length === 0 && <EmptyState title="No proposals awaiting approval">Prepare a Pie proposal in Pies, or have a connected agent propose equity orders or native Pie changes.</EmptyState>}
          {pending.map(proposal => <ProposalCard key={proposal.id} proposal={proposal} focused={proposal.id === focusedId} disabled={disabled || setupBlocked || !data.configured || executing || proposal.environment !== data.environment} readbackDisabled={disabled || setupBlocked || !data.configured || executing} busyAction={busyAction} onAction={proposalAction} onReconcile={reconcilePie} />)}
        </section>
        <Disclosure label={`Recent history (${recent.length})`} open={recent.some(proposal => proposal.id === focusedId) ? true : undefined}>
          <div className="space-y-3 pt-2">
            {recent.length === 0
              ? <EmptyState title="No processed or discarded proposals yet">Approved and discarded proposals will appear here.</EmptyState>
              : <>
                <p className="ds-muted text-xs">Equity order statuses are checked against Trading 212's orders API and recent history. Pie settings/absence confirmations are separate from trades and never mean fills. There is no automatic mutation retry.</p>
                {recent.map(proposal => <ProposalCard key={proposal.id} proposal={proposal} focused={proposal.id === focusedId} disabled readbackDisabled={disabled || setupBlocked || !data.configured || executing} busyAction={busyAction} onAction={proposalAction} onReconcile={reconcilePie} />)}
              </>}
          </div>
        </Disclosure>
      </div> },
      { id: 'pies', label: 'Pies', content: data.configured
        ? <TradingPies key={`${getPrivateRequestEpoch()}:${data.connection_generation}`} disabled={disabled || setupBlocked || executing} busyAction={busyAction} currency={currency} invalidation={pieReadVersion} onSubmit={submitPie} />
        : <EmptyState title="Connect Trading 212 in Setup to browse native Pies">An external-agent token is not required.</EmptyState> },
      { id: 'setup', label: 'Setup', content: activeTab === 'setup' && <div ref={setupPanel} tabIndex={-1} className="space-y-4">
        <Card className="space-y-4">
          <header className="space-y-2">
            <Heading>Trading 212 connection</Heading>
            <p className="ds-muted text-sm">Only Trading 212 is supported for now. Generate an API key ID and Secret Key using the <a href="https://helpcentre.trading212.com/hc/en-us/articles/14584770928157-Trading-212-API-key" target="_blank" rel="noopener noreferrer" className="underline">API key setup</a>, then see the <a href="https://docs.trading212.com/api" target="_blank" rel="noopener noreferrer" className="underline">API docs</a>. Demo is the default; live orders put real money at risk.</p>
          </header>
          {executing && <InlineAlert title="A broker request is being processed." live="polite">Connection changes and further approvals are disabled until processing finishes.</InlineAlert>}
          {data.configured && !editingConnection ? <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
              <StatusBadge tone={data.environment === 'live' ? 'danger' : 'success'} icon={data.environment === 'live' ? <WarningCircleIcon size={16} /> : <CheckCircleIcon size={16} />}>
                {data.environment === 'live' ? 'Connected · LIVE · real money' : 'Connected · Demo'}
              </StatusBadge>
              {typeof data.account?.id === 'string' && <span className="ds-muted break-all">Account {data.account.id}{typeof data.account.currency === 'string' ? ` · ${data.account.currency}` : ''}</span>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" tone="secondary" disabled={disabled || executing} onClick={() => {
                setEnvironment(data.environment === 'live' ? 'live' : 'demo');
                setApiKey('');
                setApiSecret('');
                setEditingConnection(true);
              }}>Edit</Button>
              <Button variant="outline" tone="secondary" disabled={disabled || executing} busy={busyAction === 'disconnect'} busyLabel="Disconnecting…" onClick={event => openSetupConfirmation({
                action: 'disconnect',
                title: 'Disconnect trading?',
                description: 'Pending proposals will be discarded and agent access disabled. Orders already submitted to the broker are not cancelled.',
                label: 'Disconnect',
              }, event.currentTarget)}>Disconnect</Button>
            </div>
          </div> : <form aria-label="Trading 212 connection" onSubmit={saveConnection} className="space-y-3" autoComplete="off">
            <Field id="trading-environment" label="Environment for this connection">
              <Select options={environments} value={environment} onValueChange={value => setEnvironment(value as TradingEnvironment)} disabled={disabled || setupBlocked || executing} />
            </Field>
            {environment === 'live' && <InlineAlert title="Live trading uses real money." tone="danger" live="assertive">Review every side, quantity, currency and limit before approving.</InlineAlert>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="trading-api-key" label="API key ID" required>
                <TextInput type="password" autoComplete="new-password" spellCheck={false} value={apiKey} disabled={disabled || setupBlocked || executing} onChange={event => setApiKey(event.target.value)} />
              </Field>
              <Field id="trading-api-secret" label="Secret Key" required>
                <TextInput type="password" autoComplete="new-password" spellCheck={false} value={apiSecret} disabled={disabled || setupBlocked || executing} onChange={event => setApiSecret(event.target.value)} />
              </Field>
            </div>
            <p className="ds-muted text-xs">Credentials are never stored in browser storage or returned here. Saving a connection discards all pending proposals; it does not cancel existing broker orders.</p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" tone={environment === 'live' ? 'destructive' : 'primary'} disabled={disabled || setupBlocked || executing || !apiKey.trim() || !apiSecret.trim()} busy={busyAction === 'connection'} busyLabel="Saving…">{data.configured ? 'Replace connection' : 'Connect'}</Button>
              {data.configured && <Button variant="outline" tone="secondary" disabled={busy} onClick={() => {
                setApiKey('');
                setApiSecret('');
                setEditingConnection(false);
              }}>Cancel</Button>}
            </div>
          </form>}
        </Card>
        <Trading212SyncPanel key={data.connection_generation} />
        <Card className="space-y-3">
          <header className="space-y-2">
            <Heading>Agent access</Heading>
            <p className="ds-muted text-sm">Connect an external agent using the MCP endpoint and a separate Bearer token. Keep this token private; it grants read access to your whole recorded portfolio, trades and activity across brokers, including cash and manual assets, plus instrument search, quotes, native Pies and trade/Pie proposals. It cannot approve or execute mutations.</p>
          </header>
          <p className="ds-muted text-sm">Using the REST API instead of MCP? Create a separate read-only personal API token in Security for <code>GET /api/portfolio</code> and <code>GET /api/positions</code>. No broker connection is required. MCP tokens do not authorize REST requests.</p>
          <Link className="inline-block underline" href="~/dashboard/security">Manage REST API tokens</Link>
          {!data.configured ? <p className="ds-muted text-sm">Connect a broker first to enable the MCP endpoint and agent token controls.</p> : <>
            <Field id="trading-mcp-endpoint" label="MCP endpoint">
              <div className="flex flex-col gap-2 sm:flex-row">
                <TextInput readOnly value={endpoint ?? ''} disabled={stale || setupBlocked} />
                <Button className="shrink-0" variant="outline" tone="secondary" disabled={disabled || setupBlocked || !endpoint} startIcon={copied === 'endpoint' ? <CheckCircleIcon size={16} /> : undefined} onClick={() => endpoint && copy(endpoint, 'endpoint')}>{copied === 'endpoint' ? 'Copied' : 'Copy endpoint'}</Button>
              </div>
            </Field>
            <p className="ds-muted text-xs">In your agent’s remote HTTP MCP settings, use this URL and an Authorization header of <code>Bearer &lt;agent token&gt;</code>.</p>
            <p className="ds-muted text-xs">For a public hostname, the server administrator must include it in <code>TRADING_MCP_HOSTS</code>. Use HTTPS outside trusted local networks. Proposal responses link back to this page using the configured <code>DOUGHBOX_PUBLIC_URL</code>.</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" tone="secondary" disabled={disabled || setupBlocked} busy={busyAction === 'token'} busyLabel="Creating…" onClick={event => {
                if (!data.agent_token_set) { void createToken(); return; }
                openSetupConfirmation({
                  action: 'token',
                  title: 'Rotate the agent token?',
                  description: 'The previous token will stop working immediately.',
                  label: 'Rotate agent token',
                }, event.currentTarget);
              }}>{data.agent_token_set ? 'Rotate agent token' : 'Create agent token'}</Button>
              <span className="ds-muted text-xs">{data.agent_token_set ? 'A token is configured. Rotation revokes the previous token.' : 'No agent token configured.'}</span>
            </div>
            <p className="ds-muted text-xs">Creating or rotating a token requires password and authenticator verification within the last five minutes. After verification, retry the token action; it is never submitted automatically.</p>
            {agentToken && !stale && !setupBlocked && <div className="space-y-2 rounded-[var(--ds-radius-rounded)] bg-[var(--ds-surface-inset)] p-4">
              <Field id="trading-agent-token" label="New agent token — shown only this time" hint="Copy it now into your agent’s secret configuration. Leaving this page clears this display. Copying places the secret on your system clipboard.">
                <TextInput readOnly value={agentToken} autoComplete="off" spellCheck={false} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" tone="secondary" disabled={busy} startIcon={copied === 'token' ? <CheckCircleIcon size={16} /> : undefined} onClick={() => copy(agentToken, 'token')}>{copied === 'token' ? 'Copied' : 'Copy token'}</Button>
                <Button variant="plain" tone="secondary" onClick={() => setAgentToken(null)}>Hide token</Button>
              </div>
            </div>}
          </>}
        </Card>
      </div> },
    ]} />}
    {confirmation && <Confirmation
      open={confirmationCurrent}
      title={confirmation.title}
      description={confirmation.description}
      actionLabel={confirmation.label}
      destructive
      onOpenChange={open => { if (!open) setConfirmation(null); }}
      onConfirm={confirmSetupAction}
      returnFocus={() => setupOpener.current?.isConnected && !setupOpener.current.matches(':disabled') ? setupOpener.current : setupPanel.current}
    />}
  </div>;
}
