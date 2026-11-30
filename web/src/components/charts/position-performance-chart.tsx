import { ConvictionScatterChart, type ConvictionPoint } from "@doughbox/design-system";
import type { PositionPerformance } from "@/types/core";
import { formatCurrency } from "@/lib/utils";

interface PositionPerformanceChartProps {
  positions: PositionPerformance[];
}

const PositionPerformanceChart = ({ positions }: PositionPerformanceChartProps) => {
  let plotted = 0;
  const points = positions.map(({ total_return, invested_amount, name, isin }): ConvictionPoint => {
    const gross = Number(invested_amount);
    const result = Number(total_return);
    const hasGross = Number.isFinite(gross);
    const hasBaseline = hasGross && gross > 0;
    const hasReturn = Number.isFinite(result);
    if (hasBaseline && hasReturn) plotted++;
    return {
      id: isin,
      label: name,
      grossPurchases: hasGross ? { plot: gross, display: formatCurrency(gross) } : { plot: null, reason: "Gross purchases unavailable" },
      returnPercent: !hasBaseline ? { plot: null, reason: "No recorded positive gross purchase baseline" }
        : !hasReturn ? { plot: null, reason: "Return unavailable" }
          : { plot: result, display: `${result.toFixed(2)}%` },
    };
  });

  return (
    <>
      <ConvictionScatterChart points={points} unit="EUR" title="Gross purchases and return"
        description="Return includes recorded gross dividends"
        stateMessage={positions.length === 0
          ? "No securities performance for the selected holdings. Manual holdings appear in P&L history only."
          : "Percentage returns are unavailable without a recorded positive gross purchase baseline and a recorded return. Recorded income is still shown in the individual table."}
      />
      {plotted > 0 && plotted < positions.length && <p className="ds-chart-note">Holdings without a recorded positive gross purchase baseline or known percentage return are omitted from this chart; their recorded income remains in the individual table.</p>}
    </>
  );
};

export default PositionPerformanceChart;
