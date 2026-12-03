import { Button, ChartDataState, PnlHistoryChart, type ReturnPoint } from "@doughbox/design-system";
import useSwr from "swr";
import type { PerformanceSignal } from "@/types/core";
import { BASE_URL, fetcher } from "@/lib/http";
import { formatCurrency, formatDate } from "@/lib/utils";

export type HistoryMeasure = 'amount' | 'percentage';

interface PerformanceChartProps {
  activeOnly: boolean;
  activeAssetIds: ReadonlySet<string>;
  measure: HistoryMeasure;
  onMeasureChange: (measure: HistoryMeasure) => void;
}

const PerformanceChart = ({ activeOnly, activeAssetIds, measure, onMeasureChange }: PerformanceChartProps) => {
  const { data, error, isLoading } = useSwr<PerformanceSignal[]>(`${BASE_URL}/past_performance`, fetcher);

  if (error) {
    return <ChartDataState state="error" message="Return history could not be loaded." />;
  }

  if (activeOnly && activeAssetIds.size === 0) {
    return <ChartDataState state="empty" message="No active holdings to display in return history." />;
  }

  let hasMissingBreakdowns = false;
  let hasGaps = false;
  let hasValues = false;
  const points = data?.map((signal): ReturnPoint => {
    const missingBreakdown = signal.components == null;
    hasMissingBreakdowns ||= missingBreakdown;
    let totalValue = Number(signal.total_value);
    let totalInvested = Number(signal.total_invested);
    let grossInvested = signal.gross_invested == null ? NaN : Number(signal.gross_invested);
    if (activeOnly) {
      totalValue = 0;
      totalInvested = 0;
      grossInvested = 0;
      for (const component of signal.components ?? []) {
        if (!activeAssetIds.has(component.asset_id)) continue;
        totalValue += Number(component.total_value);
        totalInvested += Number(component.total_invested);
        grossInvested += component.gross_invested == null ? NaN : Number(component.gross_invested);
      }
    }
    const reason = activeOnly && missingBreakdown ? 'No saved per-asset breakdown'
      : !Number.isFinite(totalValue) || !Number.isFinite(totalInvested) ? 'Saved totals unavailable'
        : measure === 'percentage' && (!Number.isFinite(grossInvested) || grossInvested <= 0)
          ? 'Recorded positive gross purchase or contribution baseline unavailable'
          : null;
    let value: ReturnPoint['value'];
    if (reason != null) {
      value = { plot: null, reason };
      hasGaps = true;
    } else {
      const plot = measure === 'amount' ? totalValue - totalInvested : ((totalValue - totalInvested) / grossInvested) * 100;
      value = { plot, display: measure === 'amount' ? formatCurrency(plot) : `${plot.toFixed(2)}%` };
      hasValues = true;
    }
    const date = new Date(signal.date);
    const at = date.getTime();
    return {
      id: String(signal.date),
      at,
      label: Number.isFinite(at) ? formatDate(date) : 'Date unavailable',
      source: missingBreakdown ? 'legacy' : 'current',
      value,
    };
  }) ?? [];

  return (
    <>
      <div role="group" aria-label="History measure" className="flex flex-wrap gap-2">
        <Button tone="secondary" variant={measure === 'amount' ? 'solid' : 'outline'} size="sm"
          aria-pressed={measure === 'amount'} onClick={() => onMeasureChange('amount')}>EUR P&amp;L</Button>
        <Button tone="secondary" variant={measure === 'percentage' ? 'solid' : 'outline'} size="sm"
          aria-pressed={measure === 'percentage'} onClick={() => onMeasureChange('percentage')}>Return %</Button>
      </div>
      <PnlHistoryChart points={points} unit={measure === 'amount' ? 'EUR' : '%'}
        title="Saved P&amp;L observations" description="Current snapshots include recorded income"
        state={isLoading ? 'loading' : 'ready'}
        stateMessage={isLoading ? 'Loading return history…'
          : !points.length ? 'No return history snapshots have been recorded.'
            : activeOnly && hasMissingBreakdowns ? "Older aggregate snapshots cannot be filtered to today's active holdings."
              : measure === 'percentage' ? "Percentage history needs a recorded positive gross purchase or contribution baseline. Choose EUR P&L to view older snapshots."
                : "Saved return history totals are unavailable."}
      />
      {!isLoading && !activeOnly && hasMissingBreakdowns && (
        <p className="ds-chart-note">Dashed legacy snapshots retain their original P&amp;L. Income has not been backfilled, and legacy and current series are not joined.</p>
      )}
      {!isLoading && hasValues && hasGaps && (
        <p className="ds-chart-note">
          {activeOnly ? "Gaps lack a per-asset breakdown or a positive gross baseline for percentage returns. Full-portfolio values are never substituted." : measure === 'percentage' ? "Gaps lack a recorded positive gross purchase baseline; no net-capital denominator is substituted." : "Gaps have unavailable saved totals."}
        </p>
      )}
    </>
  );
};

export default PerformanceChart;
