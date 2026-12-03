import useSwr from "swr";
import { useState } from "react";
import { format } from "date-fns";
import { PositionWithName } from "@/types/core";
import { Amount, Card, DataTable, DatePicker, EmptyState, Field, Heading, InlineAlert, Select, Skeleton, type Column } from "@doughbox/design-system";
import { Disclaimer } from "@/components/composite/disclaimer";
import { BASE_URL, apiFetch, fetcher, getPrivateRequestEpoch, isCurrentPrivateRequestEpoch, type HttpError } from "@/lib/http";

const ALL_BROKERS = "all";

const columns: readonly Column<PositionWithName>[] = [
  {
    key: "instrument",
    label: "Instrument / ISIN",
    rowHeader: true,
    value: ({ name, isin }) => (
      <>
        <a href={`https://duckduckgo.com/?q=${encodeURIComponent(isin)}`} className="underline underline-offset-2">{name}</a>
        {name !== isin && <p className="text-muted-foreground mt-1 text-xs">{isin}</p>}
      </>
    ),
  },
  { key: "units", label: "Units", value: ({ units }) => <Amount value={units} />, numeric: true },
];

const Positions = () => {
  const [date, setDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [dateDraft, setDateDraft] = useState(date);
  const [broker, setBroker] = useState(ALL_BROKERS);
  const { data: brokers } = useSwr<string[]>(`${BASE_URL}/brokers`, fetcher);
  const { data, isLoading, error } = useSwr<PositionWithName[], HttpError>(
    ["positions", date, broker],
    async () => {
      const epoch = getPrivateRequestEpoch();
      const params = new URLSearchParams({ date });
      if (broker !== ALL_BROKERS) params.set("broker", broker);
      const response = await apiFetch(`${BASE_URL}/positions?${params.toString()}`, { cache: "no-store" });
      const positions: PositionWithName[] = await response.json();
      if (!isCurrentPrivateRequestEpoch(epoch)) throw new DOMException("Authentication changed.", "AbortError");
      return positions;
    },
  );

  return (
    <div>
      <div className="mb-6">
        <Heading>Imported holdings</Heading>
        <p className="text-muted-foreground mt-1 text-sm">Securities imported from broker statements or CSV, identified by ISIN. Valued using available quotes or manual price pins.</p>
      </div>
      <Card className="mb-6 space-y-3">
        <Heading>Filters</Heading>
        <div className="flex flex-col gap-4 sm:flex-row">
          <Field label="Date" required>
            <DatePicker value={dateDraft} onValueChange={value => {
              setDateDraft(value);
              if (value) setDate(value);
            }} onBlur={() => { if (!dateDraft) setDateDraft(date); }} />
          </Field>
          <Field label="Broker">
            <Select value={broker} onValueChange={setBroker} options={[
              { value: ALL_BROKERS, label: "All brokers" },
              ...(brokers ?? []).map(name => ({ value: name, label: name })),
            ]} />
          </Field>
        </div>
      </Card>

      {error && <div className="mb-6"><InlineAlert title="Imported holdings could not be loaded." tone="danger" live="assertive" /></div>}

      {isLoading ? (
        <Card className="space-y-3" role="status" aria-label="Loading imported holdings">
          {Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-8 w-full" />)}
        </Card>
      ) : data?.length === 0 && broker === ALL_BROKERS ? (
        <EmptyState title="No imported holdings" />
      ) : data && (
        <>
          <Card className="space-y-3">
            <Heading>{broker === ALL_BROKERS ? "Imported holdings" : `Imported holdings · ${broker}`}</Heading>
            <DataTable
              label="Imported holdings"
              columns={columns}
              rows={data}
              rowKey={item => item.isin}
              empty="No open imported holdings for this broker."
            />
          </Card>
          <Disclaimer />
        </>
      )}
    </div>
  );
};

export default Positions;
