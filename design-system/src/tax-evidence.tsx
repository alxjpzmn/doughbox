import { useId } from 'react';
import { Button } from './actions.js';
import { InlineAlert, MetadataList } from './feedback.js';
import { Amount, Heading } from './foundations.js';
import { Overlay } from './overlays.js';
import type { TaxFact, TaxInstrumentBasis, TaxTransaction } from './tax-report.js';

function FactList({ facts }: { facts: readonly TaxFact[] }) {
  return <MetadataList compact rows={facts.map(({ label, value }) => ({ id: label, term: label, value: value ?? 'Unavailable' }))} />;
}

function FactGroup({ title, facts, empty }: { title: string; facts: readonly TaxFact[]; empty: string }) {
  const id = useId();
  return <section className="ds-tax-fact-group" aria-labelledby={id}>
    <Heading level={4} id={id}>{title}</Heading>
    {facts.length ? <FactList facts={facts} /> : <p className="ds-muted">{empty}</p>}
  </section>;
}

export function TaxTransactionDetail({ transaction }: { transaction: TaxTransaction }) {
  const id = useId();
  const { title, date, broker, classification, isin, recorded, estimates, source } = transaction;
  return <article className="ds-tax-evidence ds-tax-transaction" aria-labelledby={id}>
    <Heading level={3} id={id}>{title}</Heading>
    <MetadataList compact rows={[
      { id: 'date', term: 'Date', value: <time dateTime={date}>{date}</time> },
      { id: 'broker', term: 'Broker', value: broker },
      ...(isin ? [{ id: 'isin', term: 'ISIN', value: isin }] : []),
      ...(classification ? [{ id: 'classification', term: 'Classification', value: classification }] : []),
    ]} />
    <FactGroup title="Recorded facts" facts={recorded} empty="No recorded facts supplied." />
    <FactGroup title="Estimates" facts={estimates} empty="No estimates supplied." />
    {source && <Overlay title="Source event" description={`Original evidence for ${title}.`}
      trigger={<Button variant="outline" aria-label={`View source event for ${title}`}>View source event</Button>}>
      <div className="ds-tax-source">
        <MetadataList compact rows={[
          { id: 'origin', term: 'Origin', value: source.origin },
          { id: 'reference', term: 'Reference', value: source.reference },
        ]} />
        {source.facts.length > 0 && <FactList facts={source.facts} />}
      </div>
    </Overlay>}
  </article>;
}

export function TaxInstrumentCost({ basis }: { basis: TaxInstrumentBasis }) {
  const id = useId();
  const { broker, isin, name, units, averageUnitCost, historyGap } = basis;
  return <article className="ds-tax-evidence ds-tax-instrument-cost" aria-labelledby={`${id}-name ${id}-broker`}>
    <Heading level={3} id={`${id}-name`}>{name}</Heading>
    <MetadataList compact rows={[
      { id: 'broker', term: 'Broker', value: <span id={`${id}-broker`}>{broker}</span> },
      { id: 'isin', term: 'ISIN', value: isin },
      { id: 'units', term: 'Recorded units', value: units === null ? 'Unavailable' : <Amount value={units} /> },
      { id: 'average', term: 'Moving-average cost per unit', value: averageUnitCost === null ? 'Unavailable' : <Amount value={averageUnitCost} /> },
    ]} />
    {historyGap !== undefined && <InlineAlert title="Incomplete acquisition history" tone="warning">{historyGap}</InlineAlert>}
  </article>;
}
