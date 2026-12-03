import { useId, useRef, useState } from 'react';
import type { ComponentProps, MouseEvent, ReactNode } from 'react';
import { ArrowDownLeftIcon, ArrowsLeftRightIcon, ArrowUpRightIcon } from '@phosphor-icons/react';
import { Button } from './actions.js';
import { Amount, Card, Heading } from './foundations.js';
import { EmptyState, MetadataList, StatusBadge } from './feedback.js';
import { Overlay } from './overlays.js';

export type Direction = 'outgoing' | 'incoming' | 'transfer';
const directions = { outgoing: ArrowUpRightIcon, incoming: ArrowDownLeftIcon, transfer: ArrowsLeftRightIcon };
const directionLabels = { outgoing: 'Outgoing', incoming: 'Incoming', transfer: 'Transfer' };

export type ReceiptProps = {
  title: string; time?: string; amount: string; direction?: Direction;
  /** Shown only in the detail dialog, never on the receipt card. */
  account?: { label: string; href?: string; target?: string };
  icon?: ReactNode; baseAmount?: string; comment?: string;
  split?: { fullTotal: string; paidBy: string; summary: string };
  attribution?: ReactNode;
  /** Supply additional record fields to enable the transaction detail dialog. */
  detailRows?: ComponentProps<typeof MetadataList>['rows'];
};

function ReceiptAccount({ account, onClick }: { account: NonNullable<ReceiptProps['account']>; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void }) {
  return account.href
    ? <a className="ds-receipt-account" href={account.href} target={account.target} onClick={onClick}>{account.label}</a>
    : <span className="ds-receipt-account">{account.label}</span>;
}

function ReceiptDetails(props: ReceiptProps) {
  const { title } = props;
  const [open, setOpen] = useState(false);
  const destination = useRef<HTMLElement | null>(null);
  function followFragment(event: MouseEvent<HTMLAnchorElement>) {
    const link = event.currentTarget;
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey
      || (link.target && link.target !== '_self') || !link.hash || !link.getAttribute('href')?.startsWith('#')) return;
    const target = link.ownerDocument.getElementById(link.hash.slice(1));
    if (target) {
      // Leave the native fragment navigation intact; release the modal focus trap to its destination.
      destination.current = target;
      setOpen(false);
    }
  }
  return <Overlay title={title} description="Transaction details" open={open}
    onOpenChange={next => { if (next) destination.current = null; setOpen(next); }}
    returnFocus={() => destination.current}
    trigger={<Button className="ds-receipt-view" variant="plain" size="sm" aria-label={`View details for ${title}`}>View details</Button>}>
    <ReceiptDetailBody receipt={props} onAccountClick={followFragment} />
  </Overlay>;
}

function ReceiptDetailBody({ receipt, onAccountClick }: { receipt: ReceiptProps; onAccountClick: (event: MouseEvent<HTMLAnchorElement>) => void }) {
  const { amount, direction, time, account, baseAmount, split, comment, attribution, detailRows } = receipt;
  const rows = [
    { id: 'amount', term: split ? 'Your share' : 'Amount', value: <Amount value={amount} /> },
    ...(direction ? [{ id: 'direction', term: 'Direction', value: directionLabels[direction] }] : []),
    ...(baseAmount ? [{ id: 'base', term: 'Base currency', value: <Amount value={baseAmount} /> }] : []),
    ...(time ? [{ id: 'time', term: 'Time', value: time }] : []),
    ...(account ? [{ id: 'account', term: 'Account', value: <ReceiptAccount account={account} onClick={onAccountClick} /> }] : []),
    ...(split ? [
      { id: 'total', term: 'Full total', value: split.fullTotal },
      { id: 'payer', term: 'Paid by', value: split.paidBy },
      { id: 'split', term: 'Split', value: split.summary },
    ] : []),
  ];
  return <>
    {detailRows && detailRows.length > 0 && <MetadataList rows={detailRows} />}
    <MetadataList rows={rows} />
    {comment && <p>{comment}</p>}
    {attribution && <div className="ds-attribution">{attribution}</div>}
  </>;
}

export function Receipt(props: ReceiptProps) {
  const { title, time, amount, direction, icon, baseAmount, comment, split, attribution, detailRows } = props;
  const Glyph = direction ? directions[direction] : null;
  const titleId = useId();
  return (
    <article className="ds-receipt" aria-labelledby={titleId}>
      <div className="ds-receipt-top">
        {icon && <span className="ds-receipt-icon" aria-hidden="true">{icon}</span>}
        <div className="ds-receipt-main">
          <div className="ds-receipt-identity">
            <strong id={titleId} className="ds-receipt-title">{title}</strong>
            {time && <small className="ds-receipt-time"><span className="ds-sr-only">Time: </span>{time}</small>}
          </div>
          <div className="ds-receipt-totals">
            {split && <small>Your share</small>}
            <span className="ds-direction" data-direction={direction}>
              {direction && <span className="ds-sr-only">{directionLabels[direction]} </span>}
              <Amount value={amount} />
              {Glyph && <Glyph size={16} weight="bold" aria-hidden="true" />}
            </span>
            {baseAmount && <small><span className="ds-sr-only">Base currency: </span>{baseAmount}</small>}
            {detailRows && <ReceiptDetails {...props} />}
          </div>
        </div>
      </div>
      {(split || comment) && <div className="ds-receipt-detail">
        {split && <>
          <MetadataList compact rows={[{ id: 'total', term: 'Full total', value: split.fullTotal }, { id: 'paid-by', term: 'Paid by', value: split.paidBy }]} />
          <small>{split.summary}</small>
        </>}
        {comment && <p>{comment}</p>}
      </div>}
      {attribution && <div className="ds-attribution">{attribution}</div>}
    </article>
  );
}

export type InvestmentKind = 'buy' | 'sell' | 'dividend' | 'interest' | 'fx' | 'deposit' | 'valuation' | 'balance';
const eventKinds: Record<InvestmentKind, { label: string; icon: string; direction?: Direction }> = {
  buy: { label: 'Buy', icon: '📈', direction: 'outgoing' },
  sell: { label: 'Sell', icon: '📉', direction: 'incoming' },
  dividend: { label: 'Dividend', icon: '💵', direction: 'incoming' },
  interest: { label: 'Interest', icon: '💵', direction: 'incoming' },
  fx: { label: 'Foreign exchange', icon: '💱', direction: 'transfer' },
  deposit: { label: 'Deposit', icon: '💵', direction: 'incoming' },
  valuation: { label: 'Valuation', icon: '🪙' },
  balance: { label: 'Balance reconciliation', icon: '⚖️' },
};

/** Presentation adapter for eight existing event families; not an accounting classifier. */
export function InvestmentEvent({ kind, instrument, source, taxExcluded, ...receipt }: Omit<ReceiptProps, 'title' | 'icon' | 'direction' | 'attribution'> & {
  kind: InvestmentKind; instrument?: string; source?: string; taxExcluded?: boolean;
}) {
  const { label, icon, direction } = eventKinds[kind];
  const evidence = kind === 'valuation' || kind === 'balance';
  const hasAttribution = source || taxExcluded || evidence;
  return <Receipt {...receipt} title={instrument ? `${label} · ${instrument}` : label}
    icon={icon} direction={direction} attribution={hasAttribution ? <>
      {source && <span className="ds-investment-source">{source}</span>}
      {taxExcluded && <StatusBadge>Tax excluded</StatusBadge>}
      {evidence && <StatusBadge tone="info">Not cash flow</StatusBadge>}
    </> : undefined} />;
}

export type ReceiptTotal =
  | { state: 'known'; value: string; direction: 'spent' | 'surplus' | 'balanced' }
  | { state: 'none' | 'unavailable' }
  | { state: 'partial'; value: string };

function Total({ total }: { total: ReceiptTotal }) {
  if (total.state === 'none') return <>No receipt cash flow</>;
  if (total.state === 'unavailable') return <>Total unavailable</>;
  if (total.state === 'partial') return <>Partial · <Amount value={total.value} /></>;
  if (total.state === 'known') {
    const Glyph = total.direction === 'spent' ? ArrowUpRightIcon : total.direction === 'surplus' ? ArrowDownLeftIcon : null;
    return <span className="ds-direction" data-direction={total.direction === 'spent' ? 'outgoing' : 'incoming'}>
      <span className="ds-sr-only">{total.direction === 'spent' ? 'Spent ' : total.direction === 'surplus' ? 'Surplus ' : 'Net '}</span>
      <Amount value={total.value} />{Glyph && <Glyph aria-hidden="true" size={16} weight="bold" />}
    </span>;
  }
  return null;
}

export type TimelineMonth = {
  id: string; label: string; total: ReceiptTotal;
  days: readonly { date: string; label: string; total: ReceiptTotal; entries: readonly { id: string; row: ReactNode }[] }[];
};

/** The host supplies ordered groups, signed base-currency receipt totals, and stable keys. */
export function ActivityTimeline({ months, empty }: { months: readonly TimelineMonth[]; empty?: ReactNode }) {
  const uid = useId();
  if (!months.length) return empty ?? <EmptyState title="No activity">Receipts and investment events will appear here.</EmptyState>;
  return <div className="ds-timeline">{months.map((month) => {
    const id = `${uid}-${month.id}`;
    return <section className="ds-month" aria-labelledby={id} key={month.id}>
      <header>
        {month.total.state === 'known'
          ? <><p className="ds-month-total"><Amount value={month.total.value} /></p>
            <h2 id={id} className="ds-month-label">
              {month.total.direction === 'spent' ? 'Spent in' : month.total.direction === 'surplus' ? 'Surplus in' : 'Balanced in'} {month.label}
            </h2></>
          : <><Heading id={id}>{month.label}</Heading><p className="ds-muted"><Total total={month.total} /></p></>}
      </header>
      {month.days.map((day) => <section key={day.date} className="ds-day" aria-labelledby={`${id}-${day.date}`}>
        <header className="ds-day-header">
          <h3 id={`${id}-${day.date}`}><time dateTime={day.date}>{day.label}</time></h3><span><Total total={day.total} /></span>
        </header>
        <ul className="ds-day-entries">{day.entries.map((entry) => <li key={entry.id}>{entry.row}</li>)}</ul>
      </section>)}
    </section>;
  })}</div>;
}

export function AccountBalance({ label, amount, category, categoryRole = 'other', asOf, href }: {
  label: string; amount: string; category: string; asOf: string; href?: string;
  /** Semantic colour is independent of the localized category label. */
  categoryRole?: 'checking' | 'savings' | 'investment' | 'debt' | 'other';
}) {
  const content = <>
    <span className="ds-account-name">{label}</span>
    <strong><Amount value={amount} /></strong>
    <footer><span className="ds-account-category"><i aria-hidden="true" className="ds-account-dot" data-category={categoryRole} />{category}</span><span>{asOf}</span></footer>
  </>;
  return href
    ? <a href={href} className="ds-card ds-account">{content}</a>
    : <Card className="ds-account">{content}</Card>;
}

export function PortfolioMetric({ label, result }: { label: string; result: { state: 'complete' | 'partial'; value: string } | { state: 'unavailable' } }) {
  return <Card className="ds-metric">
    <p>{label}</p>
    {result.state === 'unavailable' ? <strong>Unavailable</strong> : <>
      <strong><Amount value={result.value} /></strong>
      {result.state === 'partial' && <StatusBadge tone="warning">Partial</StatusBadge>}
    </>}
  </Card>;
}
