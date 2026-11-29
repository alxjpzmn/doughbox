import { useId } from 'react';
import type { ReactNode } from 'react';
import { Amount } from './foundations.js';
import { Disclosure, MetadataList, StatusBadge } from './feedback.js';

type EvidenceTime = { dateTime: string; label: string };

/** The host supplies the freshness decision, formatted price including its unit, and any recorded times. */
export type PriceProvenanceProps = {
  source?: string;
  venue?: string;
  eventTime?: EvidenceTime;
  receivedTime?: EvidenceTime;
} & (
  | { state: 'current' | 'stale'; unitPrice: string }
  | { state: 'missing'; unitPrice?: never }
);

const quoteStatus = {
  current: { label: 'Current quote', tone: 'neutral' },
  stale: { label: 'Stale quote', tone: 'warning' },
  missing: { label: 'Missing quote', tone: 'unknown' },
} as const;

function RecordedTime({ dateTime, label }: EvidenceTime) {
  return <time dateTime={dateTime}>{label}</time>;
}

function PriceFacts({ state, unitPrice, source, venue, eventTime, receivedTime }: PriceProvenanceProps) {
  return <MetadataList compact rows={[
    { id: 'price', term: 'Unit price', value: state === 'missing' ? 'Unavailable' : <Amount value={unitPrice} /> },
    { id: 'source', term: 'Source', value: source ?? 'Not supplied' },
    ...(venue ? [{ id: 'venue', term: 'Venue', value: venue }] : []),
    { id: 'event', term: 'Source event time', value: eventTime ? <RecordedTime {...eventTime} /> : 'Not supplied' },
    { id: 'received', term: 'Received time', value: receivedTime ? <RecordedTime {...receivedTime} /> : 'Not supplied' },
  ]} />;
}

export function PriceProvenance(props: PriceProvenanceProps) {
  const { label, tone } = quoteStatus[props.state];
  return <div className="ds-price-evidence">
    <StatusBadge tone={tone} size="compact">{label}</StatusBadge>
    <PriceFacts {...props} />
  </div>;
}

export type HoldingPositionProps = {
  name: string;
  assetClass: string;
  origin: 'manual' | 'imported';
  quantity: string;
  unit: string;
  /** Exact, formatted total supplied independently of the unit price; null means unavailable. */
  valuation: string | null;
  price: PriceProvenanceProps;
  actions?: ReactNode;
};

export function HoldingPosition({ name, assetClass, origin, quantity, unit, valuation, price, actions }: HoldingPositionProps) {
  const titleId = useId();
  const warning = price.state === 'current' ? null : quoteStatus[price.state];
  return <article className="ds-holding" aria-labelledby={titleId}>
    <header className="ds-holding-header">
      <div className="ds-holding-identity">
        <p className="ds-holding-context">{assetClass} · {origin === 'manual' ? 'Manual' : 'Imported'}</p>
        <strong className="ds-holding-name" id={titleId}>{name}</strong>
        <p className="ds-holding-quantity"><span className="ds-sr-only">Quantity: </span><Amount value={quantity} /> {unit}</p>
      </div>
      <div className="ds-holding-value">
        <span className="ds-holding-context">Total valuation</span>
        {valuation === null ? <strong className="ds-holding-unavailable">Unavailable</strong> : <strong><Amount value={valuation} /></strong>}
        {warning && <StatusBadge tone={warning.tone} size="compact">{warning.label}</StatusBadge>}
      </div>
    </header>
    <Disclosure className="ds-holding-evidence" label={<>Price evidence<span className="ds-sr-only"> for {name}</span></>}>
      <PriceFacts {...price} />
    </Disclosure>
    {actions && <div className="ds-holding-actions">{actions}</div>}
  </article>;
}
