import { useRef, useState, type FormEvent } from 'react';
import useSwr, { useSWRConfig } from 'swr';
import { InstrumentDetails, PricingStatus } from '@/types/core';
import { BASE_URL, fetcher, sendMutateRequest } from '@/lib/http';
import { PriceStatus } from '@/components/composite/price-status';
import {
  Button, Card, DecimalInput, Disclosure, EmptyState, Field, Fieldset, Heading, InlineAlert,
  PriceProvenance, Skeleton, StatusBadge, Switch, TableFilterToolbar, Tabs, TextInput, type PriceProvenanceProps,
} from '@doughbox/design-system';

const catalogueUrl = `${BASE_URL}/instruments`;
const affectedEndpoints = [
  'instruments', 'prices', 'portfolio', 'positions', 'past_performance',
  'performance', 'performance_overview', 'timeline', 'taxation',
].map(endpoint => `${BASE_URL}/${endpoint}`);

const sourceLabels: Record<string, string> = {
  deutsche_boerse: 'Deutsche Börse',
  cboe: 'Cboe Europe',
  euronext: 'Euronext',
  execution_fallback: 'Last imported execution',
  legacy_unknown: 'Existing stored price',
  manual: 'Manual override',
  missing: 'Missing',
  unavailable: 'Unavailable',
};

const evidenceTime = (value?: Date) => {
  if (!value) return undefined;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? undefined : { dateTime: date.toISOString(), label: date.toLocaleString() };
};

const errorMessage = (error: unknown): string => {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return 'A network error occurred. Please try again.';
};

type SaveAction = 'name' | 'price' | 'unpin';
type Feedback = { error: boolean; message: string };

const InstrumentCard = ({ instrument }: { instrument: InstrumentDetails }) => {
  const { mutate } = useSWRConfig();
  const [name, setName] = useState(instrument.name);
  const [price, setPrice] = useState('');
  const [asOf, setAsOf] = useState('');
  const [saving, setSaving] = useState<SaveAction | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const submitting = useRef(false);
  const detailUrl = `${catalogueUrl}/${encodeURIComponent(instrument.id)}`;
  const quote = instrument.quote;
  const fieldId = `instrument-${instrument.id}`;

  const save = async (action: SaveAction, payload?: { name: string } | { price: string; as_of?: string }) => {
    if (submitting.current) return;
    submitting.current = true;
    setSaving(action);
    setFeedback(null);

    try {
      let updated: InstrumentDetails;
      try {
        const response = await sendMutateRequest(
          action === 'name' ? detailUrl : `${detailUrl}/price`,
          payload,
          { method: action === 'name' ? 'PATCH' : action === 'price' ? 'PUT' : 'DELETE' },
        );
        updated = await response.json();
      } catch (error: unknown) {
        setFeedback({ error: true, message: errorMessage(error) });
        return;
      }

      if (action === 'name') setName(updated.name);
      const successMessage = action === 'name' ? 'Name saved. Prices are unchanged.'
        : action === 'price' ? 'Manual EUR price pinned. Automatic prices will not replace it until you remove the pin.'
          : 'Manual pin removed. The best eligible stored price or fallback is now used; the price may be unavailable.';
      setFeedback({ error: false, message: successMessage });

      try {
        await mutate<InstrumentDetails[]>(catalogueUrl, current => current?.map(item => item.id === updated.id ? updated : item), { revalidate: false });
        await mutate(detailUrl, updated, { revalidate: false });
        await mutate(key => {
          if (typeof key !== 'string') return false;
          const path = key.split('?')[0];
          return affectedEndpoints.some(endpoint => path === endpoint || path.startsWith(`${endpoint}/`));
        });
      } catch (error: unknown) {
        setFeedback({ error: true, message: `${successMessage} Related data could not be refreshed. Reload to see current values. ${errorMessage(error)}` });
      }
    } finally {
      submitting.current = false;
      setSaving(null);
    }
  };

  const saveName = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) {
      setFeedback({ error: true, message: 'Enter a non-blank instrument name.' });
      return;
    }
    void save('name', { name: name.trim() });
  };

  const savePrice = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const exactPrice = price.trim();
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(exactPrice) || !/[1-9]/.test(exactPrice)) {
      setFeedback({ error: true, message: 'Enter a positive EUR unit price using a decimal point, without currency symbols or grouping separators.' });
      return;
    }
    let timestamp: string | undefined;
    if (asOf) {
      const date = new Date(asOf);
      if (!Number.isFinite(date.getTime()) || date.getTime() > Date.now()) {
        setFeedback({ error: true, message: 'Choose a valid price time that is not in the future, or leave it blank to use server time.' });
        return;
      }
      timestamp = date.toISOString();
    }
    void save('price', { price: exactPrice, ...(timestamp ? { as_of: timestamp } : {}) });
  };

  const evidence: PriceProvenanceProps = quote.price == null
    ? { state: 'missing' }
    : { state: quote.older_than_hour ? 'stale' : 'current', unitPrice: `${quote.price} ${quote.currency}` };

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <Heading level={3} className="break-words">{instrument.name}</Heading>
          <p className="mt-1 break-all font-mono text-sm text-muted-foreground">{instrument.id}</p>
        </div>
        <StatusBadge tone={quote.pinned ? 'info' : 'neutral'}>{quote.pinned ? 'Pinned manually' : 'Not pinned'}</StatusBadge>
      </div>
      <PriceProvenance
        {...evidence}
        source={sourceLabels[quote.source] ?? quote.source}
        venue={quote.venue}
        eventTime={evidenceTime(quote.as_of)}
        receivedTime={evidenceTime(quote.received_at)}
      />
      {(quote.older_than_hour || quote.indicative) && <div className="flex flex-wrap gap-2">
        {quote.older_than_hour && <StatusBadge tone="warning">Older than 1h</StatusBadge>}
        {quote.indicative && <StatusBadge tone="info">Indicative</StatusBadge>}
      </div>}
      <Disclosure label={<>Manage instrument<span className="sr-only"> {instrument.name} ({instrument.id})</span></>}>
        <div className="space-y-5">
          <p className="text-sm text-muted-foreground">ISIN: <span className="font-mono">{instrument.id}</span> (read-only). Only existing imported instruments can be managed here.</p>
          <form onSubmit={saveName}>
            <Fieldset disabled={saving !== null} legend="Instrument name">
              <Field id={`${fieldId}-name`} label="Name" required hint="Renaming does not change or pin the price.">
                <TextInput value={name} onChange={event => setName(event.target.value)} />
              </Field>
              <Button type="submit" busy={saving === 'name'} busyLabel="Saving name…" disabled={saving !== null || name === instrument.name}>Save name</Button>
            </Fieldset>
          </form>
          <form onSubmit={savePrice}>
            <Fieldset disabled={saving !== null} legend="Manual EUR price">
              <Field id={`${fieldId}-price`} label="EUR price per unit" required hint="Use a decimal point. All entered decimal places are preserved.">
                <DecimalInput autoComplete="off" placeholder="123.456789" value={price} onValueChange={setPrice} />
              </Field>
              <Field id={`${fieldId}-as-of`} label="Price time (optional, local time)" hint="Leave blank to use the server's current time. Future times are not allowed.">
                <TextInput type="datetime-local" step="1" value={asOf} onChange={event => setAsOf(event.target.value)} />
              </Field>
              <p className="text-sm text-muted-foreground">Pinning overrides automatic valuation for this instrument until you remove the pin. The instrument name is unchanged.</p>
              <Button type="submit" busy={saving === 'price'} busyLabel="Saving price…" disabled={saving !== null}>Save and pin EUR price</Button>
            </Fieldset>
          </form>
          {quote.pinned && <div className="space-y-3">
            <p className="text-sm text-muted-foreground">Remove the manual pin to use the best eligible stored market price or execution fallback again. This does not request a live quote; the resulting price may be unavailable.</p>
            <Button variant="outline" tone="secondary" busy={saving === 'unpin'} busyLabel="Removing pin…" disabled={saving !== null} onClick={() => void save('unpin')}>
              Remove manual pin
            </Button>
          </div>}
        </div>
      </Disclosure>
      {feedback && <InlineAlert title={feedback.message} tone={feedback.error ? 'danger' : 'success'} live={feedback.error ? 'assertive' : 'polite'} />}
    </Card>
  );
};

const Instruments = () => {
  const [search, setSearch] = useState('');
  const [activeOnly, setActiveOnly] = useState(false);
  const { data, error, isLoading, isValidating, mutate } = useSwr<InstrumentDetails[]>(catalogueUrl, fetcher, { refreshInterval: 60_000 });
  const { data: pricingStatus, error: pricingError } = useSwr<PricingStatus>(`${BASE_URL}/prices`, fetcher, { refreshInterval: 60_000 });
  // Price status includes every current holding, even when its valuation is unavailable.
  const activeIds = new Set(pricingStatus?.quotes.map(quote => quote.isin));
  const query = search.trim().toLocaleLowerCase();
  const matchingIds = new Set(data?.filter(instrument =>
    (!activeOnly || activeIds.has(instrument.id))
    && (instrument.name.toLocaleLowerCase().includes(query) || instrument.id.toLocaleLowerCase().includes(query))
  ).map(instrument => instrument.id));
  const matchCount = matchingIds.size;

  return (
    <Tabs label="Data sections" defaultValue="price-feeds" keepMounted items={[
      { id: 'price-feeds', label: 'Price Feeds', content: <PriceStatus /> },
      { id: 'instrument-management', label: 'Instruments', content: <div className="space-y-6">
        <Card className="space-y-3">
          <Heading>Instruments</Heading>
          <p className="text-sm text-muted-foreground">Search and manage all imported instruments, including those no longer held. Prices shown here are safe valuation quotes, not necessarily live market prices. Older-than-one-hour status is based on clock age, not market hours.</p>
          <TableFilterToolbar
            label="Search by name or ISIN"
            query={search}
            onQueryChange={setSearch}
            placeholder="Name or ISIN"
            filterAction={<Switch id="active-instruments" label="Active only" checked={activeOnly} onChange={event => setActiveOnly(event.currentTarget.checked)} disabled={!pricingStatus} aria-describedby="active-instruments-help" />}
          />
          {data && <p role="status" className="text-sm text-muted-foreground">{matchCount} of {data.length} imported instruments{activeOnly && ' · active only'}</p>}
          <p id="active-instruments-help" className="text-xs text-muted-foreground">Active instruments are those you currently hold, whether or not a price is available.</p>
          {!pricingStatus && !pricingError && <p role="status" className="text-sm text-muted-foreground">Loading current holdings…</p>}
          {pricingError && <InlineAlert title={pricingStatus ? 'Current holdings could not be refreshed.' : 'The active filter is unavailable.'} tone="warning" live="assertive">
            {pricingStatus ? 'The active filter uses the last loaded holdings.' : 'Current holdings could not be loaded.'}
          </InlineAlert>}
        </Card>

        {error && <Card className="space-y-3">
          <InlineAlert title={data ? 'The catalogue could not be refreshed.' : 'The instrument catalogue could not be loaded.'} tone="danger" live="assertive">
            {data && 'Previously loaded instruments are shown. '}{errorMessage(error)}
          </InlineAlert>
          <Button variant="outline" tone="secondary" busy={isValidating} busyLabel="Retrying…" onClick={() => void mutate().catch(() => undefined)}>Retry catalogue</Button>
        </Card>}

        {isLoading && !data && <div role="status" aria-label="Loading instruments" className="space-y-4">
          {[0, 1, 2].map(index => <Card key={index} className="space-y-3"><Skeleton className="h-6 w-2/3" /><Skeleton className="h-4 w-1/3" /><Skeleton className="h-8 w-1/2" /></Card>)}
        </div>}

        {data?.length === 0 && <EmptyState title="No imported instruments yet">Instruments appear here after importing your investment data.</EmptyState>}
        {data && data.length > 0 && matchCount === 0 && <EmptyState
          title={activeOnly ? (query ? 'No active instruments match your search.' : 'You do not currently hold any imported instruments.') : 'No instruments match your search.'}
          action={<div className="flex flex-wrap gap-2">
            {query && <Button variant="outline" tone="secondary" onClick={() => setSearch('')}>Clear search</Button>}
            {activeOnly && <Button variant="outline" tone="secondary" onClick={() => setActiveOnly(false)}>Show all instruments</Button>}
          </div>}
        />}
        {data && data.length > 0 && <div className="space-y-4">
          {data.map(instrument => <div key={instrument.id} hidden={!matchingIds.has(instrument.id)}><InstrumentCard instrument={instrument} /></div>)}
        </div>}
      </div> },
    ]} />
  );
};

export default Instruments;
