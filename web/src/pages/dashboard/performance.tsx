import { useState } from "react";
import { Amount, Card, ChartDataState, DataTable, EmptyState, Heading, InlineAlert, Percentage, RelativeDate, Select, Skeleton, Switch, type Column } from "@doughbox/design-system";
import useSwr from "swr";
import PerformanceChart, { type HistoryMeasure } from "@/components/charts/portfolio-performance-chart";
import PositionPerformanceChart from "@/components/charts/position-performance-chart";
import type { PortfolioOverview, PortfolioPerformance, PositionPerformance } from "@/types/core";
import ImportEmptyState, { EmptyStateVariants } from "@/components/composite/empty-state";
import { CalculationRefresh } from "@/components/composite/calculation-refresh";
import { Disclaimer } from "@/components/composite/disclaimer";
import { BASE_URL, fetcher } from "@/lib/http";
import { formatCurrency, formatUnixTimestampRelative, formatRelativeAmount } from "@/lib/utils";

const sortOptions = [
  { value: "ascTotalReturn", label: "Total Return Ascending" },
  { value: "descTotalReturn", label: "Total Return Descending" },
  { value: "ascRealized", label: "Realized Ascending" },
  { value: "descRealized", label: "Realized Descending" },
  { value: "ascUnrealized", label: "Unrealized Ascending" },
  { value: "descUnrealized", label: "Unrealized Descending" },
  { value: "ascAlpha", label: "Alpha Ascending" },
  { value: "descAlpha", label: "Alpha Descending" },
] as const;

type SortMethod = typeof sortOptions[number]["value"];

const metricColor = (value: string) => {
  const metric = parseFloat(value);
  return metric === 0 ? "ds-muted" : metric < 0 ? "text-[color:var(--ds-text-danger)]" : "text-[color:var(--ds-text-success)]";
};

const amount = (value?: string) => value == null ? <span className="ds-muted">Unavailable</span>
  : <Amount className={metricColor(value)} value={formatCurrency(Number(value))} />;

const performanceColumns: Column<PositionPerformance>[] = [
  {
    key: "name", label: "Name", rowHeader: true,
    value: (row) => (
      <a className="block max-w-48 whitespace-normal break-words hover:underline" href={`https://duckduckgo.com/?q=${row.isin}`} target="_blank" rel="noreferrer">{row.name}</a>
    ),
  },
  {
    key: "total_return", label: "Return incl. income", numeric: true,
    value: (row) => Number(row.invested_amount) > 0
      ? <span className={metricColor(row.total_return)}><Percentage value={formatRelativeAmount(Number(row.total_return))} /></span>
      : <span className="ds-muted" title="No recorded positive gross purchase baseline">Unavailable</span>,
  },
  { key: "realized", label: "Realized trading", numeric: true, value: (row) => amount(row.realized) },
  { key: "unrealized", label: "Unrealized", numeric: true, value: (row) => amount(row.unrealized) },
  { key: "income", label: "Income", numeric: true, value: (row) => amount(row.income) },
  { key: "alpha", label: "Alpha", numeric: true, value: (row) => amount(row.alpha) },
];

const individualTitle = "Individual performance including recorded income";

const Performance = () => {
  const { data, isLoading, error } = useSwr<PortfolioPerformance>(`${BASE_URL}/performance_overview`, fetcher);
  const [sortBy, setSortBy] = useState<SortMethod>("ascTotalReturn");
  const [showOnlyActivePositions, setShowOnlyActivePositions] = useState(false);
  const [historyMeasure, setHistoryMeasure] = useState<HistoryMeasure>('amount');
  const { data: activePortfolio, error: activePositionsError, isLoading: activePositionsLoading } = useSwr<PortfolioOverview>(
    showOnlyActivePositions ? `${BASE_URL}/portfolio` : null,
    fetcher,
  );
  const activeAssetIds = new Set(
    activePortfolio?.positions.filter((holding) => Number(holding.units) > 0).map((holding) => holding.asset_id),
  );
  const activeSelectionUnknown = showOnlyActivePositions && (activePositionsLoading || !activePortfolio);
  const activeHistoryIncomplete = showOnlyActivePositions && !!activePortfolio?.security_history_gaps.length;
  const sortField = sortBy.endsWith("TotalReturn") ? "total_return"
    : sortBy.endsWith("Realized") ? "realized"
      : sortBy.endsWith("Unrealized") ? "unrealized" : "alpha";
  const ascending = sortBy.startsWith("asc");
  // filter creates a fresh array, so sorting never mutates SWR's cached response.
  const positions = (data?.position ?? [])
    .filter((position) => !showOnlyActivePositions || activeAssetIds.has(position.isin))
    .sort((a, b) => {
      if (a[sortField] == null) return b[sortField] == null ? 0 : 1;
      if (b[sortField] == null) return -1;
      return (ascending ? 1 : -1) * (Number(a[sortField]) - Number(b[sortField]));
    });
  const visibleAlpha = data?.alpha == null ? null
    : !showOnlyActivePositions ? Number(data.alpha)
      : positions.every((position) => position.alpha != null && Number.isFinite(Number(position.alpha)))
        ? positions.reduce((total, position) => total + Number(position.alpha), 0)
        : null;

  return (
    <>
      <CalculationRefresh source="performance" />
      <Card className="mb-6">
        <Switch id="performance-active-only" label="Active only" checked={showOnlyActivePositions}
          description="Applies to history, conviction, individual performance and visible alpha."
          onChange={(event) => setShowOnlyActivePositions(event.currentTarget.checked)} />
      </Card>
      {activeHistoryIncomplete ? (
        <InlineAlert tone="danger" live="assertive" title="Active holdings cannot be determined reliably because acquisition history is incomplete.">
          <p>All performance widgets are hidden. Reconcile the history gaps shown on Portfolio, or turn off Active only to view saved full-portfolio results.</p>
        </InlineAlert>
      ) : showOnlyActivePositions && activePositionsError ? (
        <InlineAlert tone="danger" live="assertive" title="Active holdings could not be loaded.">
          <p>All performance widgets are hidden until the active selection is available. Turn off Active only to view the full portfolio.</p>
        </InlineAlert>
      ) : activeSelectionUnknown ? (
        <ChartDataState state="loading" message="Loading active holdings for all performance widgets…" />
      ) : showOnlyActivePositions && activeAssetIds.size === 0 ? (
        <EmptyState title="No active holdings.">
          There is no active-only history, conviction, individual performance or alpha to display.
        </EmptyState>
      ) : error ? (
        error.details?.events_present === false ? (
          <ImportEmptyState variant={EmptyStateVariants.WithCliInstructionImportTrades} docker={error.details?.in_docker} />
        ) : (
          <InlineAlert tone="danger" live="assertive" title="Saved performance is unavailable.">
            <p>Press Refresh performance above to rebuild the exports and save a fresh history snapshot. Opening this page does not calculate performance.</p>
          </InlineAlert>
        )
      ) : isLoading || !data ? (
        <div className="grid gap-6">
          {["History", "Conviction", "Individual performance"].map((title) => (
            <Card className="grid gap-3" key={title} aria-busy="true" aria-label={`Loading ${title.toLowerCase()}`}>
              <Skeleton className="h-6 w-1/4" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-64 w-full" />
            </Card>
          ))}
        </div>
      ) : (
        <>
          <div className="grid gap-6">
            <Card className="grid gap-4 [&>figure]:p-0">
              <header className="grid gap-1">
                <Heading>{showOnlyActivePositions ? "Active holdings" : "Portfolio"} P&amp;L history</Heading>
                <p className="ds-muted text-sm">
                  Last updated {data.generated_at ? (
                    <RelativeDate dateTime={new Date(data.generated_at * 1000).toISOString()}>{formatUnixTimestampRelative(data.generated_at)}</RelativeDate>
                  ) : null}. P&amp;L includes trading gains after fees, recorded gross EUR security dividends and recorded cash/debt interest, before withholding tax; no projected income or deemed distributions. Percentages divide EUR P&amp;L by cumulative gross EUR purchases or contributions, including purchase fees; they are not annualized.
                  {showOnlyActivePositions ? " History sums the recorded components of today's active holdings, not historical active holdings. Unlinked interest is excluded." : " Unlinked interest is included once for the full portfolio."}
                </p>
              </header>
              <PerformanceChart activeOnly={showOnlyActivePositions} activeAssetIds={activeAssetIds}
                measure={historyMeasure} onMeasureChange={setHistoryMeasure} />
            </Card>

            <Card className="grid gap-4 [&>figure]:p-0">
              <header className="grid gap-1">
                <Heading>Conviction vs. Result</Heading>
                <p className="ds-muted text-sm">
                  Securities P&amp;L includes trading gains after fees and recorded gross EUR dividends, before withholding tax.
                  {visibleAlpha == null ? " Benchmark and alpha unavailable: benchmark data is missing." : <> {showOnlyActivePositions ? "Visible" : "Total"} alpha: <Amount value={formatCurrency(visibleAlpha)} />.</>}
                  {" "}The benchmark is a nominal price index with no reinvested benchmark dividends and no simulated fees, tax or FX.
                </p>
              </header>
              <PositionPerformanceChart positions={positions} />
            </Card>

            <Card className="grid gap-4">
              <header className="grid gap-1">
                <Heading>{individualTitle}</Heading>
                <p className="ds-muted text-sm">Return includes realized trading P&amp;L, unrealized P&amp;L and recorded gross dividends. Realized remains trading-only; income is shown separately before withholding tax.</p>
              </header>
              <div>
                <Select label="Sort by" value={sortBy} options={sortOptions} onValueChange={(value) => setSortBy(value as SortMethod)} />
              </div>
              {positions.length === 0 ? (
                <EmptyState title={`No securities performance for ${showOnlyActivePositions ? "the active holdings" : "this portfolio"}.`}>
                  Manual holdings appear in P&amp;L history only.
                </EmptyState>
              ) : (
                <DataTable label={individualTitle} rows={positions} columns={performanceColumns} rowKey={(row) => row.isin}
                  sort={{ key: sortField, direction: ascending ? "ascending" : "descending" }} />
              )}
            </Card>
          </div>
          <Disclaimer />
        </>
      )}
    </>
  );
};

export default Performance;
