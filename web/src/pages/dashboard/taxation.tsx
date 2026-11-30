import {
  Amount, Button, Card, DataTable, DatePicker, Field, Heading, IconButton, InlineAlert,
  Overlay, Percentage, Skeleton, StatusBadge, Switch, Tabs, TaxTransactionDetail,
  type Column, type TaxTransaction,
} from "@doughbox/design-system";
import { ArrowDownIcon, ArrowUpIcon, DownloadSimpleIcon, XIcon } from "@phosphor-icons/react";
import { format, parseISO } from "date-fns";
import { useEffect, useMemo, useRef, useState } from "react";
import useSwr from "swr";
import EmptyState, { EmptyStateVariants } from "@/components/composite/empty-state";
import { CalculationRefresh } from "@/components/composite/calculation-refresh";
import { Disclaimer } from "@/components/composite/disclaimer";
import { EventType, type AnnualTaxableAmounts, type SecWac, type TaxationReport, type TransactionTaxImpact } from "@/types/core";
import { BASE_URL, apiFetch, fetcher, getPrivateRequestEpoch, isCurrentPrivateRequestEpoch, type HttpError } from "@/lib/http";
import { formatCurrency } from "@/lib/utils";

const labelMap: Record<keyof AnnualTaxableAmounts, string> = {
  cash_interest: "Cash Interest",
  share_lending_interest: "Share Lending Interest",
  capital_gains: "Capital Gains",
  capital_losses: "Capital Losses",
  net_capital_gains: "Net Capital Gains (after loss offset)",
  dividends: "Dividends",
  dividend_equivalents: "Dividend Equivalents",
  fx_appreciation: "Separate Cash FX Appreciation",
  withheld_tax_capital_gains: "Recorded Withholding (Capital Gains)",
  withheld_tax_dividends: "Estimated Tax Credit (Dividends)",
  withheld_tax_interest: "Estimated Tax Credit (Interest)",
  tax_optimization_adjustment: "Tax Optimization",
  tax_owed_dividends: "Tax Owed (Dividends)",
  tax_owed_dividend_equivalents: "Tax Owed (Dividend Equivalents)",
};

const formFields: { key: keyof AnnualTaxableAmounts; kz: string }[] = [
  { key: "cash_interest", kz: "KZ 465" },
  { key: "share_lending_interest", kz: "KZ 897/898" },
  { key: "capital_gains", kz: "KZ 731" },
  { key: "capital_losses", kz: "KZ 732" },
  { key: "dividends", kz: "KZ 897/898" },
  { key: "dividend_equivalents", kz: "KZ 936/937" },
  { key: "fx_appreciation", kz: "" },
  { key: "withheld_tax_dividends", kz: "KZ 984/998" },
];

const reconciliationKeys: readonly (keyof AnnualTaxableAmounts)[] = [
  "net_capital_gains",
  "withheld_tax_capital_gains",
  "withheld_tax_interest",
  "tax_optimization_adjustment",
  "tax_owed_dividends",
  "tax_owed_dividend_equivalents",
];

type AnnualTaxRow = { key: keyof AnnualTaxableAmounts; kz?: string; amount?: string };
const annualItem: Column<AnnualTaxRow> = { key: "item", label: "Item", rowHeader: true, value: row => labelMap[row.key] };
const annualAmount: Column<AnnualTaxRow> = {
  key: "amount",
  label: "Amount",
  numeric: true,
  value: row => row.amount == null ? "Unavailable" : <Amount value={formatCurrency(row.amount)} />,
};
const formColumns: readonly Column<AnnualTaxRow>[] = [
  annualItem,
  { key: "kz", label: "KZ", value: row => <span className="font-mono text-xs ds-muted">{row.kz}</span> },
  annualAmount,
];
const reconciliationColumns = [annualItem, annualAmount];
const wacColumns: readonly Column<[string, SecWac]>[] = [
  {
    key: "name", label: "Name", rowHeader: true,
    value: ([, value]) => <>{value.name} <span className="ds-muted text-xs">{value.identifier}</span></>,
  },
  { key: "units", label: "Units", numeric: true, value: ([, value]) => <Amount value={value.units} /> },
  { key: "wac", label: "WAC (EUR)", numeric: true, value: ([, value]) => <Amount value={formatCurrency(value.average_cost)} title={`${value.average_cost} EUR`} /> },
  { key: "broker", label: "Brokerage portfolio", value: ([, value]) => value.broker },
];

type SortColumn =
  | "date"
  | "event_type"
  | "broker"
  | "identifier"
  | "direction"
  | "units"
  | "price_unit"
  | "total"
  | "impact_type"
  | "taxable_amount"
  | "withheld_tax"
  | "tax_liability"
  | "tax_rate_percent"
  | "source_country";

type SortDirection = "asc" | "desc";

const eventTypeLabels: Record<EventType, string> = {
  [EventType.CashInterest]: "Interest",
  [EventType.ShareInterest]: "Share Interest",
  [EventType.PrivateDebtInterest]: "Private Debt Interest",
  [EventType.Dividend]: "Dividend",
  [EventType.Trade]: "Trade",
  [EventType.FxConversion]: "FX",
  [EventType.DividendAequivalent]: "Div. Equivalent",
  [EventType.Deposit]: "Deposit",
  [EventType.Withdrawal]: "Withdrawal",
  [EventType.PrincipalAdvance]: "Principal Advance",
  [EventType.PrincipalRepayment]: "Principal Repayment",
  [EventType.OpeningBalance]: "Opening Balance",
  [EventType.BalanceReconciliation]: "Balance Reconciliation",
  [EventType.Valuation]: "Valuation",
};

const TaxationCacheError = ({ error }: { error: HttpError }) => {
  const details = error.details && typeof error.details === "object" ? error.details : null;
  const eventsAbsent = details && "events_present" in details && details.events_present === false;
  const inDocker = !!details && "in_docker" in details && details.in_docker === true;
  return (
    <div className="mb-6 space-y-3">
      <InlineAlert
        title={error.status === 404 ? "No saved taxation results exist for this exact date range." : "Saved taxation results could not be loaded for this date range."}
        tone={error.status === 404 ? "info" : "danger"}
        live="assertive"
      >
        Press Recalculate taxation above to save the selected range, then view its summary, transactions and detailed export. Changing dates never calculates automatically.
      </InlineAlert>
      {eventsAbsent && <EmptyState variant={EmptyStateVariants.WithCliInstructionImport} docker={inDocker} />}
    </div>
  );
};

const Taxation = () => {
  const [fromDate, setFromDate] = useState("");
  const [untilDate, setUntilDate] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<{ query: string; message: string } | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const queryParams = new URLSearchParams();
  if (fromDate) queryParams.set("from_date", fromDate);
  if (untilDate) queryParams.set("until_date", untilDate);
  const queryString = queryParams.toString();

  const summaryUrl = queryString ? `${BASE_URL}/taxation?${queryString}` : `${BASE_URL}/taxation`;
  const transactionsUrl = queryString ? `${BASE_URL}/taxation/transactions?${queryString}` : `${BASE_URL}/taxation/transactions`;

  const { data, error, isLoading } = useSwr<TaxationReport, HttpError>(summaryUrl, fetcher);
  const {
    data: txData,
    error: txError,
    isLoading: txIsLoading,
  } = useSwr<TransactionTaxImpact[], HttpError>(transactionsUrl, fetcher);

  useEffect(() => {
    setDownloadError(null);
  }, [queryString, data?.created_at]);

  const isFiltered = !!(fromDate || untilDate);

  const downloadDetailed = async () => {
    const epoch = getPrivateRequestEpoch();
    const current = () => mounted.current && isCurrentPrivateRequestEpoch(epoch);
    setDownloading(true);
    setDownloadError(null);
    try {
      const response = await apiFetch(`${BASE_URL}/taxation/detailed${queryString ? `?${queryString}` : ""}`, { cache: "no-store" });
      const blob = await response.blob();
      if (!current()) return;
      const downloadUrl = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = downloadUrl;
      a.download = `taxation_detailed${fromDate ? `_from_${fromDate}` : ""}${untilDate ? `_until_${untilDate}` : ""}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(downloadUrl);
    } catch (failure: unknown) {
      if (!current() || (failure instanceof Error && failure.name === "AbortError")) return;
      const missing = !!failure && typeof failure === "object" && "status" in failure && failure.status === 404;
      const message = missing
        ? "No saved detailed export exists for this exact range. Press Recalculate taxation above, wait for it to finish, then export again."
        : failure && typeof failure === "object" && "message" in failure && typeof failure.message === "string"
          ? failure.message
          : "The saved detailed export could not be downloaded. Check your connection and try again. Use Recalculate taxation above if this range has not been saved.";
      setDownloadError({ query: queryString, message });
    } finally {
      if (current()) setDownloading(false);
    }
  };

  return (
    <div>
      <Card className="mb-6 space-y-3">
        <Heading>Date Range</Heading>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-0 items-end">
            <Field label="From">
              <DatePicker value={fromDate} onValueChange={setFromDate} calendarLabel="Choose from date" />
            </Field>
            {fromDate && <IconButton icon={<XIcon />} label="Clear from date" onClick={() => setFromDate("")} />}
          </div>
          <div className="flex min-w-0 items-end">
            <Field label="Until">
              <DatePicker value={untilDate} onValueChange={setUntilDate} calendarLabel="Choose until date" />
            </Field>
            {untilDate && <IconButton icon={<XIcon />} label="Clear until date" onClick={() => setUntilDate("")} />}
          </div>
          {isFiltered && (
            <Button variant="outline" tone="secondary" onClick={() => { setFromDate(""); setUntilDate(""); }}>
              Clear
            </Button>
          )}
          <Button variant="outline" tone="secondary" busy={downloading} busyLabel="Exporting…" aria-label="Export Detailed"
            startIcon={<DownloadSimpleIcon size={16} />} onClick={() => void downloadDetailed()}>
            Export Detailed
          </Button>
        </div>
        {downloadError?.query === queryString && <InlineAlert title={downloadError.message} tone="danger" live="assertive" />}
      </Card>
      <CalculationRefresh
        source="taxation"
        fromDate={queryParams.get("from_date") ?? undefined}
        untilDate={queryParams.get("until_date") ?? undefined}
      />
      {!!data?.limitations?.length && (
        <div className="mb-6">
          <InlineAlert title="Tax calculation limitations" tone="warning" live="assertive">
            <ul className="list-disc space-y-2 pl-5">
              {data.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}
            </ul>
          </InlineAlert>
        </div>
      )}

      <Tabs label="Taxation" items={[
        {
          id: "summary",
          label: "Summary",
          content: <>
            {error && <TaxationCacheError error={error} />}
            {isLoading ? (
              <div role="status" aria-label="Loading tax summary" className="space-y-4">
                {[4, 6, 3].map((rows) => (
                  <Card key={rows} className="space-y-3">
                    <Skeleton className="h-6 w-1/4" />
                    {Array.from({ length: rows }, (_, index) => <Skeleton key={index} className="h-5" />)}
                  </Card>
                ))}
              </div>
            ) : data ? (
              <div className="space-y-4">
                {isFiltered && <FilterPeriod label="Showing realized gains" fromDate={fromDate} untilDate={untilDate} />}
                {Object.entries((data.taxable_amounts ?? {}) as Record<string, AnnualTaxableAmounts>).map(([year, amounts]) => (
                  <Card key={year} className="space-y-3">
                    <Heading>{year}</Heading>
                    <DataTable label={`Tax items for ${year}`} columns={formColumns} rowKey={row => row.key}
                      rows={formFields.map(({ key, kz }) => ({ key, kz, amount: amounts[key] }))} />
                    <Heading level={3}>Reconciliation</Heading>
                    <DataTable label={`Reconciliation for ${year}`} columns={reconciliationColumns} rowKey={row => row.key}
                      rows={reconciliationKeys.map(key => ({ key, amount: amounts[key] }))} />
                  </Card>
                ))}
                <Card className="space-y-3">
                  <Heading>Instrument WAC by brokerage portfolio</Heading>
                  <DataTable label="Instrument WAC by brokerage portfolio" columns={wacColumns} rowKey={([key]) => key}
                    rows={Object.entries((data.securities_wacs ?? {}) as Record<string, SecWac>)} />
                </Card>
                <Card className="space-y-3">
                  <Heading>Currency WAC</Heading>
                  <p className="ds-muted text-sm">Unavailable: broker statements do not provide a complete foreign-currency cash acquisition and disposal ledger. Security FX movement remains part of EUR security gains.</p>
                </Card>
                <Disclaimer />
              </div>
            ) : null}
          </>,
        },
        {
          id: "transactions",
          label: "Transactions",
          content: <TransactionTaxView data={txData} error={txError} isLoading={txIsLoading} fromDate={fromDate} untilDate={untilDate} />,
        },
      ]} />
    </div>
  );
};

function FilterPeriod({ label, fromDate, untilDate }: { label: string; fromDate: string; untilDate: string }) {
  return <p className="ds-muted text-sm">
    {label}
    {fromDate && <> from {format(parseISO(fromDate), "PPP")}</>}
    {untilDate && <> until {format(parseISO(untilDate), "PPP")}</>}
  </p>;
}

type TaxRow = { id: string; item: TransactionTaxImpact };

function TransactionEvidence({ id, item, title }: TaxRow & { title: string }) {
  const transaction: TaxTransaction = {
    id,
    title,
    date: item.date instanceof Date ? item.date.toISOString() : item.date,
    broker: item.broker,
    classification: item.impact_type,
    recorded: [
      { label: "Event type", value: eventTypeLabels[item.event_type] },
      { label: "Identifier", value: item.identifier ?? null },
      { label: "Direction", value: item.direction ?? null },
      { label: "Units", value: item.units },
      { label: "Unit price", value: `${item.price_unit} ${item.currency}` },
      { label: "Total", value: `${item.total} ${item.total_currency}` },
      { label: "Recorded withholding", value: item.recorded_withholding_tax == null ? null : `${item.recorded_withholding_tax} EUR` },
    ],
    estimates: [
      ...(item.is_tax_relevant ? [
        { label: "Taxable", value: `${item.taxable_amount} EUR` },
        { label: "Estimated credit", value: `${item.withheld_tax} EUR` },
        { label: "Tax left", value: `${item.tax_liability} EUR` },
        { label: "Rate", value: `${item.tax_rate_percent}%` },
      ] : []),
      { label: "Source country", value: item.source_country ?? null },
      { label: "Treaty rate (DTT)", value: item.dtt_rate_percent != null ? `${item.dtt_rate_percent}%` : item.source_country ? "No DTT (fallback)" : null },
      { label: "Notes", value: item.notes || null },
    ],
    source: null,
  };

  return <TaxTransactionDetail transaction={transaction} />;
}

const transactionColumns: readonly Column<TaxRow>[] = [
  { key: "date", label: "Date", sortable: true, value: ({ item }) => format(new Date(item.date), "yyyy-LL-dd") },
  {
    key: "event_type", label: "Type", sortable: true,
    value: ({ item }) => <span className="inline-flex items-center gap-1">
      {item.direction === "Buy" && <ArrowUpIcon className="ds-muted h-3 w-3" aria-hidden="true" />}
      {item.direction === "Sell" && <ArrowDownIcon className="ds-muted h-3 w-3" aria-hidden="true" />}
      {eventTypeLabels[item.event_type]}
    </span>,
  },
  { key: "broker", label: "Broker", sortable: true, value: ({ item }) => item.broker },
  { key: "identifier", label: "Identifier", sortable: true, rowHeader: true, value: ({ item }) => item.name || item.identifier || "-" },
  { key: "direction", label: "Dir.", sortable: true, value: ({ item }) => item.direction || "-" },
  { key: "units", label: "Units", sortable: true, numeric: true, value: ({ item }) => <Amount value={parseFloat(item.units).toFixed(2)} /> },
  {
    key: "price_unit", label: "Price", sortable: true, numeric: true,
    value: ({ item }) => <Amount value={formatCurrency(item.price_unit, item.currency)} />,
  },
  {
    key: "total", label: "Total", sortable: true, numeric: true,
    value: ({ item }) => <Amount value={formatCurrency(item.total, item.total_currency)} />,
  },
  {
    key: "impact_type", label: "Impact", sortable: true,
    value: ({ item }) => {
      const taxable = parseFloat(item.taxable_amount);
      return <StatusBadge size="compact" tone={taxable > 0 ? "success" : taxable < 0 ? "danger" : "neutral"}>
        {item.impact_type}
      </StatusBadge>;
    },
  },
  {
    key: "source_country", label: "Src", sortable: true,
    value: ({ item }) => item.source_country ? (
      <span title={item.dtt_rate_percent != null ? `DTT: ${item.dtt_rate_percent}%` : "No DTT (fallback)"}>
        <StatusBadge size="compact">{item.source_country}</StatusBadge>
      </span>
    ) : <span className="ds-muted">—</span>,
  },
  {
    key: "taxable_amount", label: "Taxable", sortable: true, numeric: true,
    value: ({ item }) => {
      const taxable = parseFloat(item.taxable_amount);
      return taxable === 0 ? "-" : <Amount value={formatCurrency(item.taxable_amount)}
        className={taxable > 0 ? "text-[var(--ds-text-success)]" : "text-[var(--ds-text-danger)]"} />;
    },
  },
  {
    key: "withheld_tax", label: "Est. credit", sortable: true, numeric: true,
    value: ({ item }) => {
      const withheldTax = parseFloat(item.withheld_tax);
      const recorded = item.recorded_withholding_tax;
      return <span className="ds-muted" title={recorded == null ? "Recorded withholding unavailable" : `Recorded withholding: ${formatCurrency(recorded)}`}>
        {withheldTax > 0 ? <Amount value={formatCurrency(item.withheld_tax)} /> : "-"}
      </span>;
    },
  },
  {
    key: "tax_liability", label: "Tax left", sortable: true, numeric: true,
    value: ({ item }) => {
      const taxLiability = parseFloat(item.tax_liability);
      return taxLiability > 0 ? <Amount value={formatCurrency(item.tax_liability)} /> : "-";
    },
  },
  {
    key: "tax_rate_percent", label: "Rate", sortable: true, numeric: true,
    value: ({ item }) => parseFloat(item.tax_rate_percent) > 0 ? <Percentage value={`${item.tax_rate_percent}%`} /> : "-",
  },
  {
    key: "notes", label: "Notes",
    value: ({ item }) => <span className="block truncate ds-muted" title={item.notes}>{item.notes}</span>,
  },
  {
    key: "evidence", label: "Evidence",
    value: row => {
      const { item } = row;
      const title = item.name || item.identifier || eventTypeLabels[item.event_type];
      return <Overlay title="Transaction evidence" description="Recorded values and calculation details from the saved report."
        trigger={<Button variant="plain" size="sm" aria-label={`View tax evidence for ${title}`}>View evidence</Button>}>
        <TransactionEvidence {...row} title={title} />
      </Overlay>;
    },
  },
];

interface TransactionTaxViewProps {
  data?: TransactionTaxImpact[];
  error?: HttpError;
  isLoading: boolean;
  fromDate: string;
  untilDate: string;
}

const TransactionTaxView = ({ data, error, isLoading, fromDate, untilDate }: TransactionTaxViewProps) => {
  const [sortBy, setSortBy] = useState<SortColumn>("date");
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  const [taxRelevantOnly, setTaxRelevantOnly] = useState(true);

  const handleSort = (column: SortColumn) => {
    if (column === sortBy) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(column);
      setSortDir("desc");
    }
  };

  const filteredAndSorted = useMemo(() => {
    if (!data) return [];

    const getSortValue = (item: TransactionTaxImpact): number | string => {
      switch (sortBy) {
        case "date": return new Date(item.date).getTime();
        case "event_type": return item.event_type;
        case "broker": return item.broker ?? "";
        case "identifier": return item.identifier ?? "";
        case "direction": return item.direction ?? "";
        case "units": return parseFloat(item.units);
        case "price_unit": return parseFloat(item.price_unit);
        case "total": return parseFloat(item.total);
        case "impact_type": return item.impact_type ?? "";
        case "taxable_amount": return parseFloat(item.taxable_amount);
        case "withheld_tax": return parseFloat(item.withheld_tax);
        case "tax_liability": return parseFloat(item.tax_liability);
        case "tax_rate_percent": return parseFloat(item.tax_rate_percent);
        case "source_country": return item.source_country ?? "";
      }
    };
    const items: (TaxRow & { sortValue: number | string })[] = [];
    data.forEach((item, index) => {
      if (!taxRelevantOnly || item.is_tax_relevant) items.push({ id: String(index), item, sortValue: getSortValue(item) });
    });
    items.sort(({ sortValue: a }, { sortValue: b }) => {
      const order = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
      return sortDir === "asc" ? order : -order;
    });

    return items;
  }, [data, sortBy, sortDir, taxRelevantOnly]);

  if (error) {
    return <TaxationCacheError error={error} />;
  }

  return (
    <div className="space-y-4">
      <Switch checked={taxRelevantOnly} onChange={event => setTaxRelevantOnly(event.currentTarget.checked)} label="Tax relevant only" />

      {(fromDate || untilDate) && <FilterPeriod label="Showing transactions" fromDate={fromDate} untilDate={untilDate} />}

      <p className="ds-muted text-sm">
        {filteredAndSorted.length} {filteredAndSorted.length === 1 ? "transaction" : "transactions"}
        {taxRelevantOnly ? " (tax relevant)" : ""}
        <span className="text-xs italic"> &mdash; not tax advice, always double-check.</span>
      </p>

      {isLoading ? (
        <Card role="status" aria-label="Loading transaction tax evidence" className="space-y-3">
          {Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-6" />)}
        </Card>
      ) : (
        <DataTable label="Transaction tax impacts" columns={transactionColumns} rows={filteredAndSorted} rowKey={row => row.id}
          sort={{ key: sortBy, direction: sortDir === "asc" ? "ascending" : "descending" }}
          onSort={column => handleSort(column as SortColumn)} empty="No transactions match the current filters." />
      )}
      <Disclaimer />
    </div>
  );
};

export default Taxation;
